import { applyTemplate, type Settings } from "@acs/contracts";
import type { SettingsService } from "../settings";
import { type UpstreamClient, UpstreamRequestError } from "./client";
import { unitVector } from "./parse";
import type { QueuedJob, UpstreamRepository } from "./repository";

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** 顔の平均を長さ 1 にそろえたもの。上流には 1 人 1 つの顔ベクトルを送る */
export function meanVector(vectors: readonly number[][]): number[] | null {
  const first = vectors[0];
  if (!first) return null;
  const sum = first.map((_, i) => vectors.reduce((total, vector) => total + (vector[i] ?? 0), 0));
  return unitVector(sum);
}

/** 送り直すまでの待ち時間。最初の時間から倍々に延ばし、上限で止める */
export function retryDelayMs(attempts: number, upstream: Settings["upstream"]) {
  const min = upstream.retryMinSeconds;
  const max = Math.max(min, upstream.retryMaxSeconds);
  return Math.min(max, min * 2 ** Math.max(0, attempts - 1)) * 1000;
}

/** 送る先と中身。送らなくてよくなった仕事なら null */
type Request = { url: string; body: unknown } | null;

/**
 * 送信キューを古い順に送る。同じ人の同じ種類の仕事は順番を守る(前の仕事が送れるまで後ろは送らない)。
 * 顔は最後の 1 件だけ、状態は設定 upstream.collapseQueued がオンなら最後の 1 件だけを送り、前のものは消す
 */
export function createOutbox(deps: {
  repository: UpstreamRepository;
  client: UpstreamClient;
  settings: SettingsService;
  now?: () => number;
}) {
  const { repository, client, settings } = deps;
  const now = deps.now ?? Date.now;
  const state = { lastError: null as string | null, lastSentAt: null as string | null };

  async function requestFor(job: QueuedJob, s: Settings): Promise<Request> {
    const upstream = s.upstream;
    if (job.upstreamId === null) return null;
    if (job.kind === "attendance") {
      const url = upstream.attendanceEndpoint.trim();
      const status = (job.payload as { status?: keyof Settings["status"]["upstreamValues"] })
        .status;
      if (!url || !status || !(status in s.status.upstreamValues)) return null;
      return {
        url,
        body: applyTemplate(upstream.attendanceTemplate, {
          username: job.upstreamId,
          name: job.name,
          status: s.status.upstreamValues[status],
        }),
      };
    }
    const base = upstream.faceEndpoint.trim().replace(/\/+$/, "");
    if (!base || !upstream.sendFaces) return null;
    const descriptor = meanVector(await repository.localVectors(job.memberId));
    if (!descriptor) return null;
    return {
      url: `${base}/${encodeURIComponent(job.upstreamId)}`,
      body: applyTemplate(upstream.faceTemplate, { username: job.upstreamId, descriptor }),
    };
  }

  /**
   * 送れるものを送る。次に走らせるまでのミリ秒を返す(すぐもう一度なら 0、待つ仕事がなければ undefined)
   */
  async function drain(): Promise<number | undefined> {
    const s = settings.current();
    if (!s.upstream.enabled) return undefined;

    const groups = new Map<string, QueuedJob[]>();
    for (const job of await repository.queue()) {
      const key = `${job.memberId}:${job.kind}`;
      groups.set(key, [...(groups.get(key) ?? []), job]);
    }

    let earliest: number | undefined;
    let sent = false;
    for (const jobs of groups.values()) {
      const collapse = jobs[0]?.kind === "face" || s.upstream.collapseQueued;
      const job = collapse ? jobs.at(-1) : jobs[0];
      if (!job) continue;
      if (collapse && jobs.length > 1)
        await repository.removeJobs(jobs.slice(0, -1).map((j) => j.id));

      const due = job.nextAttemptAt.getTime();
      if (due > now()) {
        earliest = Math.min(earliest ?? due, due);
        continue;
      }

      try {
        const request = await requestFor(job, s);
        if (request) await client.post(request.url, request.body);
        await repository.removeJobs([job.id]);
        if (request) {
          state.lastSentAt = new Date(now()).toISOString();
          state.lastError = null;
        }
        sent = true;
      } catch (error) {
        const message = reason(error);
        state.lastError = message;
        if (error instanceof UpstreamRequestError && !error.retryable) {
          await repository.fail(job.id, message);
          continue;
        }
        const attempts = job.attempts + 1;
        const at = now() + retryDelayMs(attempts, s.upstream);
        await repository.retryLater(job.id, { attempts, at: new Date(at), error: message });
        // 上流に届かないあいだは、ほかの人の分も送らずに待つ
        earliest = Math.min(earliest ?? at, at);
        break;
      }
    }

    if (sent && (await repository.counts()).pending > 0) return 0;
    return earliest === undefined ? undefined : Math.max(0, earliest - now());
  }

  return { drain, state };
}
