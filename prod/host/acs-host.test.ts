/**
 * acs-host(本番機で root で動くスクリプト)を、ホストのコマンドを偽物に差し替えて確かめる。
 * docker・systemctl・systemd-run・wpctl・runuser・curl・journalctl・id は stubs/ の偽物が答え、
 * 呼ばれた引数を calls.log に残す。本物の Docker や電源には触らない。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "acs-host");

const STUBS: Record<string, string> = {
  docker: `#!/usr/bin/env bash
echo "docker $*" >>"$STUB_DIR/calls.log"
args=" $* "
case $args in
  *" pg_dump "*) [[ -n \${STUB_BACKUP_FAIL-} ]] && exit 1; echo "-- dump" ;;
  *" pull "*) [[ -n \${STUB_PULL_FAIL-} ]] && exit 1; exit 0 ;;
  *" up -d "*)
    version=$(sed -n 's/^ACS_VERSION=//p' "$ACS_DIR/.env" | tail -1)
    # STUB_BROKEN のバージョンは起動しても応答しない
    if [[ $version == "\${STUB_BROKEN-}" ]]; then rm -f "$STUB_DIR/health"; else echo "\${version:-2.0.0}" >"$STUB_DIR/health"; fi ;;
  *" logs "*) printf 'app-1  | line %s\\n' 1 2 3 ;;
esac
exit 0
`,
  curl: `#!/usr/bin/env bash
[[ -s "$STUB_DIR/health" ]] || exit 7
printf '{"status":"ok","version":"%s"}' "$(cat "$STUB_DIR/health")"
`,
  systemctl: `#!/usr/bin/env bash
echo "systemctl $*" >>"$STUB_DIR/calls.log"
if [[ $1 == is-active ]]; then [[ -n \${STUB_UPDATING-} ]] && exit 0 || exit 3; fi
`,
  "systemd-run": `#!/usr/bin/env bash
echo "systemd-run $*" >>"$STUB_DIR/calls.log"
[[ -n \${STUB_RUN_FAIL-} ]] && exit 1
# 更新は、その場で(同期して)走らせる。電源の操作は記録だけ
while [[ $# -gt 0 && $1 == --* ]]; do shift; done
[[ \${2-} == run-update ]] && "$@" >/dev/null 2>&1
exit 0
`,
  id: `#!/usr/bin/env bash
echo 1001
`,
  runuser: `#!/usr/bin/env bash
while [[ $1 != -- ]]; do shift; done
shift
exec "$@"
`,
  wpctl: `#!/usr/bin/env bash
echo "wpctl $*" >>"$STUB_DIR/calls.log"
[[ -n \${STUB_NO_AUDIO-} ]] && exit 1
case $1 in
  get-volume) echo "Volume: $(cat "$STUB_DIR/volume")" ;;
  set-volume) p=\${5%\\%}; printf '%d.%02d' $((p / 100)) $((p % 100)) >"$STUB_DIR/volume" ;;
esac
`,
  journalctl: `#!/usr/bin/env bash
echo "journalctl $*" >>"$STUB_DIR/calls.log"
echo "kernel: hello"
`,
};

let root: string;
let env: Record<string, string>;
const requests = () => join(root, "host/requests");
const state = (...path: string[]) => join(root, "host/state", ...path);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "acs-host-"));
  const stubs = join(root, "stubs");
  await mkdir(stubs);
  for (const [name, body] of Object.entries(STUBS)) {
    await writeFile(join(stubs, name), body);
    await chmod(join(stubs, name), 0o755);
  }
  await mkdir(requests(), { recursive: true });
  await mkdir(join(root, "acs"));
  await mkdir(join(root, "kiosk-logs"));
  await writeFile(join(root, "acs/.env"), "POSTGRES_PASSWORD=x\nACS_VERSION=2.0.0\n");
  await writeFile(join(root, "health"), "2.0.0");
  await writeFile(join(root, "volume"), "0.55");
  await writeFile(join(root, "kiosk-logs/kiosk.log"), "one\ntwo\nthree\n");
  env = {
    PATH: `${stubs}:${process.env.PATH}`,
    STUB_DIR: root,
    ACS_HOST_CONF: join(root, "none.env"),
    ACS_DIR: join(root, "acs"),
    ACS_HOST_DIR: join(root, "host"),
    KIOSK_LOG_DIR: join(root, "kiosk-logs"),
    ACS_UPDATE_WAIT_SECONDS: "1",
    ACS_UPDATE_POLL_SECONDS: "0.1",
  };
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 依頼を置いて `acs-host process` を 1 回動かす */
async function run(names: string[], extra: Record<string, string> = {}) {
  for (const name of names) await writeFile(join(requests(), name), "");
  const proc = Bun.spawnSync(["bash", SCRIPT, "process"], { env: { ...env, ...extra } });
  expect(proc.exitCode).toBe(0);
  return proc.stderr.toString();
}

