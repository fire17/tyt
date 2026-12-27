import { publicFirst, publicList } from "./first";
import { cacheKey, cachedJson, rememberJson } from "./cache";
import { mkdirSync, existsSync } from "node:fs";
import { join, dirname, delimiter } from "node:path";
import {
  browser,
  fallbackProfile,
  binary,
  browsers,
  config,
  directory,
  offline,
  root,
  atomic,
  read,
} from "./config";
import { prepare, type Tools } from "./tools";

export type Options = {
  browser?: string;
  fresh?: boolean;
  dir?: string;
  quality?: string;
  subs?: string;
  thumbnail?: boolean;
  progress?: (line: string) => void;
  signal?: AbortSignal;
};
export function video(input: string) {
  let id = "";
  if (/^[\w-]{11}$/.test(input)) id = input;
  else {
    let u: URL;
    try {
      u = new URL(
        /^(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be)\//i.test(input)
          ? "https://" + input
          : input,
      );
    } catch {
      throw Error("Provide a YouTube video URL or ID.");
    }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port)
      throw Error("Invalid YouTube URL.");
    const host = u.hostname.replace(/^(www|m|music)\./, "");
    if (host === "youtu.be") id = u.pathname.split("/")[1];
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      id =
        u.pathname === "/watch"
          ? u.searchParams.get("v") || ""
          : u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]+)/)?.[1] || "";
    }
  }
  if (!/^[\w-]{11}$/.test(id))
    throw Error(
      "Expected a single YouTube video. Playlists and other sites are excluded.",
    );
  return "https://www.youtube.com/watch?v=" + id;
}
export function isLink(value: string) {
  return /^(?:https?:\/\/|(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be)\/|[\w-]{11}$)/i.test(
    value,
  );
}
export function choose(items: number, spec: string) {
  const indices = [...new Set(spec.split(",").map((x) => Number(x.trim())))];
  if (
    !indices.length ||
    !indices.every((i) => Number.isInteger(i) && i >= 1 && i <= items)
  )
    throw Error("Pick numbers from 1 to " + items + ", separated by commas.");
  return indices.map((i) => i - 1);
}
export function format(q = "best") {
  if (q === "audio" || q === "uhq")
    return ["-f", "bestaudio", "--fixup", "never"];
  if (q === "mp3")
    return [
      "-f",
      "bestaudio",
      "-x",
      "--audio-format",
      "mp3",
      "--audio-quality",
      "0",
    ];
  if (/^format:[0-9]+(?:-[a-zA-Z0-9]+)*$/.test(q)) {
    const id = q.slice(7);
    return ["-f", id + "[acodec=none]+ba/" + id];
  }
  if (q === "best") return ["-f", "bv*+ba/b"];
  if (q === "mp4")
    return [
      "-f",
      "bv[ext=mp4][vcodec^=avc]+ba[ext=m4a]/b[ext=mp4]/bv[ext=mp4]+ba[ext=m4a]",
      "--merge-output-format",
      "mp4",
    ];
  if (!/^\d{2,4}p?$/.test(q) || parseInt(q) < 72 || parseInt(q) > 8640)
    throw Error("Choose best, mp4, uhq, mp3, format:ID or a height like 720p.");
  const cap = "[height<=" + parseInt(q) + "]";
  return ["-f", "bv*" + cap + "+ba/b" + cap];
}
export function clean(s: unknown) {
  return String(s ?? "")
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "")
    .trim();
}
export function describe(e: any) {
  const id = String(e.id),
    url = video(id);
  const heights = [
    ...new Set<number>(
      (e.formats || [])
        .filter(
          (f: any) => f.height && f.vcodec && f.vcodec !== "none" && !f.has_drm,
        )
        .map((f: any) => f.height),
    ),
  ].sort((a, b) => b - a);
  const thumb = e.thumbnail || e.thumbnails?.at(-1)?.url;
  return {
    id,
    url,
    title: clean(e.title) || id,
    channel: clean(e.channel || e.uploader),
    channelUrl: e.channel_url || e.uploader_url || null,
    description: clean(e.description),
    thumbnail: /^https:\/\/(?:i\d?|i[a-z]+)\.ytimg\.com\//.test(thumb)
      ? thumb
      : "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
    duration: e.duration ?? null,
    views: e.view_count ?? null,
    likes: e.like_count ?? null,
    uploaded: e.upload_date ?? null,
    live: e.live_status ?? null,
    chapters: (e.chapters || []).map((c: any) => ({
      title: clean(c.title),
      start: c.start_time,
    })),
    subtitles: Object.keys(e.subtitles || {}),
    autoCaptions: Object.keys(e.automatic_captions || {}),
    heights,
    formats: (e.formats || [])
      .filter(
        (f: any) => !f.has_drm && (f.acodec !== "none" || f.vcodec !== "none"),
      )
      .map((f: any) => ({
        id: f.format_id,
        ext: f.ext,
        height: f.height ?? null,
        fps: f.fps ?? null,
        video: f.vcodec,
        audio: f.acodec,
        bytes: f.filesize ?? f.filesize_approx ?? null,
        language: f.language ?? null,
        bitrate: f.abr ?? null,
        sampleRate: f.asr ?? null,
        quality: f.quality ?? null,
        track: f.format_note ?? null,
        channels: f.audio_channels ?? null,
        playable: f.protocol === "https" && !!f.url,
      })),
  };
}
export type Video = ReturnType<typeof describe>;
const remembered = join(root, "last-browser.json");
function candidates(mode: string, search: boolean) {
  const fallback = fallbackProfile(browser(mode));
  if (fallback) return ["none", fallback];
  if (mode !== "auto") return [mode];
  const found = browsers(false);
  let preferred = "";
  try {
    preferred = read(remembered, { name: "" }).name;
  } catch {}
  const first = found.includes(preferred) ? preferred : found[0];
  return [
    ...new Set([
      ...(search ? ["none"] : []),
      ...(first ? [first] : []),
      "none",
      ...found,
    ]),
  ];
}
export class SessionError extends Error {}
export const sessionTip =
  "Run tyt browsers to list profiles. Use tyt hybrid on to remember one sign-in fallback or --browser fallback:PROFILE for one request.";
