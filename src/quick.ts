import { chromeVideo, chromeAvailable } from "./chrome";
import { publicVideo, publicQuality } from "./public";
import { config, offline } from "./config";
import { clockReader, logArgs, type Mark } from "./playtime";
import {
  playbackVideo,
  playbackHit,
  withBackup,
  inspect,
  retainedVideo,
  SessionError,
  type Options,
  type PlaybackTarget,
} from "./media";
import { selectTrack, miniArgs } from "./session";
import { trackReader } from "./prefix";
import { cacheKey, cached, cachedJson, rememberJson } from "./cache";

function openTracks(
  raw: unknown,
  options: Options,
  mode: "warm" | "bun" | "yt-dlp",
) {
  options.signal?.throwIfAborted();
  const urls = new Map<string, string>();
  const tracks = selectTrack(raw, urls, options.quality || "best");
  const reader = trackReader(urls, options.fresh, mode);
  const cancel = () => reader.close();
  options.signal?.addEventListener("abort", cancel, { once: true });
  return {
    tracks,
    urls,
    reader,
    close() {
      options.signal?.removeEventListener("abort", cancel);
      reader.close();
    },
  };
}

async function directStart(
  url: string,
  options: Options,
  mode: string,
  mark?: Mark,
) {
  const quality = options.quality || "best";
  const id = url.slice(-11);
  const key = cacheKey("bun-v1", mode, id, quality);
  const hit = !options.fresh && (await cachedJson(key));
  const connected =
    !hit && mode === "chrome"
      ? await chromeVideo(id, quality, options.signal)
      : undefined;
  const raw = connected
    ? connected.raw
    : hit && hit.id === id
      ? hit
      : await publicVideo(id, quality, options.signal);
  if (!raw) {
    if (connected) mark?.("chrome-miss");
    return;
  }
  const opened = openTracks(raw, options, "bun");
  // A URL is not proof that media is readable. Verify the selected tracks
  // concurrently and hand those same opening ranges to ffplay.
  const deadline = setTimeout(() => opened.reader.close(), 600);
  try {
    await opened.reader.load();
    options.signal?.throwIfAborted();
    if (!connected && !hit) void rememberJson(key, raw).catch(() => {});
    return { opened, via: connected ? ("chrome" as const) : ("bun" as const) };
  } catch (error) {
    opened.close();
    throw error;
  } finally {
    clearTimeout(deadline);
  }
}
async function resolve(input: PlaybackTarget, options: Options, mark?: Mark) {
  const mode = options.browser ?? config().browser;
  if (
    !offline() &&
    (mode === "none" ||
      mode === "auto" ||
      (mode === "chrome" && chromeAvailable())) &&
    publicQuality(options.quality)
  ) {
    const hit = input.pending
      ? input.saved
      : await playbackHit(input.url, options);
    if (hit) {
      mark?.("cached");
      return openTracks(hit, options, "yt-dlp");
    }
    const cancel = new AbortController();
    const signal = options.signal
      ? AbortSignal.any([options.signal, cancel.signal])
      : cancel.signal;
    const direct = directStart(
      input.url,
      { ...options, signal },
      mode,
      mark,
    ).catch(() => undefined);
    input = withBackup(input, options);
    // A slow page or media check must never hold up a completed extractor.
    const resolved = input.pending
      ? await Promise.race([
          direct,
          input.pending.then((output) => (output ? undefined : direct)),
        ])
      : await direct;
    if (!resolved) cancel.abort();
    options.signal?.throwIfAborted();
    if (resolved) {
      input.cancelPending?.();
      mark?.(resolved.via);
      return resolved.opened;
    }
  }
  mark?.("yt-dlp");
  return openTracks(await playbackVideo(input, options), options, "yt-dlp");
}
export async function warm(input: string, options: Options = {}) {
  if (process.env.TYT_CACHE === "0")
    throw Error("Caching is disabled. Unset TYT_CACHE to warm playback.");
  const { tracks, urls, reader, close } = openTracks(
    await inspect(input, options),
    options,
    "warm",
  );
  try {
    await reader.load();
  } finally {
    close();
  }
  const kept = await retainedVideo(input, options);
  const retained = await Promise.all(
    [...urls.values()].map((url) => cached(cacheKey("prefix-v1", url))),
  );
  if (
    !kept ||
    !retained.every((block) => block && block.length > 8) ||
    ![...urls.values()].every((url) =>
      kept.formats.some((f: any) => f.url === url),
    )
  )
    throw Error(
      "Could not retain this selection. Check the tyt runtime directory or try --fresh.",
    );
  return {
    id: tracks.entry.id,
    title: tracks.entry.title,
    quality: options.quality || "best",
    formatId: tracks.formatId,
    ready: true,
  };
}