const result = async (id: string) =>
  JSON.parse(await readFile(state("results", `${id}.json`), "utf8"));
const calls = async () => (await readFile(join(root, "calls.log"), "utf8").catch(() => "")).trim();
const json = async (name: string) => JSON.parse(await readFile(state(name), "utf8"));

describe("依頼の受け付け", () => {
  test("ping に答え、音量と動いた時刻を書く。依頼のファイルは消す", async () => {
    await run(["a1-b1.ping"]);
    expect(await result("a1-b1")).toMatchObject({
      id: "a1-b1",
      ok: true,
      code: "done",
      volume: 55,
    });
    expect(await json("volume.json")).toMatchObject({ percent: 55 });
    expect(await json("agent.json")).toMatchObject({ protocol: 1 });
    expect(await readdir(requests())).toEqual([]);
  });

  test("読めない名前の依頼は、何もせずに捨てる", async () => {
    await run(["nope", "A1-B1.ping", "a1-b1.ping.x;rm", "a1-b1..ping", "a1-b1.ping.$(id)"]);
    expect(await readdir(requests())).toEqual([]);
    expect(await readdir(state("results"))).toEqual([]);
  });

  test("知らない操作と、引数の付いた reboot は invalid で返す", async () => {
    await run(["a1-b1.format", "a2-b2.reboot.now"]);
    expect(await result("a1-b1")).toMatchObject({ ok: false, code: "invalid" });
    expect(await result("a2-b2")).toMatchObject({ ok: false, code: "invalid" });
    expect(await calls()).not.toContain("systemd-run");
  });

  test("ディレクトリやリンクは依頼として扱わず、リンクの先には触らない", async () => {
    const target = join(root, "precious");
    await writeFile(target, "keep");
    await symlink(target, join(requests(), "a1-b1.reboot"));
    await mkdir(join(requests(), "a2-b2.poweroff"));
    await run([]);
    expect(await readdir(requests())).toEqual([]);
    expect(await readFile(target, "utf8")).toBe("keep");
    expect(await calls()).not.toContain("systemd-run");
  });
});

describe("音量", () => {
  test("volume.40 で 40% にし、読み直した値を返す", async () => {
    await run(["a1-b1.volume.40"]);
    expect(await result("a1-b1")).toMatchObject({ ok: true, volume: 40 });
    expect(await calls()).toContain("wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ 40%");
    expect(await json("volume.json")).toMatchObject({ percent: 40 });
  });

  test("0〜100 でなければ invalid、音の出力がなければ no-audio", async () => {
    await run(["a1-b1.volume.101", "a2-b2.volume.07"]);
    expect(await result("a1-b1")).toMatchObject({ ok: false, code: "invalid" });
    expect(await result("a2-b2")).toMatchObject({ ok: false, code: "invalid" });
    await run(["a3-b3.volume.50"], { STUB_NO_AUDIO: "1" });
    expect(await result("a3-b3")).toMatchObject({ ok: false, code: "no-audio" });
  });
});