function sessionError(mode: string, failure: string) {
  if (fallbackProfile(mode))
    return new SessionError(
      "YouTube required sign-in and the selected fallback session did not work. Check that profile's YouTube sign-in and local access.",
    );
  return new SessionError(
    (mode === "none"
      ? "YouTube requires sign-in for this request. Browser sessions are off. "
      : "YouTube needs a working session. ") +
      sessionTip +
      (mode === "none" ? "" : " " + failure),
  );
}
export type ChunkSink = (chunk: Uint8Array) => Promise<void>;
// Public failures may trigger an opted-in session. A generic cookie warning,
// a network error or a word containing "bot" is not a sign-in challenge.
const signIn =
  /\bsign[ -]in\b|\blogin[_ -]required\b|\bauthentication (?:is )?required\b|confirm you.re (?:not a bot|of age)/i;
const sessionFailure =
  /cookies?|keychain|decrypt|locked database|profile directory/i;
// Some FFmpeg builds read the full remote track before handing off a frame.
// Detect the HTTP options on the binary that yt-dlp will actually invoke.
function playbackArgs(tools: Tools) {
  if (!tools.ffmpeg) return [];
  let input = "ffmpeg_i:-probesize 524288 -analyzeduration 500000";
  try {
    const help = Bun.spawnSync(
      [tools.ffmpeg.path, "-hide_banner", "-h", "protocol=http"],
      { stdin: "ignore", stderr: "ignore", timeout: 1500 },
    ).stdout.toString();
    if (
      ["-request_size ", "-initial_request_size ", "-multiple_requests "].every(
        (key) => help.includes(key),
      )
    ) {
      input +=
        " -multiple_requests 1 -request_size 2097152 -initial_request_size 524288";
    }
  } catch {}
  return [
    "--downloader-args",
    input,
    "--downloader-args",
    "ffmpeg_o:-flush_packets 1 -max_interleave_delta 500000",
  ];
}
async function run(
  tools: Tools,
  source: string | Promise<string | undefined>,
  args: string[],
  opt: Options,
  mode: string,
  showProgress = false,
  sink?: ChunkSink,
) {
  const cmd = [
    tools.yt.path,
    "--ignore-config",
    "--no-playlist",
    "--no-color",
    "--no-warnings",
    "--no-cache-dir",
    "--socket-timeout",
    "18",
    "--retries",
    "2",
    "--extractor-retries",
    "1",
    "--no-js-runtimes",
    "--js-runtimes",
    "node:" + tools.node.path,
    ...(mode === "none" ? [] : ["--cookies-from-browser", mode]),
    ...(sink ? playbackArgs(tools) : []),
    ...args,
    ...(typeof source === "string"
      ? ["--", source]
      : ["--load-info-json", "-"]),
  ];
  const env = {
    ...process.env,
    PATH: [tools.ffmpeg, tools.ffprobe]
      .filter(Boolean)
      .map((x) => dirname(x!.path))
      .concat(process.env.PATH || "")
      .join(delimiter),
  };
  // yt-dlp may start FFmpeg for separate tracks. Only isolate cancellable,
  // in-memory streams. File transfers keep their ordinary interruption logic.
  const group = !!sink && !!opt.signal;
  opt.signal?.throwIfAborted();
  const proc = Bun.spawn(cmd, {
    env,
    stdin: typeof source === "string" ? "ignore" : "pipe",
    stdout: "pipe",
    stderr: "pipe",
    detached: group && process.platform !== "win32",
    signal: group ? undefined : opt.signal,
    timeout: showProgress ? 0 : 90000,
  });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    if (group && process.platform !== "win32") {
      // This child owns a fresh process group. Never target the terminal group.
      try {
        process.kill(-proc.pid, "SIGKILL");
        return;
      } catch {}
    }
    if (proc.exitCode !== null) return;
    if (group && process.platform === "win32") {
      try {
        const result = Bun.spawnSync(
          ["taskkill.exe", "/PID", String(proc.pid), "/T", "/F"],
          { stdout: "ignore", stderr: "ignore", timeout: 3000 },
        );
        if (result.success) return;
      } catch {}
    }
    proc.kill();
  };
  if (group) opt.signal!.addEventListener("abort", stop, { once: true });
  // With a pending search, yt-dlp can initialize before the ID is known.
  // Supply only our own URL record. No response JSON or search text crosses
  // this boundary. Cancel the waiting subprocess on misses or cached hits.
  if (typeof source !== "string") {
    const feed = async () => {
      const url = await source;
      const writer = proc.stdin;
      if (!url || !writer || typeof writer === "number" || opt.signal?.aborted)
        return stop();
      writer.write(
        JSON.stringify({ _type: "url", ie_key: "Youtube", url: video(url) }) +
          "\n",
      );
      await writer.end();
    };
    void feed().catch(stop);
  }
  const stdout = async () => {
    if (sink) {
      try {
        for await (const chunk of proc.stdout) await sink(chunk);
      } catch (error) {
        stop();
        throw error;
      }
      return "";
    }
    if (!showProgress) return new Response(proc.stdout).text();
    let pending = "",
      out = "";
    const decoder = new TextDecoder();
    for await (const bytes of proc.stdout) {
      pending += decoder.decode(bytes, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop()!;
      for (const line of lines)
        if (line.startsWith("TYT:")) opt.progress?.(clean(line.slice(4)));
        else out += line + "\n";
    }
    return out + pending + decoder.decode();
  };
  const [output, err, status] = await Promise.all([
    stdout(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]).finally(() => opt.signal?.removeEventListener("abort", stop));
  if (status !== 0) {
    if (opt.signal?.aborted) throw Error("Cancelled");
    const message =
      clean(err)
        .replace(/https?:\/\/\S+/g, "[link]")
        .split("\n")
        .filter((x) => x.includes("ERROR"))
        .at(-1)
        ?.slice(0, 380) ||
      "yt-dlp stopped (exit " + status + "). Run tyt doctor --fix.";
    if (
      signIn.test(message) ||
      (mode !== "none" && sessionFailure.test(message))
    )
      throw new SessionError(message);
    throw Error(message);
  }
  return output.trim();
}
async function request(
  source: string,
  args: string[],
  opt: Options,
  media = false,
  sink?: ChunkSink,
) {
  // After the first byte a retry would append a second stream to the first.
  let started = false;
  const forward = sink
    ? async (chunk: Uint8Array) => {
        started = true;
        await sink(chunk);
      }
    : undefined;
  const mode = browser(opt.browser ?? config().browser);
  const search = source.startsWith("ytsearch");
  const merge = media && !["audio", "uhq"].includes(opt.quality || "");
  let tools = await prepare(false, merge),
    refreshed = false;
  let failure = "";
  for (const name of candidates(mode, search)) {
    if (opt.signal?.aborted) throw Error("Cancelled");
    try {
      const execute = () => run(tools, source, args, opt, name, media, forward);
      let output;
      try {
        output = await execute();
      } catch (e) {
        if (
          started ||
          refreshed ||
          offline() ||
          e instanceof SessionError ||
          !/unable to extract|signature|HTTP Error 403|player response|nsig/i.test(
            (e as Error).message,
          )
        )
          throw e;
        refreshed = true;
        tools = await prepare(true, merge);
        output = await execute();
      }
      if (sink && !started) throw Error("No playable bytes received.");
      if (mode === "auto" && name !== "none")
        atomic(remembered, JSON.stringify({ name }));
      return output;
    } catch (e) {
      if (!(e instanceof SessionError)) throw e;
      if (started)
        throw Error("Interrupted media stream. Discard the partial output.");
      failure = e.message;
    }
  }
  throw sessionError(mode, failure);
}
function validateSearch(query: string, limit: number) {
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 25 ||
    !query.trim() ||
    query.length > 500 ||
    /[\x00-\x1f]/.test(query)
  )
    throw Error("Use a search phrase and a limit from 1 to 25.");
}
export type PlaybackTarget = {
  url: string;
  pending?: Promise<string | undefined>;
  cancelPending?: () => void;
  publicFailure?: () => SessionError | undefined;
  saved?: ReturnType<typeof compact>;
};
export async function firstForPlayer(
  query: string,
  opt: Options,
): Promise<PlaybackTarget> {
  validateSearch(query, 1);
  opt.signal?.throwIfAborted();
  const mode = browser(opt.browser ?? config().browser);
  if (
    !offline() &&
    (mode === "auto" || mode === "none" || fallbackProfile(mode))
  ) {
    const key = lookupKey("search", query.trim(), opt);
    if (!opt.fresh) {
      const recent = await cachedJson(key);
      const id = recent?.items?.[0]?.id ?? recent?.first;
      if (typeof id === "string" && /^[\w-]{11}$/.test(id))
        return { url: video(id) };
    }
    const profile = installedBackup(mode, opt);
    const result = publicFirst(query.trim(), opt.signal).then(async (id) => {
      if (!id) return;
      const url = video(id);
      const saved = profile ? await playbackHit(url, opt) : undefined;
      return { id, url, saved };
    });
    const backup = profile
      ? backupLookup(
          result.then(
            (row) => (row?.saved ? undefined : row?.url),
            () => undefined,
          ),
          opt,
          profile,
        )
      : {};
    const row = await result;
    opt.signal?.throwIfAborted();
    if (row) {
      void rememberJson(key, { first: row.id }, 90000).catch(() => {});
      return {
        url: row.url,
        saved: row.saved,
        ...backup,
      };
    }
  }
  const result = (await searchUsing(query, 1, opt, false))[0];
  if (!result) throw Error("No matching videos.");
  return { url: result.url };
}
export async function search(query: string, limit = 6, opt: Options = {}) {
  return searchUsing(query, limit, opt, true);
}
async function searchUsing(
  query: string,
  limit: number,
  opt: Options,
  tryPage: boolean,
) {
  validateSearch(query, limit);
  opt.signal?.throwIfAborted();
  const key = lookupKey("search", query.trim(), opt);
  const hit = !opt.fresh && (await cachedJson(key));
  if (hit && hit.limit >= limit && Array.isArray(hit.items))
    return hit.items.slice(0, limit) as Video[];
  const mode = opt.browser ?? config().browser;
  const direct =
    tryPage &&
    !offline() &&
    (mode === "none" || mode === "auto" || fallbackProfile(mode))
      ? await publicList(query.trim(), limit, opt.signal)
      : undefined;
  opt.signal?.throwIfAborted();
  const entries =
    direct ??
    JSON.parse(
      await request(
        "ytsearch" + limit + ":" + query.trim(),
        ["--flat-playlist", "-J"],
        opt,
      ),
    ).entries ??
    [];
  const items = entries
    .filter((e: any) => /^[\w-]{11}$/.test(e?.id))
    .map(describe) as Video[];
  if (items.length) await rememberJson(key, { limit, items }, 90000);
  return items;
}
function lookupKey(kind: string, value: string, opt: Options) {
  const mode = browser(opt.browser ?? config().browser);
  return cacheKey(
    "v1",
    kind,
    value,
    mode,
    ...candidates(mode, kind === "search"),
  );
}
// Retain only fields needed for inspection and local rendering. In particular,
// discard cookies, request headers, caption payloads and unrelated URLs.
export function compact(raw: any): Record<string, any> {
  const pick = (o: any, fields: string) =>
    Object.fromEntries(fields.split(" ").map((k) => [k, o[k]]));
  const languages = (o: any) =>
    Object.fromEntries(Object.keys(o || {}).map((k) => [k, []]));
  return {
    ...pick(
      raw,
      "id title channel uploader channel_url uploader_url duration description view_count like_count upload_date live_status is_live is_upcoming",
    ),
    thumbnail: raw.thumbnail || raw.thumbnails?.at(-1)?.url,
    chapters: (raw.chapters || []).map((c: any) => pick(c, "title start_time")),
    subtitles: languages(raw.subtitles),
    automatic_captions: languages(raw.automatic_captions),
    formats: (raw.formats || []).map((f: any) => ({
      ...pick(
        f,
        "format_id ext height fps vcodec acodec filesize filesize_approx language abr asr quality format_note audio_channels protocol has_drm",
      ),
      ...(f.protocol === "https" && !f.has_drm && f.url ? { url: f.url } : {}),
    })),
  };
}
export async function retainedVideo(
  input: string,
  opt: Options = {},
  playback = false,
) {
  const url = video(input);
  const hit = await cachedJson(lookupKey("video", url, opt));
  return hit &&
    (!hit.playbackOnly || playback) &&
    hit.id === url.slice(-11) &&
    Array.isArray(hit.formats)
    ? hit
    : undefined;
}
function directProfile(mode: string, opt: Options) {
  const name = candidates(mode, false)[0];
  return opt.quality?.startsWith("format:") || opt.quality === "mp4"
    ? undefined
    : name;
}
function installedBackup(mode: string, opt: Options) {
  const profile = directProfile(mode, opt);
  if (
    !profile ||
    !["yt-dlp", "node"].every(
      (name) => existsSync(binary(name)) || Bun.which(name),
    )
  )
    return;
  return profile;
}
// Anonymous playback uses stock yt-dlp. With an opted-in profile, skip the watch HTML for playback
// only. Titles, captions and exact source inspection still use the full path.
async function extractForPlay(
  source: string | Promise<string | undefined>,
  opt: Options,
  profile: string,
) {
  try {
    const tools = await prepare(false, false, true);
    return await run(
      tools,
      source,
      [
        ...(profile === "none"
          ? []
          : [
              "--extractor-args",
              "youtube:player_client=tv_downgraded;player_skip=webpage,initial_data;skip=translated_subs",
            ]),
        "--print",
        "%(.{id,title,channel,duration,thumbnail,live_status,is_live,is_upcoming,formats})j",
      ],
      opt,
      profile,
    );
  } catch (error) {
    if (profile === "none" && error instanceof SessionError)
      throw sessionError("none", error.message);
    // Unsupported extractor options or incomplete results use normal discovery.
    return undefined;
  }
}
// Overlap installed extraction tools with the direct request. Cancellation
// belongs to this lookup alone and must not close a winning Bun stream.
function backupLookup(
  source: string | Promise<string | undefined>,
  opt: Options,
  profile: string,
) {
  const cancel = new AbortController();
  const signal = opt.signal
    ? AbortSignal.any([opt.signal, cancel.signal])
    : cancel.signal;
  // A public sign-in error is final only if Bun also has no ready media.
  // Keep the speculative promise handled even when search is cancelled.
  let failure: SessionError | undefined;
  return {
    pending: extractForPlay(source, { ...opt, signal }, profile).catch(
      (error) => {
        if (error instanceof SessionError) failure = error;
        return undefined;
      },
    ),
    publicFailure: () => failure,
    cancelPending: () => cancel.abort(),
  };
}
export function withBackup(
  input: PlaybackTarget,
  opt: Options,
): PlaybackTarget {
  if (input.pending) return input;
  const profile = installedBackup(opt.browser ?? config().browser, opt);
  if (!profile) return input;
  return { ...input, ...backupLookup(input.url, opt, profile) };
}
export async function playbackHit(url: string, opt: Options) {
  if (opt.fresh) return;
  const hit = await retainedVideo(url, opt, true);
  if (
    hit &&
    (!hit.playbackOnly || usableForPlayback(hit, url.slice(-11), opt.quality))
  )
    return hit;
}
export async function playbackVideo(
  input: string | PlaybackTarget,
  opt: Options = {},
) {
  const url = video(typeof input === "string" ? input : input.url);
  opt.signal?.throwIfAborted();
  const mode = browser(opt.browser ?? config().browser);
  const profile = directProfile(mode, opt);
  if (!profile) return inspect(url, opt);
  const pending = typeof input === "string" ? undefined : input.pending;
  const hit =
    typeof input !== "string" && pending
      ? input.saved
      : await playbackHit(url, opt);
  if (hit) return hit;
  let output: string | undefined;
  try {
    output = await (pending ?? extractForPlay(url, opt, profile));
    opt.signal?.throwIfAborted();
    const failure =
      typeof input === "string" ? undefined : input.publicFailure?.();
    if (failure) throw failure;
  } catch (error) {
    // Only the winner of the public resolution race may request the session.
    // Never start it in a speculative backup or reuse the public promise.
    opt.signal?.throwIfAborted();
    const fallback = fallbackProfile(mode);
    if (!fallback || !(error instanceof SessionError)) throw error;
    // Use regular discovery once. The optional fast extractor may need
    // another discovery pass, which would reread a locked or expired session.
    try {
      // Keep the response under the hybrid preference that requested it.
      // A replay can reuse it without repeating the public rejection.
      return await discover(url, { ...opt, browser: mode }, fallback);
    } catch (retry) {
      if (retry instanceof SessionError) throw sessionError(mode, "");
      throw retry;
    }
  }
  if (!output) return inspect(url, opt);
  try {
    const raw = compact(JSON.parse(output.split("\n", 1)[0]));
    if (usableForPlayback(raw, url.slice(-11), opt.quality)) {
      if (mode === "auto" && profile !== "none")
        atomic(remembered, JSON.stringify({ name: profile }));
      void rememberJson(lookupKey("video", url, opt), {
        ...raw,
        playbackOnly: true,
      }).catch(() => {});
      return raw;
    }
  } catch {
    opt.signal?.throwIfAborted();
  }
  return inspect(url, opt);
}
export function usableForPlayback(raw: any, id: string, quality = "best") {
  if (
    raw.id !== id ||
    !(raw.duration > 0) ||
    raw.is_live ||
    raw.is_upcoming ||
    !Array.isArray(raw.formats)
  )
    return false;
  const direct = raw.formats.filter(
    (f: any) => f.url && !f.has_drm && f.protocol === "https",
  );
  if (
    !direct.some(
      (f: any) => f.vcodec === "none" && f.acodec && f.acodec !== "none",
    )
  )
    return false;
  if (quality === "uhq" || quality === "audio") return true;
  // Fall back to normal discovery for a partial or muxed-only response.
  return direct.some(
    (f: any) =>
      f.vcodec &&
      f.vcodec !== "none" &&
      f.acodec === "none" &&
      f.height > 0 &&
      (quality === "best" || f.height === parseInt(quality)),
  );
}
export async function inspect(input: string, opt: Options = {}) {
  const url = video(input);
  opt.signal?.throwIfAborted();
  const hit = !opt.fresh && (await retainedVideo(url, opt));
  if (hit) return hit;
  return discover(url, opt);
}
async function discover(url: string, opt: Options, approvedFallback?: string) {
  // yt-dlp can return megabytes of generated caption links. Only request
  // language keys. Actual caption downloads still use the full extractor.
  const fields =
    "id,title,channel,channel_url,uploader,uploader_url,thumbnail,duration,description,view_count,like_count,upload_date,live_status,is_live,is_upcoming,chapters,formats";
  const text = await request(
    url,
    [
      "--print",
      "%(.{" + fields + "})j",
      "--print",
      "subs=%(subtitles)l",
      "--print",
      "auto=%(automatic_captions)l",
    ],
    approvedFallback ? { ...opt, browser: approvedFallback } : opt,
  );
  const [line, subs, auto] = text.split(/\r?\n/);
  const record = JSON.parse(line);
  function langs(row: string) {
    const codes = row
      .slice(row.indexOf("=") + 1)
      .split(/,\s*/)
      .filter((s) => s && s !== "NA");
    return Object.fromEntries(codes.map((code) => [code, []]));
  }
  if (subs?.startsWith("subs=")) record.subtitles = langs(subs);
  if (auto?.startsWith("auto=")) record.automatic_captions = langs(auto);
  const raw = compact(record);
  if (
    raw.id === url.slice(-11) &&
    raw.formats.length &&
    !raw.is_live &&
    !raw.is_upcoming
  )
    await rememberJson(lookupKey("video", url, opt), raw);
  return raw;
}
export async function info(input: string, opt: Options = {}) {
  return describe(await inspect(input, opt));
}
export async function download(input: string, opt: Options = {}) {
  const url = video(input),
    dir = directory(opt.dir ?? config().dir);
  const args = [
    ...format(opt.quality),
    "--continue",
    "--no-overwrites",
    "--no-post-overwrites",
    "--windows-filenames",
    "--trim-filenames",
    "180",
    "--match-filter",
    "!is_live & !is_upcoming",
    "-P",
    dir,
    "-o",
    "%(title).145B [%(id)s]" +
      (opt.quality && opt.quality !== "best"
        ? " [" + opt.quality.replace(":", "-") + "]"
        : "") +
      ".%(ext)s",
    "--newline",
    "--progress",
    "--progress-delta",
    "0.5",
    "--progress-template",
    "download:TYT:%(progress._percent_str)s · %(progress._speed_str)s · ETA %(progress._eta_str)s",
    "--print",
    "after_move:%(filepath)j",
  ];
  if (opt.thumbnail) args.push("--write-thumbnail");
  if (opt.subs) {
    if (!/^[a-zA-Z0-9-]{2,20}(,[a-zA-Z0-9-]{2,20})*$/.test(opt.subs))
      throw Error("Provide caption languages like en,es.");
    args.push("--write-subs", "--write-auto-subs", "--sub-langs", opt.subs);
  }
  mkdirSync(dir, { recursive: true });
  const out = await request(url, args, opt, true);
  const lines = out.split("\n").filter((s) => s.startsWith('"'));
  if (!lines.length)
    throw Error("No completed file. Live or upcoming videos are excluded.");
  const path = JSON.parse(lines.at(-1)!);
  if (!existsSync(path)) throw Error("Could not verify the saved path.");
  return { path, url, quality: opt.quality || "best" };
}

