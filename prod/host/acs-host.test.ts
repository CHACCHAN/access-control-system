/**
 * acs-host・install・setup(本番機で root で動かすスクリプト)を、ホストのコマンドを偽物に差し替えて確かめる。
 * docker・systemctl・systemd-run・wpctl・runuser・curl・journalctl・apt-get などは stubs/ の偽物が答え、
 * 呼ばれた引数を calls.log に残す。本物の Docker・systemd・apt や電源には触らない。
 * git と tar は本物を使い、このリポジトリの prod/ をそのまま載せた一時的なリポジトリからリリースを取り出す。
 * 本体に置くファイルは ACS_SYSROOT(一時ディレクトリ)の下に置く。
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  appendFile,
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOST = import.meta.dir;
const PROD = join(HOST, "..");

// git でリリースを取り出し、更新の待ち時間(1 秒)も含むので長めにする
setDefaultTimeout(30_000);

const STUBS: Record<string, string> = {
  docker: `#!/usr/bin/env bash
echo "docker $*" >>"$STUB_DIR/calls.log"
[[ $1 == compose ]] || exit 0
shift
file="" version="" project="" args=()
while (($#)); do
  case $1 in
    -f) file=$2; shift 2 ;;
    --env-file) [[ $2 == */release.env ]] && version=$(sed -n 's/^ACS_VERSION=//p' "$2"); shift 2 ;;
    --project-directory) project=$2; shift 2 ;;
    *) args+=("$1"); shift ;;
  esac
done
[[ -z $file ]] && file=$project/compose.yaml
services() { awk '/^services:/ { s = 1; next } /^[^ #]/ { s = 0 } s && /^  [a-z][a-z0-9_-]*:$/ { sub(/:$/, "", $1); print $1 }' "$file"; }
set -- "\${args[@]}"
case "$*" in
  "config --quiet") ;;
  "config --services") services ;;
  "config --images") grep -E '^ +image:' "$file" | awk '{ print $2 }' | sed "s/\\\${ACS_VERSION:-latest}/$version/" ;;
  "pull --quiet") [[ -n \${STUB_PULL_FAIL-} ]] && exit 1 ;;
  "exec -T postgres pg_dump"*) [[ -n \${STUB_BACKUP_FAIL-} ]] && exit 1; echo "-- dump" ;;
  "up -d --remove-orphans")
    [[ -n \${STUB_UP_FAIL-} ]] && exit 1
    # STUB_BROKEN の版は起動しても応答しない
    if [[ " \${STUB_BROKEN-} " == *" $version "* ]]; then rm -f "$STUB_DIR/health"; else echo "$version" >"$STUB_DIR/health"; fi ;;
  "ps --all --format"*)
    services | while read -r s; do
      # STUB_DOWN の「版:サービス」は動かない
      if [[ " \${STUB_DOWN-} " == *" $version:$s "* ]]; then echo "$s exited "; else echo "$s running healthy"; fi
    done ;;
  "ps --status running --services") [[ -n \${STUB_LEGACY_RUNNING-} ]] && echo postgres ;;
  "logs "*) printf 'app-1  | line %s\\n' 1 2 3 ;;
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
exit 0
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
[[ $1 == -u && -n \${STUB_NO_KIOSK_USER-} ]] && exit 1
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
  chown: `#!/usr/bin/env bash
exit 0
`,
  getent: `#!/usr/bin/env bash
case $1 in
  passwd) echo "$2:x:1001:1001:ACS kiosk:/home/$2:/bin/bash" ;;
  group) [[ $2 == docker ]] ;;
esac
`,
  "dpkg-query": `#!/usr/bin/env bash
name=\${@: -1}
[[ " \${STUB_MISSING_PKGS-} " == *" $name "* ]] && exit 1
printf 'install ok installed'
`,
  "apt-get": `#!/usr/bin/env bash
echo "apt-get $*" >>"$STUB_DIR/calls.log"
[[ $1 == install && -n \${STUB_APT_FAIL-} ]] && exit 100
exit 0
`,
  adduser: `#!/usr/bin/env bash
echo "adduser $*" >>"$STUB_DIR/calls.log"
`,
  usermod: `#!/usr/bin/env bash
echo "usermod $*" >>"$STUB_DIR/calls.log"
`,
};

