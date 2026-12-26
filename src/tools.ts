import {
  existsSync,
  statSync,
  readFileSync,
  rmSync,
  chmodSync,
  renameSync,
} from "node:fs";
import { join, dirname, resolve } from "node:path";
import { root, win, home, atomic, binary, bundle, offline } from "./config";
import { version } from "../package.json";
import { fallbackRelease, checksum, type Release } from "./release";
export { version };
const state = join(root, "checked.json"),
  day = 86400000;
async function remote(url: string, timeout = 15000) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: { "user-agent": "tyt/" + version },
  });
  if (!r.ok) throw Error(new URL(url).hostname + " returned HTTP " + r.status);
  return r;
}
async function latest(repo: string): Promise<Release> {
  const r = await fetch(
    "https://api.github.com/repos/" + repo + "/releases/latest",
    {
      signal: AbortSignal.timeout(15000),
      headers: { "user-agent": "tyt/" + version },
    },
  );
  if (r.ok) return (await r.json()) as Release;
  await r.body?.cancel();
  if (r.status === 403 || r.status === 429) return fallbackRelease(repo);
  throw Error("GitHub release lookup returned HTTP " + r.status);
}
export function verify(bytes: Uint8Array, digest: string) {
  if (
    "sha256:" + new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !==
    digest
  )
    throw Error("Download checksum mismatch");
}
async function download(url: string, digest: string) {
  const bytes = new Uint8Array(await (await remote(url, 180000)).arrayBuffer());
  verify(bytes, digest);
  return bytes;
}
async function asset(release: Release, name: string) {
  const a = release.assets.find((a) => a.name === name);
  if (!a && release.fallback && release.assets.length === 0) {
    const file = name.startsWith("tyt") ? name + ".sha256" : "SHA2-256SUMS";
    const digest = checksum(
      name,
      await (await remote(release.fallback + file)).text(),
    );
    return download(release.fallback + name, digest);
  }
  if (!a?.digest) throw Error("No verified release for " + name);
  return download(a.browser_download_url, a.digest);
}
export function newer(target: string, current: string) {
  const a = target.replace(/^v/, "").split(".").map(Number),
    b = current.replace(/^v/, "").split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}