// Stream the source directly. No playback server, GUI, or output folder is needed.
export async function extractorStream(
  input: string,
  sink: ChunkSink,
  opt: Options = {},
) {
  if (opt.quality === "mp3")
    throw Error(
      "MP3 conversion is available with tyt get. Use -q uhq for streamed audio.",
    );
  await request(
    video(input),
    [
      ...format(opt.quality),
      "--quiet",
      "--no-progress",
      "--match-filter",
      "!is_live & !is_upcoming",
      "-o",
      "-",
    ],
    opt,
    true,
    sink,
  );
}

// Explicit native mode preserves yt-dlp's CLI semantics and user configuration.
// Pass argv directly. No shell expansion or implicit browser launch.
export async function raw(args: string[]) {
  const tools = await prepare(false, true);
  const dirs = [tools.ffmpeg, tools.ffprobe, tools.node].map((x) =>
    dirname(x!.path),
  );
  const proc = Bun.spawn(
    [
      tools.yt.path,
      "--js-runtimes",
      "node:" + tools.node.path,
      "-P",
      config().dir,
      ...(args.length ? args : ["--help"]),
    ],
    {
      env: {
        ...process.env,
        PATH: [...dirs, process.env.PATH || ""].join(delimiter),
      },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    },
  );
  return proc.exited;
}
