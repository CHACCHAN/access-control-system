import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_SETTINGS,
  type HostStatus,
  type HostUpdateRun,
  type Settings,
} from "@acs/contracts";
import { EventBus } from "../../lib/event-bus";
import type { SettingsService } from "../settings";
import { type AgentReply, createFileAgent, type HostAgent, HostAgentError } from "./agent";
import { fetchLatestRelease, isNewer, pickLatest, versionOf } from "./releases";
import { nextDailyAt } from "./schedule";
import { createHostService } from "./service";
import { HostActionError } from "./types";

const release = (tag: string, extra: Partial<Record<string, unknown>> = {}) => ({
  tag_name: tag,
  name: null,
  html_url: `https://github.com/o/r/releases/tag/${tag}`,
  published_at: "2026-12-01T00:00:00Z",
  body: `notes ${tag}`,
  prerelease: false,
  draft: false,
  ...extra,
});

describe("リリースの比べ方", () => {
  test("v を外し、バージョンの形でないタグは使わない", () => {
    expect(versionOf("v2.1.0")).toBe("2.1.0");
    expect(versionOf("2.1.0-rc.1")).toBe("2.1.0-rc.1");
    expect(versionOf("nightly")).toBeNull();
    expect(versionOf("v2.1")).toBeNull();
  });

  test("semver で比べる(開発版は正式版より古い)", () => {
    expect(isNewer("2.1.0", "2.0.0")).toBe(true);
    expect(isNewer("2.0.0", "2.0.0")).toBe(false);
    expect(isNewer("2.0.0", "2.0.0-dev")).toBe(true);
    expect(isNewer("2.10.0", "2.9.9")).toBe(true);
  });

  test("並び順によらずいちばん大きいものを選び、下書きとプレリリースは除く", () => {
    const list = [
      release("v2.0.1"),
      release("v2.2.0", { draft: true }),
      release("v2.1.0"),
      release("v2.1.5-rc.1", { prerelease: true }),
      release("latest-build"),
    ];
    expect(pickLatest(list, { prereleases: false })?.version).toBe("2.1.0");
    expect(pickLatest(list, { prereleases: true })?.version).toBe("2.1.5-rc.1");
    expect(pickLatest([], { prereleases: false })).toBeNull();
  });

  test("GitHub に User-Agent 付きで問い合わせ、404 は分かる文にする", async () => {
    const seen: { url: string; headers: Headers }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: new Headers(init.headers) });
      return url.includes("missing")
        ? new Response("{}", { status: 404 })
        : Response.json([release("v2.1.0")]);
    }) as unknown as typeof fetch;
    const options = { apiUrl: "https://api.example/", prereleases: false, timeoutMs: 1000 };
    const latest = await fetchLatestRelease({ ...options, repository: "o/r", fetch: fakeFetch });
    expect(latest).toMatchObject({ version: "2.1.0", tag: "v2.1.0", notes: "notes v2.1.0" });
    expect(seen[0]?.url).toBe("https://api.example/repos/o/r/releases?per_page=30");
    expect(seen[0]?.headers.get("user-agent")).toBe("acs-kiosk");
    await expect(
      fetchLatestRelease({ ...options, repository: "o/missing", fetch: fakeFetch }),
    ).rejects.toThrow("見つかりません");
  });
});

describe("定時再起動の時刻", () => {
  test("今日のその時刻がまだなら今日、過ぎていれば(ちょうども)明日", () => {
    const at = (s: string) => new Date(s);
    expect(nextDailyAt("04:00", at("2026-12-02T03:59:00")).getTime()).toBe(
      at("2026-12-02T04:00:00").getTime(),
    );
    expect(nextDailyAt("04:00", at("2026-12-02T04:00:00")).getTime()).toBe(
      at("2026-12-03T04:00:00").getTime(),
    );
    expect(nextDailyAt("00:30", at("2026-12-31T23:00:00")).getTime()).toBe(
      at("2027-01-01T00:30:00").getTime(),
    );
  });
});