let root: string;
let env: Record<string, string>;
const srv = (...path: string[]) => join(root, "srv", ...path);
const sys = (...path: string[]) => join(root, "sys", ...path);
const repo = () => join(root, "repo");
const requests = () => join(root, "host/requests");
const state = (...path: string[]) => join(root, "host/state", ...path);
const conf = () => sys("etc/acs/host.env");

function sh(cmd: string[], cwd?: string) {
  const proc = Bun.spawnSync(cmd, { cwd, env });
  if (proc.exitCode !== 0) {
    throw new Error(`${cmd.join(" ")}: ${proc.stderr.toString()}${proc.stdout.toString()}`);
  }
  return proc.stdout.toString();
}
const git = (...args: string[]) =>
  sh(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], repo());

/** いまの prod/ を載せたリポジトリを作り、タグを付けて origin に送る */
async function release(tag: string, change?: (prod: string) => Promise<void>) {
  const prod = join(repo(), "prod");
  await rm(prod, { recursive: true, force: true });
  await mkdir(prod);
  await cp(join(PROD, "compose.yaml"), join(prod, "compose.yaml"));
  await cp(join(PROD, ".env.example"), join(prod, ".env.example"));
  await cp(HOST, join(prod, "host"), { recursive: true, filter: (src) => !src.endsWith(".ts") });
  await change?.(prod);
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", tag);
  git("tag", tag);
  git("push", "-q", "origin", "HEAD", tag);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "acs-host-"));
  const stubs = join(root, "stubs");
  await mkdir(stubs);
  for (const [name, body] of Object.entries(STUBS)) {
    await writeFile(join(stubs, name), body);
    await chmod(join(stubs, name), 0o755);
  }
  await mkdir(requests(), { recursive: true });
  await mkdir(join(root, "kiosk-logs"));
  await writeFile(join(root, "volume"), "0.55");
  await writeFile(join(root, "kiosk-logs/kiosk.log"), "one\ntwo\nthree\n");
  env = {
    PATH: `${stubs}:${process.env.PATH}`,
    HOME: root,
    STUB_DIR: root,
    ACS_HOST_CONF: conf(),
    ACS_ROOT: srv(),
    ACS_SYSROOT: sys(),
    ACS_HOST_DIR: join(root, "host"),
    KIOSK_LOG_DIR: join(root, "kiosk-logs"),
    ACS_UPDATE_WAIT_SECONDS: "1",
    ACS_UPDATE_POLL_SECONDS: "0.1",
    ACS_VERIFY_AGENT_SECONDS: "0",
  };
  await mkdir(sys("etc/acs"), { recursive: true });
  await writeFile(conf(), `ACS_ROOT=${srv()}\nACS_REPO_DIR=${repo()}\n`);
  // 本番機の clone(repo)と、その origin
  sh(["git", "init", "-q", "--bare", join(root, "origin.git")]);
  sh(["git", "init", "-q", repo()]);
  git("remote", "add", "origin", join(root, "origin.git"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 依頼を置いて `acs-host process` を 1 回動かす */
async function run(names: string[], extra: Record<string, string> = {}) {
  for (const name of names) await writeFile(join(requests(), name), "");
  const proc = Bun.spawnSync(["bash", join(HOST, "acs-host"), "process"], {
    env: { ...env, ...extra },
  });
  expect(proc.exitCode).toBe(0);
  return proc.stderr.toString();
}

/** clone の setup を動かす(本番機で `sudo /opt/acs/prod/host/setup` するのと同じ) */
function setup(args: string[] = [], extra: Record<string, string> = {}) {
  return Bun.spawnSync(["bash", join(repo(), "prod/host/setup"), ...args], {
    env: { ...env, ...extra },
  });
}

const result = async (id: string) =>
  JSON.parse(await readFile(state("results", `${id}.json`), "utf8"));
const calls = async () => (await readFile(join(root, "calls.log"), "utf8").catch(() => "")).trim();
const clearCalls = () => writeFile(join(root, "calls.log"), "");
const json = async (name: string) => JSON.parse(await readFile(state(name), "utf8"));
const current = () => readlink(srv("current"));
const dockerCalls = async () =>
  (await calls())
    .split("\n")
    .filter((line) => line.startsWith("docker compose"))
    .map((line) =>
      line
        .replace(
          /^docker compose --project-directory \S+ --env-file \S+ --env-file \S+?\/(releases\/)?(?=[^/]+\/release\.env)/,
          "",
        )
        .replace(/\/release\.env -f \S+ /, " "),
    );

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
    expect(await json("agent.json")).toMatchObject({ protocol: 2 });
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
  test("コンテナのログは、今の版の docker compose logs から行数を付けて集める", async () => {
    await run(["a1-b1.logs.app.100", "a2-b2.logs.llm.10", "a3-b3.logs.redis.10"]);
    expect(await result("a1-b1")).toMatchObject({ ok: true });
    expect(await result("a2-b2")).toMatchObject({ ok: true });
    expect(await readFile(state("logs/app.log"), "utf8")).toContain("app-1  | line 3");
    const log = await calls();
    expect(log).toContain(
      `-f ${srv("current")}/compose.yaml logs --no-color --timestamps --tail 100 app`,
    );
    expect(log).toContain("--tail 10 llm");
    expect(log).toContain("--tail 10 redis");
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

describe("setup(最初の導入)", () => {
  test("初めての本番機に入れる: .env を作り、版を取り出し、本体のファイルを置いて動かす", async () => {
    await release("v2.0.0");
    const proc = setup([], { STUB_NO_KIOSK_USER: "1", STUB_MISSING_PKGS: "sway chromium" });
    expect(proc.exitCode).toBe(0);
    expect(proc.stdout.toString()).toContain("sudo reboot で再起動してください");

    // 版を省くと、いちばん新しいタグ。current はその版を指す
    expect(await current()).toBe("releases/2.0.0");
    expect(await readFile(srv("releases/2.0.0/release.env"), "utf8")).toBe("ACS_VERSION=2.0.0\n");
    const dotenv = await readFile(srv("shared/.env"), "utf8");
    expect(dotenv).toMatch(/^POSTGRES_PASSWORD=[0-9a-f]{48}$/m);
    expect(dotenv).not.toMatch(/^ACS_VERSION=/m);

    // 本体のファイル。path ユニットと自動ログインは、この本番機の値にして置く
    expect(await readFile(sys("usr/local/libexec/acs-host"), "utf8")).toBe(
      await readFile(join(HOST, "acs-host"), "utf8"),
    );
    expect(await readFile(sys("etc/systemd/system/acs-host.path"), "utf8")).toContain(
      `PathExistsGlob=${join(root, "host/requests")}/*`,
    );
    expect(
      await readFile(sys("etc/systemd/system/getty@tty1.service.d/autologin.conf"), "utf8"),
    ).toContain("--autologin kiosk ");
    expect(await readFile(sys("home/kiosk/.bash_profile"), "utf8")).toContain("exec sway");
    expect(await readFile(sys("usr/local/bin/acs-compose"), "utf8")).toContain(
      "current/compose.yaml",
    );

    const log = await calls();
    expect(log).toContain("apt-get install -y -q sway chromium");
    expect(log).toContain("adduser --disabled-password --comment ACS kiosk kiosk");
    expect(log).toContain("systemctl enable --quiet acs-host.path");
    // 前の版がないので DB は退避しない
    expect(log).not.toContain("pg_dump");
    expect(await dockerCalls()).toEqual([
      "docker compose version",
      "2.0.0 config --quiet",
      "2.0.0 pull --quiet",
      "2.0.0 config --quiet",
      "2.0.0 pull --quiet",
      "2.0.0 up -d --remove-orphans",
      "2.0.0 config --services",
      "2.0.0 ps --all --format {{.Service}} {{.State}} {{.Health}}",
      // なくても動くサービス(llm)も見て、動いていなければ記録だけする
      "2.0.0 config --services",
      "2.0.0 ps --all --format {{.Service}} {{.State}} {{.Health}}",
    ]);
    expect(await json("update.json")).toMatchObject({
      state: "succeeded",
      to: "2.0.0",
      backup: null,
      rebootRequired: true,
    });
  });

  test("clone の prod/ で動かしていた本番機から移す: DB を退避してから止め、data と .env を shared に移す", async () => {
    await release("v2.0.0");
    const legacy = join(repo(), "prod");
    await mkdir(join(legacy, "data/postgres"), { recursive: true });
    await writeFile(join(legacy, "data/postgres/PG_VERSION"), "18");
    await mkdir(join(legacy, "backups"));
    await writeFile(join(legacy, "backups/acs-2026-12-01.sql.gz"), "old");
    await writeFile(
      join(legacy, ".env"),
      "POSTGRES_PASSWORD=keep\nTZ=Asia/Tokyo\nACS_VERSION=1.9.0\n",
    );
    await writeFile(conf(), `ACS_DIR=${legacy}\nKIOSK_USER=kiosk\n`);

    const proc = setup(["v2.0.0"], { STUB_LEGACY_RUNNING: "1" });
    expect(proc.exitCode).toBe(0);
    expect(await readFile(srv("shared/data/postgres/PG_VERSION"), "utf8")).toBe("18");
    expect(await readFile(srv("shared/.env"), "utf8")).toBe(
      "POSTGRES_PASSWORD=keep\nTZ=Asia/Tokyo\n",
    );
    const backups = await readdir(srv("shared/backups"));
    expect(backups).toContain("acs-2026-12-01.sql.gz");
    expect(backups.some((name) => name.startsWith("acs-before-setup-"))).toBe(true);
    // 前の置き方で compose しても空の DB で動き出さないよう、.env を残さない
    expect(await readdir(legacy)).not.toContain(".env");
    expect(await readdir(legacy)).toContain(".env.moved-to-shared");
    // 前の形の host.env は控えて、新しいものを置く
    expect(await readFile(`${conf()}.before-setup`, "utf8")).toContain("ACS_DIR=");
    expect(await readFile(conf(), "utf8")).toContain(`ACS_REPO_DIR=${repo()}`);

    // 新しい版のイメージを取ってから、前の置き方を止める
    const log = await calls();
    const pull = log.indexOf("pull --quiet");
    const down = log.indexOf(`--project-directory ${legacy} down`);
    const up = log.indexOf("up -d --remove-orphans");
    expect(pull).toBeGreaterThan(-1);
    expect(down).toBeGreaterThan(pull);
    expect(up).toBeGreaterThan(down);
    expect(await current()).toBe("releases/2.0.0");
  });

  test("install のない古いタグは入れない", async () => {
    await release("v1.9.0", (prod) => rm(join(prod, "host/install")));
    const proc = setup(["1.9.0"]);
    expect(proc.exitCode).not.toBe(0);
    expect(proc.stderr.toString()).toContain("v1.9.0 を取り出せませんでした");
    expect(await readdir(srv("releases")).catch(() => [])).toEqual([]);
  });
});

describe("更新", () => {
  /** 2.0.0 を入れた本番機に、2.1.0(画面の設定が変わり、パッケージが 1 つ増える)を出しておく */
  async function installed(extra: string[] = []) {
    await release("v2.0.0");
    expect(setup(["2.0.0"]).exitCode).toBe(0);
    await release("v2.1.0", async (prod) => {
      await appendFile(join(prod, "host/sway.config"), "# 2.1.0\n");
      await appendFile(join(prod, "host/packages.txt"), "newpkg\n");
    });
    for (const tag of extra) await release(tag);
    await clearCalls();
  }

  test("取り出し → イメージ → 退避 → 本体のファイル → 入れ替え → 確かめ、の順に進む", async () => {
    await installed();
    await run(["a1-b1.update.v2.1.0"]);
    expect(await result("a1-b1")).toMatchObject({ ok: true, code: "started" });
    const update = await json("update.json");
    expect(update).toMatchObject({
      state: "succeeded",
      step: "done",
      from: "2.0.0",
      to: "2.1.0",
      reason: null,
      // 画面の設定(sway.config)が変わったので、再起動で反映する
      rebootRequired: true,
    });
    expect(update.backup).toMatch(/^backups\/acs-before-2\.1\.0-\d{8}-\d{6}\.sql\.gz$/);
    expect(await readFile(srv("shared", update.backup))).not.toHaveLength(0);
    expect(await current()).toBe("releases/2.1.0");
    expect(await readFile(sys("etc/acs/sway.config"), "utf8")).toContain("# 2.1.0");
    expect(await dockerCalls()).toEqual([
      "2.1.0 config --quiet",
      "2.1.0 pull --quiet",
      "current exec -T postgres pg_dump -U acs acs",
      "2.1.0 up -d --remove-orphans",
      "2.1.0 config --services",
      "2.1.0 ps --all --format {{.Service}} {{.State}} {{.Health}}",
      // なくても動くサービス(llm)も見て、動いていなければ記録だけする
      "2.1.0 config --services",
      "2.1.0 ps --all --format {{.Service}} {{.State}} {{.Health}}",
    ]);
    const log = await readFile(state("update.log"), "utf8");
    expect(log).toContain("2.1.0 が応答し、すべてのサービスが動いています");
    expect(log).toContain("[succeeded] done");
  });

  test("イメージを取れなければ、何も変えずにやめる", async () => {
    await installed();
    await run(["a1-b1.update.2.1.0"], { STUB_PULL_FAIL: "1" });
    expect(await json("update.json")).toMatchObject({
      state: "failed",
      step: "prepare",
      reason: "prepare-failed",
    });
    expect(await current()).toBe("releases/2.0.0");
    const log = await calls();
    expect(log).not.toContain("pg_dump");
    expect(log).not.toContain("up -d");
    expect(await readFile(sys("etc/acs/sway.config"), "utf8")).not.toContain("# 2.1.0");
  });

  test("タグがないか、退避できなければ、何も変えずにやめる", async () => {
    await installed();
    await run(["a1-b1.update.2.9.0"]);
    expect(await json("update.json")).toMatchObject({ state: "failed", reason: "fetch-failed" });
    await run(["a2-b2.update.2.1.0"], { STUB_BACKUP_FAIL: "1" });
    expect(await json("update.json")).toMatchObject({ state: "failed", reason: "backup-failed" });
    expect(await calls()).not.toContain("up -d");
    expect(await current()).toBe("releases/2.0.0");
  });

  test("新しい版が応答しなければ、前の版の本体のファイルと compose に戻す", async () => {
    await installed();
    await run(["a1-b1.update.2.1.0"], { STUB_BROKEN: "2.1.0" });
    expect(await json("update.json")).toMatchObject({
      state: "rolledBack",
      step: "rollback",
      reason: "verify-failed",
      rebootRequired: false,
    });
    expect(await current()).toBe("releases/2.0.0");
    expect(await readFile(join(root, "health"), "utf8")).toBe("2.0.0\n");
    expect(await readFile(sys("etc/acs/sway.config"), "utf8")).not.toContain("# 2.1.0");
    expect((await dockerCalls()).filter((line) => line.includes("up -d"))).toEqual([
      "2.1.0 up -d --remove-orphans",
      "2.0.0 up -d --remove-orphans",
    ]);
  });

  test("動かないサービスがあるときと、本体のファイルを入れられないときも戻す", async () => {
    await installed();
    await run(["a1-b1.update.2.1.0"], { STUB_DOWN: "2.1.0:voicevox" });
    expect(await json("update.json")).toMatchObject({
      state: "rolledBack",
      reason: "verify-failed",
    });
    expect(await readFile(state("update.log"), "utf8")).toContain("voicevox exited");
    // 2.1.0 で増えたパッケージを入れられない(前の版には要らないので、戻すことはできる)
    await run(["a2-b2.update.2.1.0"], { STUB_MISSING_PKGS: "newpkg", STUB_APT_FAIL: "1" });
    expect(await json("update.json")).toMatchObject({ state: "rolledBack", reason: "host-failed" });
    expect(await current()).toBe("releases/2.0.0");
  });

  test("llm(なくても動くサービス)だけが動かないときは、戻さずに続ける", async () => {
    await installed();
    await run(["a1-b1.update.2.1.0"], { STUB_DOWN: "2.1.0:llm" });
    expect(await json("update.json")).toMatchObject({ state: "succeeded", to: "2.1.0" });
    expect(await readFile(state("update.log"), "utf8")).toContain(
      "動いていないサービスがあります(なくても動くので続けます): llm exited",
    );
  });

  test("前の版でも動かなければ rollback-failed", async () => {
    await installed();
    await run(["a1-b1.update.2.1.0"], { STUB_BROKEN: "2.1.0 2.0.0" });
    expect(await json("update.json")).toMatchObject({
      state: "failed",
      step: "rollback",
      reason: "rollback-failed",
    });
  });

  test("古い版は ACS_KEEP_RELEASES 個まで残し、消した版だけのイメージを消す", async () => {
    await installed(["v2.1.1"]);
    await writeFile(conf(), `ACS_ROOT=${srv()}\nACS_REPO_DIR=${repo()}\nACS_KEEP_RELEASES=2\n`);
    await run(["a1-b1.update.2.1.0"]);
    expect((await readdir(srv("releases"))).sort()).toEqual(["2.0.0", "2.1.0"]);
    await run(["a2-b2.update.2.1.1"]);
    expect(await json("update.json")).toMatchObject({ state: "succeeded", from: "2.1.0" });
    expect((await readdir(srv("releases"))).sort()).toEqual(["2.1.0", "2.1.1"]);
    const log = await calls();
    expect(log).toContain("docker image rm ghcr.io/chacchan/access-control-system:2.0.0");
    expect(log).not.toContain("docker image rm postgres");
  });

  test("バージョンの形でなければ invalid、更新中なら busy", async () => {
    await run(["a1-b1.update.latest", "a2-b2.update.2.1"]);
    expect(await result("a1-b1")).toMatchObject({ ok: false, code: "invalid" });
    expect(await result("a2-b2")).toMatchObject({ ok: false, code: "invalid" });
    await run(["a3-b3.update.2.1.0"], { STUB_UPDATING: "1" });
    expect(await result("a3-b3")).toMatchObject({ ok: false, code: "busy" });
  });
});

describe("install", () => {
  const install = (command: string, extra: Record<string, string> = {}) =>
    Bun.spawnSync(["bash", srv("releases/2.0.0/host/install"), command], {
      env: { ...env, ACS_RELEASE: srv("releases/2.0.0"), ACS_VERSION: "2.0.0", ...extra },
    });

  test("host は、変わったものがなければ何も入れ直さない", async () => {
    await release("v2.0.0");
    expect(setup(["2.0.0"]).exitCode).toBe(0);
    await clearCalls();
    const proc = install("host");
    expect(proc.exitCode).toBe(0);
    expect(proc.stdout.toString()).not.toContain("入れました");
    const log = await calls();
    expect(log).not.toContain("daemon-reload");
    expect(log).not.toContain("apt-get");
    expect(log).toContain("systemctl start acs-host.path");
  });

  test("verify は、acs-host が依頼に答えるまで待つ", async () => {
    await release("v2.0.0");
    expect(setup(["2.0.0"]).exitCode).toBe(0);
    // 答えなければ失敗する
    const silent = install("verify", { ACS_VERIFY_AGENT_SECONDS: "1" });
    expect(silent.exitCode).toBe(1);
    expect(silent.stdout.toString()).toContain("依頼に答えません");
    // acs-host.path の代わりに、依頼が置かれたら acs-host process を動かす
    const agent = Bun.spawn(
      [
        "bash",
        "-c",
        `for i in $(seq 1 40); do bash ${join(HOST, "acs-host")} process; sleep 0.1; done`,
      ],
      { env, stdout: "ignore", stderr: "ignore" },
    );
    const answered = install("verify", { ACS_VERIFY_AGENT_SECONDS: "5" });
    agent.kill();
    expect(answered.stdout.toString()).toContain("acs-host が依頼に答えました");
    expect(answered.exitCode).toBe(0);
  });
});
