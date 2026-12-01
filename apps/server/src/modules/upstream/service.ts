import { extractValues, type Settings, type UpstreamStatus } from "@acs/contracts";
import type { EventBus } from "../../lib/event-bus";
import { createRunner } from "../../lib/runner";
import type { SettingsService } from "../settings";
import type { UpstreamClient } from "./client";
import { createOutbox } from "./outbox";
import { parseMembers, statusFromUpstream } from "./parse";
import { planSync } from "./plan";
import type { UpstreamRepository } from "./repository";
import type { SocketHandlers, UpstreamSocket } from "./socket";
import type { UpstreamService } from "./types";

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** メンバー一覧を取り込めるか(つなぐ設定がオンで、一覧の URL が入っている) */
const isActive = (s: Settings) => s.upstream.enabled && s.upstream.membersEndpoint.trim() !== "";

/**
 * 上流 API とのつなぎ口。
 * - 全件同期: 一覧を取り込み、手元のメンバーを足す・直す・ひも付ける・まとめる・消す
 * - 送信キュー: 状態の変更と登録した顔を古い順に送る(積むのは attendance と face の repository)
 * - 通知: Socket.IO で、ほかの端末での状態の変更を受け取る
 */
export function createUpstreamService(deps: {
  settings: SettingsService;
  bus: EventBus;
  repository: UpstreamRepository;
  client: UpstreamClient;
  createSocket: (handlers: SocketHandlers) => UpstreamSocket;
  now?: () => number;
}): UpstreamService {
  const { settings, bus, repository } = deps;
  const now = deps.now ?? Date.now;
  const iso = () => new Date(now()).toISOString();
  const outbox = createOutbox({ repository, client: deps.client, settings, now });

  const status: UpstreamStatus = {
    active: isActive(settings.current()),
    sync: { state: "off", lastSuccessAt: null, lastAttemptAt: null, error: null, result: null },
    socket: { state: "off", error: null, lastEventAt: null },
    queue: { pending: 0, failed: 0, lastError: null, lastSentAt: null },
  };
  let published = "";

  /** 変わっていれば配る(realtime がキオスクへ送る) */
  async function publish() {
    status.active = isActive(settings.current());
    status.queue.lastError = outbox.state.lastError;
    status.queue.lastSentAt = outbox.state.lastSentAt;
    const text = JSON.stringify(status);
    if (text === published) return;
    published = text;
    await bus.emit("upstream.status", { status: structuredClone(status) });
  }

  async function syncOnce() {
    const s = settings.current();
    if (!isActive(s)) {
      status.sync.state = "off";
      await publish();
      return;
    }
    status.sync.state = "syncing";
    status.sync.lastAttemptAt = iso();
    await publish();
    try {
      const payload = await deps.client.getMembers();
      const parsed = parseMembers(payload, s.upstream.membersTemplate, s.status.upstreamValues);
      const [members, pending] = await Promise.all([
        repository.mirror(),
        repository.pendingAttendance(),
      ]);
      const plan = planSync({
        parsed,
        members,
        pending,
        options: {
          linkByName: s.upstream.linkByName,
          removeMissing: s.upstream.removeMissing,
          initialStatus: s.registration.initialStatus,
        },
      });
      const applied = await repository.apply(plan);
      if (applied.membersChanged) await bus.emit("members.changed", {});
      if (applied.facesChanged) await bus.emit("faces.changed", {});
      const linked = plan.update.filter((u) => u.link).length;
      status.sync = {
        state: "idle",
        lastSuccessAt: iso(),
        lastAttemptAt: status.sync.lastAttemptAt,
        error: null,
        result: {
          received: parsed.records.length + parsed.skipped,
          created: plan.create.length,
          updated: plan.update.length - linked,
          linked,
          merged: plan.merge.length,
          removed: plan.remove.length,
          skipped: parsed.skipped,
          notes: [...parsed.notes, ...plan.notes],
        },
      };
    } catch (error) {
      status.sync.state = "error";
      status.sync.error = reason(error);
      console.warn(`[upstream] 取り込めませんでした: ${status.sync.error}`);
    }
    await publish();
  }

  async function drainOnce() {
    const delay = await outbox.drain();
    Object.assign(status.queue, await repository.counts());
    await publish();
    return delay;
  }

  const syncRunner = createRunner({
    name: "upstream:sync",
    task: async () => {
      await syncOnce();
      return undefined;
    },
    interval: () => settings.current().upstream.syncIntervalSeconds * 1000,
  });

  // 待つ仕事がなくても、取りこぼしに備えて送り直しの上限の間隔で見に行く
  const queueRunner = createRunner({
    name: "upstream:queue",
    task: drainOnce,
    interval: () => settings.current().upstream.retryMaxSeconds * 1000,
  });

  async function onNotice(payload: unknown) {
    status.socket.lastEventAt = iso();
    const s = settings.current();
    let values: Record<string, unknown> = {};
    try {
      values = extractValues(s.upstream.socketTemplate, payload);
    } catch (error) {
      console.warn("[upstream] 通知の読み方(upstream.socketTemplate)が JSON ではありません", error);
    }
    const id = values.username;
    const upstreamId =
      typeof id === "number" ? String(id) : typeof id === "string" ? id.trim() : "";
    const next = statusFromUpstream(values.status, s.status.upstreamValues);
    if (!upstreamId || next === null) {
      // 読めない通知は、取りこぼさないよう一覧を取り直す
      void syncRunner.trigger();
      await publish();
      return;
    }
    const result = await repository.applyNotice(upstreamId, next);
    if (result === "changed") await bus.emit("members.changed", {});
    // 知らない人なら手元の一覧が古いので取り直す
    if (result === "unknown") void syncRunner.trigger();
    await publish();
  }

  const socket = deps.createSocket({
    onNotice: (payload) => {
      onNotice(payload).catch((error) =>
        console.error("[upstream] 通知を当てはめられません", error),
      );
    },
    // 切れている間の変更を取りこぼさないよう、つながり直したら一覧を取り直す
    onConnect: (reconnected) => {
      if (reconnected) void syncRunner.trigger();
    },
    onState: (state, error) => {
      status.socket.state = state;
      status.socket.error = error;
      void publish();
    },
  });

  function configureSocket() {
    const s = settings.current();
    const url = s.upstream.socketEndpoint.trim();
    socket.configure(
      s.upstream.enabled && url
        ? {
            url,
            event: s.upstream.socketEvent,
            token: s.upstream.apiToken.trim(),
            reconnectSeconds: s.upstream.reconnectSeconds,
            timeoutMs: s.upstream.requestTimeoutMs,
          }
        : null,
    );
  }

  let unsubscribe: (() => void)[] = [];
  let started = false;

  return {
    status: () => structuredClone({ ...status, active: isActive(settings.current()) }),

    async syncNow() {
      if (started) await syncRunner.trigger();
      return structuredClone(status);
    },

    async retryFailed() {
      await repository.retryFailed();
      if (started) await queueRunner.trigger();
      else Object.assign(status.queue, await repository.counts());
      await publish();
      return structuredClone(status);
    },

    start() {
      if (started) return;
      started = true;
      unsubscribe = [
        bus.on("settings.changed", ({ keys }) => {
          const touched = keys.some(
            (key) => key.startsWith("upstream.") || key.startsWith("status.upstreamValues"),
          );
          if (!touched) return;
          configureSocket();
          void syncRunner.trigger();
          void queueRunner.trigger();
        }),
        bus.on("upstream.enqueued", () => {
          void queueRunner.trigger();
        }),
      ];
      configureSocket();
      syncRunner.start();
      queueRunner.start();
    },

    stop() {
      started = false;
      for (const off of unsubscribe) off();
      unsubscribe = [];
      syncRunner.stop();
      queueRunner.stop();
      socket.close();
    },
  };
}