describe("acs-host とのファイルのやり取り", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "acs-agent-"));
    await mkdir(join(dir, "requests"));
    await mkdir(join(dir, "state/results"), { recursive: true });
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("依頼のファイルを置き、返事のファイルを読む", async () => {
    const agent = createFileAgent(dir, { pollMs: 10 });
    const pending = agent.request("volume", "40", 2000);
    // 偽の acs-host: 依頼が置かれたら返事を書く
    let name: string | undefined;
    while (!name) {
      name = (await readdir(join(dir, "requests")))[0];
      await Bun.sleep(5);
    }
    expect(name).toMatch(/^[0-9a-z]{1,20}-[0-9a-z]{1,20}\.volume\.40$/);
    const id = name.split(".")[0];
    await writeFile(
      join(dir, "state/results", `${id}.json`),
      JSON.stringify({ id, ok: true, code: "done", at: "2026-12-02T10:00:00+09:00", volume: 40 }),
    );
    expect(await pending).toMatchObject({ ok: true, volume: 40 });
  });

  test("返事が来なければ、置いた依頼を取り消して timeout にする", async () => {
    const agent = createFileAgent(dir, { pollMs: 10 });
    const error = await agent.request("reboot", null, 100).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HostAgentError);
    expect((error as HostAgentError).kind).toBe("timeout");
    expect(await readdir(join(dir, "requests"))).toEqual([]);
  });

  test("依頼のフォルダがなければ unreachable、引数の形が違えば置かない", async () => {
    const missing = createFileAgent(join(dir, "nope"), { pollMs: 10 });
    const error = await missing.request("ping", null, 100).catch((e: unknown) => e);
    expect((error as HostAgentError).kind).toBe("unreachable");
    const agent = createFileAgent(dir, { pollMs: 10 });
    await expect(agent.request("volume", "../../x", 100)).rejects.toThrow("引数");
    await expect(agent.request("update", "latest", 100)).rejects.toThrow("引数");
    await expect(agent.request("reboot", "now", 100)).rejects.toThrow("引数");
    expect(await readdir(join(dir, "requests"))).toEqual([]);
  });

  test("更新の進み具合を読む。2.0 の acs-host が書いたもの(rebootRequired なし)も読める", async () => {
    const agent = createFileAgent(dir);
    expect(await agent.readUpdate()).toBeNull();
    const run = {
      state: "succeeded",
      step: "done",
      from: "2.0.1",
      to: "2.0.2",
      startedAt: "a",
      finishedAt: "b",
      reason: null,
      backup: null,
    } as const;
    await writeFile(join(dir, "state/update.json"), JSON.stringify(run));
    expect(await agent.readUpdate()).toEqual({ ...run, rebootRequired: false });
    await writeFile(
      join(dir, "state/update.json"),
      JSON.stringify({ ...run, step: "verify", state: "running", rebootRequired: true }),
    );
    expect(await agent.readUpdate()).toMatchObject({ step: "verify", rebootRequired: true });
    // 知らない段階は読まない
    await writeFile(join(dir, "state/update.json"), JSON.stringify({ ...run, step: "dance" }));
    expect(await agent.readUpdate()).toBeNull();
  });

  test("本物の acs-host と、ping と音量をやり取りできる", async () => {
    // acs-host.path の代わりに、依頼が置かれたら acs-host process を動かす
    const stubs = join(dir, "stubs");
    await mkdir(stubs);
    const stub = async (name: string, body: string) => {
      await writeFile(join(stubs, name), `#!/usr/bin/env bash\n${body}\n`);
      await chmod(join(stubs, name), 0o755);
    };
    await stub("id", "echo 1001");
    await stub("runuser", 'while [[ $1 != -- ]]; do shift; done; shift; exec "$@"');
    await writeFile(join(dir, "volume"), "0.30");
    await stub(
      "wpctl",
      `case $1 in get-volume) echo "Volume: $(cat ${dir}/volume)";; set-volume) p=\${5%\\%}; printf '0.%02d' "$p" > ${dir}/volume;; esac`,
    );
    const script = join(import.meta.dir, "../../../../../prod/host/acs-host");
    let watching = true;
    const watcher = (async () => {
      while (watching) {
        if ((await readdir(join(dir, "requests"))).length > 0) {
          Bun.spawnSync(["bash", script, "process"], {
            env: {
              PATH: `${stubs}:${process.env.PATH}`,
              ACS_HOST_CONF: join(dir, "none"),
              ACS_HOST_DIR: dir,
            },
          });
        }
        await Bun.sleep(10);
      }
    })();
    try {
      const agent = createFileAgent(dir, { pollMs: 10 });
      expect(await agent.request("ping", null, 5000)).toMatchObject({ ok: true, volume: 30 });
      expect(await agent.request("volume", "65", 5000)).toMatchObject({ ok: true, volume: 65 });
      expect(await agent.readVolume()).toMatchObject({ percent: 65 });
    } finally {
      watching = false;
      await watcher;
    }
  });
});