// Keep yt-dlp's streaming pipeline as a fallback for non-direct sources and
// ffplay builds without the lavfi input device.
export async function quickPlay(
  player: string,
  input: PlaybackTarget,
  options: Options,
  fullscreen: boolean,
  mark?: Mark,
) {
  let data: Awaited<ReturnType<typeof resolve>>;
  try {
    data = await resolve(input, options, mark);
  } catch (e) {
    if (options.signal?.aborted || e instanceof SessionError) throw e;
    return false;
  }
  const { reader, tracks, urls, close } = data;
  let base = "";
  let server: ReturnType<typeof Bun.serve> | undefined;
  try {
    // Start both connections while ffplay loads its codecs. The server reads
    // the same promises, so each track is requested just once.
    mark?.("resolved");
    let unavailable = false;
    void reader.load().then(
      () => {
        if (!options.signal?.aborted) mark?.("buffered");
      },
      () => {
        unavailable = true;
      },
    );
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req, s) {
        const path = new URL(req.url).pathname;
        const target = path.startsWith("/stream/") && urls.get(path.slice(8));
        if (
          !target ||
          "http://" + req.headers.get("host") !== base ||
          req.headers.has("origin") ||
          req.headers.has("sec-fetch-site") ||
          !["GET", "HEAD"].includes(req.method)
        )
          return new Response(null, { status: 403 });
        s.timeout(req, 0);
        try {
          return await reader.read(req, target);
        } catch {
          return new Response(null, { status: 502 });
        }
      },
    });
    base = "http://127.0.0.1:" + server.port;
    const audioOnly = !tracks.video;
    const args =
      audioOnly || tracks.audio === tracks.video
        ? ["-i", base + tracks.audio]
        : [
            "-f",
            "lavfi",
            "-i",
            miniArgs(base, tracks, {
              volume: 100,
              position: 0,
              muted: false,
              audioOnly,
            }).at(-1)!,
          ];
    options.signal?.throwIfAborted();
    const child = Bun.spawn(
      [
        player,
        ...(audioOnly
          ? ["-nodisp"]
          : [
              "-window_title",
              "tyt · " + (options.quality || "best"),
              ...(fullscreen ? ["-fs"] : []),
            ]),
        "-autoexit",
        ...logArgs(!!mark),
        "-analyzeduration",
        "100000",
        "-probesize",
        "65536",
        ...args,
      ],
      {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
        signal: options.signal,
      },
    );
    const t = Date.now();
    let failed = false;
    const clock = mark && clockReader(mark);
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr) {
      const line = decoder.decode(chunk, { stream: true });
      clock?.(line);
      if (
        /invalid data|not found|no such filter|unknown input|failed to open|error opening|error processing|unrecognized option|could not open/i.test(
          line,
        )
      )
        failed = true;
    }
    const code = await child.exited;
    if (options.signal?.aborted) return true;
    // A normal Q/close exits zero. Never restart after a user has been watching.
    if (unavailable || (Date.now() - t < 3000 && (failed || code !== 0)))
      return false;
    if (code !== 0)
      throw Error("ffplay stopped. Try --fresh to renew the stream.");
    return true;
  } finally {
    close();
    server?.stop(true);
  }
}
