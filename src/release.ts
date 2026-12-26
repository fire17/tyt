import pinned from "./ffmpeg-fallback.json";
type Asset = { name: string; digest: string; browser_download_url: string };
export type Release = { tag_name: string; assets: Asset[]; fallback?: string };

// Use publisher-hosted checksums if GitHub's unauthenticated API quota is exhausted.
// The fallback never needs a GitHub login, token or browser.
export function parseTag(repo: string, location: string) {
  const prefix = "https://github.com/" + repo + "/releases/tag/";
  const tag = location.startsWith(prefix) ? location.slice(prefix.length) : "";
  if (!/^v?\d+(?:\.\d+){2}$/.test(tag))
    throw Error("Unexpected release tag for " + repo);
  return tag;
}
export function checksum(name: string, text: string) {
  const value = text
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .find((fields) => fields.length === 1 || fields[1] === name)?.[0];
  if (!value || !/^[a-f0-9]{64}$/.test(value))
    throw Error("No verified checksum for " + name);
  return "sha256:" + value;
}
export async function fallbackRelease(repo: string): Promise<Release> {
  if (repo === "eugeneware/ffmpeg-static") {
    // This upstream has no separate checksum file. Pin a known release for
    // bootstrap only. Never replace an existing version with the fallback.
    const base =
      "https://github.com/" +
      repo +
      "/releases/download/" +
      pinned.tag_name +
      "/";
    return {
      tag_name: pinned.tag_name,
      fallback: base,
      assets: Object.entries(pinned.digests).map(([name, digest]) => ({
        name,
        digest,
        browser_download_url: base + name,
      })),
    };
  }
  if (repo !== "fire17/tyt" && repo !== "yt-dlp/yt-dlp")
    throw Error("Unknown release publisher");
  const prefix = "https://github.com/" + repo + "/releases/";
  const result = await fetch(prefix + "latest", {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  await result.body?.cancel();
  const tag_name = parseTag(repo, result.headers.get("location") || "");
  return {
    tag_name,
    fallback: prefix + "download/" + tag_name + "/",
    assets: [],
  };
}