// ---- サービス ----

function fakeSettings(patch: (s: Settings) => void = () => {}): SettingsService {
  const settings = structuredClone(DEFAULT_SETTINGS);
  patch(settings);
  return {
    current: () => settings,
    snapshot: () => ({ values: settings, overridden: [] }),
    patch: async () => ({ ok: true, snapshot: { values: settings, overridden: [] } }),
    revisions: async () => [],
  };
}

interface FakeAgent extends HostAgent {
  calls: string[];
  replies: Partial<Record<string, Partial<AgentReply> | "timeout">>;
  update: HostUpdateRun | null;
}

function fakeAgent(configured = true): FakeAgent {
  const agent: FakeAgent = {
    configured,
    calls: [],
    replies: {},
    update: null,
    async request(action, arg) {
      agent.calls.push(arg ? `${action} ${arg}` : action);
      const reply = agent.replies[action];
      if (reply === "timeout") throw new HostAgentError("acs-host が応答しません", "timeout");
      return { id: "x-y", ok: true, code: "done", at: "2026-12-02T10:00:00+09:00", ...reply };
    },
    readUpdate: async () => agent.update,
    readVolume: async () => null,
    readLog: async (source) => ({ text: `log of ${source}`, collectedAt: "2026-12-02T01:00:00Z" }),
  };
  return agent;
}

const releasesFetch = (...tags: string[]) =>
  (async () => Response.json(tags.map((tag) => release(tag)))) as unknown as typeof fetch;

function setup(
  options: {
    agent?: FakeAgent;
    settings?: (s: Settings) => void;
    fetch?: typeof fetch;
    now?: () => Date;
    version?: string;
  } = {},
) {
  const agent = options.agent ?? fakeAgent();
  const bus = new EventBus();
  const events: HostStatus[] = [];
  bus.on("host.status", ({ status }) => {
    events.push(status);
  });
  const service = createHostService({
    settings: fakeSettings(options.settings),
    bus,
    agent,
    version: options.version ?? "2.0.0",
    fetch: options.fetch ?? releasesFetch("v2.1.0", "v2.0.0"),
    now: options.now,
    pollMs: { update: 10, schedule: 10 },
  });
  return { service, agent, bus, events };
}

