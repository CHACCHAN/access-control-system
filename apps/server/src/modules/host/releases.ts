import type { HostRelease } from "@acs/contracts";
import { z } from "zod";

/** GitHub の REST API のリリース(使うところだけ) */
const githubReleaseSchema = z.object({
  tag_name: z.string(),
  name: z.string().nullable(),
  html_url: z.string(),
  published_at: z.string().nullable(),
  body: z.string().nullable(),
  prerelease: z.boolean(),
  draft: z.boolean(),
});
type GithubRelease = z.infer<typeof githubReleaseSchema>;

/** v を付けてもよいバージョン。イメージのタグ(release.yaml の type=semver)と同じ形 */
const VERSION_RE = /^v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?)$/;

/** タグからバージョンを取り出す。バージョンの形でなければ null */
export function versionOf(tag: string): string | null {
  return VERSION_RE.exec(tag.trim())?.[1] ?? null;
}

/** candidate が current より新しいか(semver で比べる。比べられなければ false) */
export function isNewer(candidate: string, current: string): boolean {
  try {
    return Bun.semver.order(candidate, current) > 0;
  } catch {
    return false;
  }
}

/** 下書きと(切っていれば)プレリリースを除き、バージョンのいちばん大きいものを選ぶ */
export function pickLatest(
  releases: readonly GithubRelease[],
  options: { prereleases: boolean },
): HostRelease | null {
  let latest: HostRelease | null = null;
  for (const release of releases) {
    if (release.draft || (release.prerelease && !options.prereleases)) continue;
    const version = versionOf(release.tag_name);
    if (!version) continue;
    if (latest && !isNewer(version, latest.version)) continue;
    latest = {
      version,
      tag: release.tag_name,
      name: release.name?.trim() || release.tag_name,
      url: release.html_url,
      publishedAt: release.published_at,
      notes: release.body ?? "",
      prerelease: release.prerelease,
    };
  }
  return latest;
}

/** GitHub からリポジトリのリリースを取り、いちばん新しいものを返す。取れなければ例外 */
export async function fetchLatestRelease(options: {
  apiUrl: string;
  repository: string;
  prereleases: boolean;
  timeoutMs: number;
  fetch: typeof fetch;
}): Promise<HostRelease | null> {
  const base = options.apiUrl.replace(/\/+$/, "");
  const url = `${base}/repos/${options.repository}/releases?per_page=30`;
  const res = await options.fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      // GitHub は User-Agent のない要求を断る
      "User-Agent": "acs-kiosk",
    },
    signal: AbortSignal.timeout(options.timeoutMs),
  });
  if (res.status === 404) {
    throw new Error(`リポジトリ ${options.repository} が見つかりません(HTTP 404)`);
  }
  if (res.status === 403 || res.status === 429) {
    throw new Error(
      `GitHub に断られました(HTTP ${res.status})。問い合わせの回数の上限なら、しばらくすると戻る`,
    );
  }
  if (!res.ok) throw new Error(`GitHub からリリースを取れません(HTTP ${res.status})`);
  const parsed = z.array(githubReleaseSchema).safeParse(await res.json());
  if (!parsed.success) throw new Error("GitHub の応答の形が想定と違います");
  return pickLatest(parsed.data, { prereleases: options.prereleases });
}