describe("ログ", () => {
  test("コンテナのログは docker compose logs から、行数を付けて集める", async () => {
    await run(["a1-b1.logs.app.100"]);
    expect(await result("a1-b1")).toMatchObject({ ok: true });
    expect(await readFile(state("logs/app.log"), "utf8")).toContain("app-1  | line 3");
    expect(await calls()).toContain("logs --no-color --timestamps --tail 100 app");
  });

  test("キオスクのログは末尾から、OS のログは journalctl から集める", async () => {
    await run(["a1-b1.logs.kiosk.2", "a2-b2.logs.system.50"]);
    expect(await readFile(state("logs/kiosk.log"), "utf8")).toBe("two\nthree\n");
    expect(await readFile(state("logs/system.log"), "utf8")).toContain("kernel: hello");
    expect(await calls()).toContain("journalctl -b --no-pager -o short-iso -n 50");
  });

  test("知らない出どころは invalid", async () => {
    await run(["a1-b1.logs.shadow.10", "a2-b2.logs.app.0"]);
    expect(await result("a1-b1")).toMatchObject({ ok: false, code: "invalid" });
    expect(await result("a2-b2")).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("再起動・電源オフ", () => {
  test("少し待ってから systemctl で行うよう予約する", async () => {
    await run(["a1-b1.reboot", "a2-b2.poweroff"]);
    expect(await result("a1-b1")).toMatchObject({ ok: true, code: "done" });
    const log = await calls();
    expect(log).toContain("--unit=acs-reboot-a1-b1 --on-active=3s systemctl reboot");
    expect(log).toContain("--unit=acs-poweroff-a2-b2 --on-active=3s systemctl poweroff");
  });

  test("更新している間は busy で断る", async () => {
    await run(["a1-b1.reboot"], { STUB_UPDATING: "1" });
    expect(await result("a1-b1")).toMatchObject({ ok: false, code: "busy" });
    expect(await calls()).not.toContain("systemd-run");
  });
});

describe("更新", () => {
  test("退避 → .env の書き換え → pull → 入れ替え → 応答の確認、の順に進む", async () => {
    await run(["a1-b1.update.v2.1.0"]);
    expect(await result("a1-b1")).toMatchObject({ ok: true, code: "started" });
    const update = await json("update.json");
    expect(update).toMatchObject({
      state: "succeeded",
      step: "done",
      from: "2.0.0",
      to: "2.1.0",
      reason: null,
    });
    expect(update.backup).toMatch(/^backups\/acs-before-2\.1\.0-\d{8}-\d{6}\.sql\.gz$/);
    expect(await readFile(join(root, "acs", update.backup))).not.toHaveLength(0);
    expect(await readFile(join(root, "acs/.env"), "utf8")).toContain("ACS_VERSION=2.1.0");
    const order = (await calls())
      .split("\n")
      .filter((line) => line.startsWith("docker"))
      .map((line) => line.replace(/^docker compose --project-directory \S+ /, ""));
    expect(order).toEqual([
      "exec -T postgres pg_dump -U acs acs",
      "pull app",
      "up -d app",
      "docker image prune -f",
    ]);
    expect(await readFile(state("update.log"), "utf8")).toContain("2.1.0 が応答しました");
  });

  test("イメージを取れなければ .env を戻してやめる(入れ替えない)", async () => {
    await run(["a1-b1.update.2.1.0"], { STUB_PULL_FAIL: "1" });
    expect(await json("update.json")).toMatchObject({
      state: "failed",
      step: "pull",
      reason: "pull-failed",
    });
    expect(await readFile(join(root, "acs/.env"), "utf8")).toContain("ACS_VERSION=2.0.0");
    expect(await calls()).not.toContain("up -d");
  });

  test("退避できなければ何も変えずにやめる", async () => {
    await run(["a1-b1.update.2.1.0"], { STUB_BACKUP_FAIL: "1" });
    expect(await json("update.json")).toMatchObject({ state: "failed", reason: "backup-failed" });
    expect(await calls()).not.toContain("pull");
  });

  test("新しいバージョンが応答しなければ、前のバージョンに戻す", async () => {
    await run(["a1-b1.update.2.1.0"], { STUB_BROKEN: "2.1.0" });
    expect(await json("update.json")).toMatchObject({
      state: "rolledBack",
      step: "rollback",
      reason: "health-timeout",
    });
    expect(await readFile(join(root, "acs/.env"), "utf8")).toContain("ACS_VERSION=2.0.0");
    expect(await readFile(join(root, "health"), "utf8")).toContain("2.0.0");
  });

  test("ACS_VERSION のない .env には書き足す", async () => {
    await writeFile(join(root, "acs/.env"), "POSTGRES_PASSWORD=x\n");
    await run(["a1-b1.update.2.1.0"]);
    expect(await readFile(join(root, "acs/.env"), "utf8")).toBe(
      "POSTGRES_PASSWORD=x\n\nACS_VERSION=2.1.0\n",
    );
  });

  test("バージョンの形でなければ invalid、更新中なら busy", async () => {
    await run(["a1-b1.update.latest", "a2-b2.update.2.1"]);
    expect(await result("a1-b1")).toMatchObject({ ok: false, code: "invalid" });
    expect(await result("a2-b2")).toMatchObject({ ok: false, code: "invalid" });
    await run(["a3-b3.update.2.1.0"], { STUB_UPDATING: "1" });
    expect(await result("a3-b3")).toMatchObject({ ok: false, code: "busy" });
  });
});