type Tool = "yt-dlp" | "node" | "ffmpeg" | "ffprobe";
type Found = { path: string; version: string };
function probe(path: string, name: Tool): Found | undefined {
  if (!existsSync(path)) return;
  try {
    const result = Bun.spawnSync(
      [path, name.startsWith("ff") ? "-version" : "--version"],
      { timeout: 18000, stderr: "ignore" },
    );
    if (!result.success) return;
    const text = result.stdout.toString().split("\n")[0];
    const v = text.match(/\d+(?:\.\d+)+/)?.[0];
    if (name === "node" && (!v || +v.split(".")[0] < 22)) return;
    if (name === "yt-dlp" && !v) return;
    return { path, version: v || text.slice(0, 80) };
  } catch {
    return;
  }
}
function cachedProbe(path: string, name: Tool, force: boolean) {
  if (!path || !existsSync(path)) return;
  let stamp = "";
  const file = join(root, "versions", name + ".json");
  try {
    const meta = statSync(path);
    stamp = [
      path,
      meta.size,
      meta.ino,
      meta.ctimeMs,
      meta.mtimeMs,
      meta.mode,
    ].join(":");
    if (!force) {
      const last = JSON.parse(readFileSync(file, "utf8"));
      if (
        last.stamp === stamp &&
        typeof last.version === "string" &&
        last.checked <= Date.now() &&
        Date.now() - last.checked < day
      )
        return { path, version: last.version as string };
    }
  } catch {}
  const found = probe(path, name);
  if (stamp && found)
    try {
      atomic(
        file,
        JSON.stringify({ stamp, checked: Date.now(), version: found.version }),
      );
    } catch {}
  return found;
}
function find(name: Tool, force = false) {
  const local = cachedProbe(binary(name), name, force);
  return local || cachedProbe(Bun.which(name) || "", name, force);
}
export function ytdlpAsset(platform: string, arch: string, musl = false) {
  if (!["arm64", "x64"].includes(arch))
    throw Error("Install yt-dlp on PATH for " + arch);
  if (platform === "darwin") return "yt-dlp_macos";
  if (platform === "win32")
    return arch === "arm64" ? "yt-dlp_arm64.exe" : "yt-dlp.exe";
  if (platform === "linux")
    return (
      "yt-dlp_" +
      (musl ? "musllinux" : "linux") +
      (arch === "arm64" ? "_aarch64" : "")
    );
  throw Error("Install yt-dlp manually on " + platform);
}
async function nodeAsset() {
  const base = "https://nodejs.org/dist/latest-v24.x/";
  const sums = await (await remote(base + "SHASUMS256.txt")).text();
  const suffix =
    "-" +
    (win ? "win" : process.platform) +
    "-" +
    process.arch +
    (win
      ? ".zip"
      : existsSync("/etc/alpine-release")
        ? "-musl.tar.gz"
        : ".tar.gz");
  const line = sums.split("\n").find((l) => l.trim().endsWith(suffix));
  if (!line) throw Error("Install Node 22 or newer on PATH.");
  const [sha, name] = line.trim().split(/\s+/);
  if (!/^node-v24\.[\w.-]+$/.test(name)) throw Error("Unexpected Node release");
  const member =
    name.replace(/(\.tar\.gz|\.zip)$/, "") + (win ? "/node.exe" : "/bin/node");
  return {
    version: name.split("-")[1],
    async load() {
      const archive = join(
        root,
        "node-" + crypto.randomUUID() + (win ? ".zip" : ".tgz"),
      );
      try {
        atomic(archive, await download(base + name, "sha256:" + sha));
        const result = Bun.spawnSync(["tar", "-xOf", archive, member], {
          maxBuffer: 256 * 1024 * 1024,
        });
        if (!result.success)
          throw Error("Could not extract Node. Install tar or Node 22+.");
        return result.stdout;
      } finally {
        rmSync(archive, { force: true });
      }
    },
  };
}
async function replace(name: Tool, data: Uint8Array) {
  const target = binary(name);
  const temp = target + "." + crypto.randomUUID() + (win ? ".exe" : "");
  try {
    atomic(temp, data, 0o755);
    chmodSync(temp, 0o755);
    const test = probe(temp, name);
    if (!test) throw Error("New " + name + " failed its version check");
    renameSync(temp, target);
    return { ...test, path: target };
  } finally {
    rmSync(temp, { force: true });
  }
}
async function selfUpdate() {
  const r = await latest("fire17/tyt");
  if (!newer(r.tag_name, version)) return;
  const native = Bun.main.includes("$bunfs");
  const out = native ? process.execPath : bundle;
  const bytes = await asset(
    r,
    native
      ? "tyt-" + process.platform + "-" + process.arch + (win ? ".exe" : "")
      : "tyt.mjs",
  );
  const temp = join(
    dirname(out),
    crypto.randomUUID() + (native ? (win ? ".exe" : "") : ".mjs"),
  );
  try {
    atomic(temp, bytes, 0o755);
    const test = Bun.spawnSync(
      [...(native ? [] : [process.execPath]), temp, "--version"],
      { timeout: 10000 },
    );
    if (!test.success || "v" + test.stdout.toString().trim() !== r.tag_name)
      throw Error("Release version mismatch");
    if (win && native) {
      const previous = out + ".previous";
      rmSync(previous, { force: true });
      renameSync(out, previous);
      try {
        renameSync(temp, out);
      } catch (e) {
        renameSync(previous, out);
        throw e;
      }
    } else renameSync(temp, out);
    return r.tag_name;
  } finally {
    rmSync(temp, { force: true });
  }
}
export type Tools = {
  yt: Found;
  node: Found;
  ffmpeg?: Found;
  ffprobe?: Found;
  warnings: string[];
  next?: string;
};
let cache: Tools | undefined;
export async function prepare(
  force = false,
  media = false,
  localFirst = false,
): Promise<Tools> {
  if (
    !force &&
    cache &&
    existsSync(cache.yt.path) &&
    existsSync(cache.node.path) &&
    (!media || (cache.ffmpeg && cache.ffprobe))
  )
    return cache;
  let checked = 0;
  try {
    checked = JSON.parse(readFileSync(state, "utf8")).checked || 0;
  } catch {}
  const online = !offline(),
    due =
      online && (force || Date.now() - checked > day || checked > Date.now());
  if (localFirst && !force && !media) {
    const yt = find("yt-dlp"),
      node = find("node");
    if (yt && node) {
      // The daily check can run during playback. A missing helper still
      // takes the normal installation route before any work starts.
      if (due) void prepare().catch(() => {});
      return { yt, node, warnings: [] };
    }
  }
  const warnings: string[] = [];
  let ff: Promise<Release> | undefined;
  async function get(name: Tool, need = true) {
    const current =
      process.env.TYT_BUILD_PACK === "1"
        ? probe(binary(name), name)
        : find(name, force);
    if (!online || (!need && !current) || (current && !due)) return current;
    const managed = current?.path === binary(name);
    try {
      if (name === "yt-dlp") {
        const r = await latest("yt-dlp/yt-dlp");
        if (current && !newer(r.tag_name, current.version)) return current;
        return await replace(
          name,
          await asset(
            r,
            ytdlpAsset(
              process.platform,
              process.arch,
              existsSync("/etc/alpine-release"),
            ),
          ),
        );
      }
      if (current && !managed) return current;
      if (name === "node") {
        const node = await nodeAsset();
        if (current && !newer(node.version, current.version)) return current;
        return await replace(name, await node.load());
      }
      const r = await (ff ??= latest("eugeneware/ffmpeg-static"));
      if (
        current &&
        (r.fallback || !newer(r.tag_name.replace(/^b/, ""), current.version))
      )
        return current;
      const file =
        name + "-" + process.platform + "-" + (win ? "x64" : process.arch);
      if (
        current &&
        r.assets.find((a) => a.name === file)?.digest ===
          "sha256:" +
            new Bun.CryptoHasher("sha256")
              .update(readFileSync(current.path))
              .digest("hex")
      )
        return current;
      return await replace(name, await asset(r, file));
    } catch (e) {
      warnings.push(name + " — " + (e as Error).message);
      return current;
    }
  }
  const managed = join(home, ".local", "bin", win ? "tyt.exe" : "tyt");
  const installed =
    resolve(process.argv[1] || ".") === bundle ||
    (Bun.main.includes("$bunfs") &&
      process.execPath === managed &&
      existsSync(managed + ".managed") &&
      process.env.TYT_PACKED !== "1");
  const [yt, node, ffmpeg, ffprobe, next] = await Promise.all([
    get("yt-dlp"),
    get("node"),
    get("ffmpeg", media),
    get("ffprobe", media),
    due && installed
      ? selfUpdate().catch((e) => {
          warnings.push("tyt — " + e.message);
          return undefined;
        })
      : undefined,
  ]);
  if (!yt || !node || (media && (!ffmpeg || !ffprobe)))
    throw Error(
      "Missing " +
        [
          !yt && "yt-dlp",
          !node && "Node 22+",
          media && !ffmpeg && "FFmpeg",
          media && !ffprobe && "ffprobe",
        ]
          .filter(Boolean)
          .join(", ") +
        ". Install on PATH or run tyt doctor --fix. " +
        warnings.join(" "),
    );
  if (due && !warnings.length)
    atomic(state, JSON.stringify({ checked: Date.now() }));
  return (cache = { yt, node, ffmpeg, ffprobe, warnings, next });
}