describe("本体の操作(サービス)", () => {
  test("acs-host がない環境では、どの操作も 503 で断り、GitHub にも自分からは問い合わせない", async () => {
    let fetched = 0;
    const { service } = setup({
      agent: fakeAgent(false),
      fetch: (async () => {
        fetched += 1;
        return Response.json([]);
      }) as unknown as typeof fetch,
    });
    service.start();
    expect(service.status().agent).toEqual({ state: "unconfigured" });
    for (const run of [
      () => service.startUpdate(),
      () => service.power("reboot"),
      () => service.logs("app"),
    ]) {
      const error = await run().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HostActionError);
      expect((error as HostActionError).status).toBe(503);
    }
    expect(fetched).toBe(0);
    service.stop();
  });

  test("ping で つながり・音量 を確かめ、音量が設定と違えば合わせる", async () => {
    const agent = fakeAgent();
    agent.replies.ping = { volume: 30 };
    agent.replies.volume = { volume: 70 };
    const { service } = setup({
      agent,
      settings: (s) => {
        s.system.volume = 70;
      },
    });
    const status = await service.refresh();
    expect(status.agent.state).toBe("ready");
    expect(agent.calls).toEqual(["ping", "volume 70"]);
    expect(status.volume).toMatchObject({ percent: 70, error: null });
  });

  test("新しいリリースがあれば更新でき、acs-host にそのバージョンを頼む", async () => {
    const { service, agent } = setup();
    await service.refresh();
    const checked = await service.checkReleases();
    expect(checked.release).toMatchObject({
      state: "ok",
      newer: true,
      latest: { version: "2.1.0" },
    });
    expect(checked.canUpdate).toBe(true);
    agent.replies.update = { code: "started" };
    const started = await service.startUpdate();
    expect(agent.calls).toContain("update 2.1.0");
    expect(started.update).toMatchObject({ state: "running", from: "2.0.0", to: "2.1.0" });
    expect(started.canUpdate).toBe(false);
    // 更新している間は、もう 1 度も再起動もできない
    await expect(service.startUpdate()).rejects.toMatchObject({ status: 409 });
    await expect(service.power("reboot")).rejects.toMatchObject({ status: 409 });
  });

  test("更新の進み具合は、終わるまで読み直して配る", async () => {
    const agent = fakeAgent();
    agent.replies.update = { code: "started" };
    const { service, events } = setup({ agent });
    service.start();
    await service.checkReleases();
    await service.startUpdate();
    expect(service.status().update).toMatchObject({ step: "fetch", rebootRequired: false });
    const base = {
      from: "2.0.0",
      to: "2.1.0",
      startedAt: "x",
      reason: null,
      backup: "b",
      rebootRequired: false,
    };
    agent.update = { ...base, state: "running", step: "prepare", finishedAt: null };
    await Bun.sleep(40);
    expect(service.status().update?.step).toBe("prepare");
    agent.update = { ...base, state: "succeeded", step: "done", finishedAt: "y" };
    await Bun.sleep(40);
    expect(service.status().update?.state).toBe("succeeded");
    expect(events.some((s) => s.update?.step === "prepare")).toBe(true);
    service.stop();
  });

  test("今が最新なら 409、更新中と断られたら 409、返事がなければ 504", async () => {
    const latest = setup({ fetch: releasesFetch("v2.0.0") });
    await latest.service.refresh();
    expect((await latest.service.checkReleases()).canUpdate).toBe(false);
    await expect(latest.service.startUpdate()).rejects.toMatchObject({ status: 409 });

    const busy = setup();
    await busy.service.refresh();
    await busy.service.checkReleases();
    busy.agent.replies.update = { ok: false, code: "busy" };
    await expect(busy.service.startUpdate()).rejects.toMatchObject({ status: 409 });

    const silent = setup();
    silent.agent.replies.reboot = "timeout";
    await expect(silent.service.power("reboot")).rejects.toMatchObject({ status: 504 });
    expect(silent.service.status().agent.state).toBe("unreachable");
  });

  test("GitHub に届かなければ、エラーとして残し更新はできない", async () => {
    const { service } = setup({
      fetch: (async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    });
    await service.refresh();
    const status = await service.checkReleases();
    expect(status.release).toMatchObject({ state: "error", error: "network down" });
    expect(status.canUpdate).toBe(false);
  });

  test("再起動を頼むと power が付き、更新ボタンは押せなくなる", async () => {
    const { service, agent } = setup();
    await service.refresh();
    await service.checkReleases();
    const status = await service.power("reboot");
    expect(agent.calls).toContain("reboot");
    expect(status.power).toBe("reboot");
    expect(status.canUpdate).toBe(false);
  });

  test("ログは設定の行数で集め、更新の記録は頼まずに読む", async () => {
    const { service, agent } = setup({
      settings: (s) => {
        s.system.logLines = 300;
      },
    });
    expect(await service.logs("app")).toMatchObject({ source: "app", text: "log of app" });
    expect(await service.logs("update")).toMatchObject({ text: "log of update" });
    expect(agent.calls).toEqual(["logs app.300"]);
    agent.replies.logs = { ok: false, code: "failed" };
    await expect(service.logs("system")).rejects.toMatchObject({ status: 500 });
  });

  test("音量の設定を保存したら、acs-host に頼む", async () => {
    const { service, agent, bus } = setup({
      settings: (s) => {
        s.system.volume = 45;
      },
    });
    service.start();
    await Bun.sleep(5);
    agent.calls.length = 0;
    await bus.emit("settings.changed", { keys: ["system.volume"] });
    await Bun.sleep(5);
    expect(agent.calls).toEqual(["volume 45"]);
    service.stop();
  });

  test("定時再起動: 決めた時刻を過ぎたら 1 回だけ頼み、次は翌日にする", async () => {
    let clock = new Date("2026-12-02T03:59:59");
    const { service, agent } = setup({
      now: () => clock,
      settings: (s) => {
        s.system.rebootEnabled = true;
        s.system.rebootTime = "04:00";
      },
    });
    service.start();
    expect(service.status().nextRebootAt).toBe(new Date("2026-12-02T04:00:00").toISOString());
    await Bun.sleep(30);
    expect(agent.calls).not.toContain("reboot");
    clock = new Date("2026-12-02T04:00:01");
    await Bun.sleep(50);
    expect(agent.calls.filter((c) => c === "reboot")).toHaveLength(1);
    expect(service.status().nextRebootAt).toBe(new Date("2026-12-03T04:00:00").toISOString());
    service.stop();
  });

  test("定時再起動がオフなら予定を出さない", () => {
    const { service } = setup();
    service.start();
    expect(service.status().nextRebootAt).toBeNull();
    service.stop();
  });
});
