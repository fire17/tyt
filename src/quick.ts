import { chromeVideo, chromeAvailable } from "./chrome";
import { publicVideo, publicQuality } from "./public";
import { config, fallbackProfile, offline } from "./config";
import { clockReader, logArgs, type Mark } from "./playtime";
import {
  extractorStream,
  firstForPlayer,
  video,
  type ChunkSink,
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
  if (
    !tracks.video &&
    (options.quality === "uhq" || options.quality === "audio")
  ) {
    // yt-dlp ranks all protocols together. An unavailable top track must
    // go through its native downloader, never a lower HTTPS rendition.
    const best = (raw as { formats: any[] }).formats.findLast(
      (f) =>
        !f.has_drm && f.vcodec === "none" && f.acodec && f.acodec !== "none",
    );
    if (!best?.url || best.url !== urls.get(tracks.audio!.slice(8)))
      throw Error("Top audio needs the native downloader.");
  }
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
function canResolveDirect(mode: string, options: Options) {
  return (
    !offline() &&
    (mode === "none" ||
      mode === "auto" ||
      !!fallbackProfile(mode) ||
      (mode === "chrome" && chromeAvailable())) &&
    publicQuality(options.quality)
  );
}
async function resolve(input: PlaybackTarget, options: Options, mark?: Mark) {
  const mode = options.browser ?? config().browser;
  if (canResolveDirect(mode, options)) {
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
// Original audio for app consumers. Share the player's selection and
// verified range reader, without spawning ffplay or a loopback media server.
export async function stream(
  input: string,
  sink: ChunkSink,
  options: Options & { first?: boolean } = {},
) {
  const audioOnly = options.quality === "audio" || options.quality === "uhq";
  if (options.first && !audioOnly)
    throw Error("Use a video URL for combined streaming.");
  const target = options.first
    ? await firstForPlayer(input, options)
    : { url: video(input) };
  const mode = options.browser ?? config().browser;
  if (audioOnly && canResolveDirect(mode, options)) {
    let opened: Awaited<ReturnType<typeof resolve>> | undefined;
    let started = false;
    try {
      opened = await resolve(target, options);
      const { tracks, urls, reader } = opened;
      const source = tracks.audio && urls.get(tracks.audio.slice(8));
      if (!source || tracks.video) throw Error("No direct audio track.");
      const request = new Request("http://127.0.0.1/", {
        signal: options.signal,
        headers: { range: "bytes=0-" },
      });
      const response = await reader.read(request, source);
      const bytes = Number(response.headers.get("content-length"));
      if (
        response.status !== 206 ||
        !response.body ||
        !Number.isSafeInteger(bytes) ||
        bytes < 1 ||
        response.headers.get("content-range") !==
          "bytes 0-" + (bytes - 1) + "/" + bytes
      ) {
        await response.body?.cancel();
        throw Error("No complete audio source.");
      }
      let sent = 0;
      for await (const block of response.body) {
        options.signal?.throwIfAborted();
        if (!block.byteLength) continue;
        started = true;
        await sink(block);
        sent += block.byteLength;
      }
      options.signal?.throwIfAborted();
      if (sent !== bytes) throw Error("Incomplete audio stream.");
      return;
    } catch (error) {
      // Once handed to the consumer, no bytes can be taken back. A retry
      // here would append another container and corrupt the pipe.
      if (started || options.signal?.aborted || error instanceof SessionError)
        throw error;
    } finally {
      opened?.close();
    }
  }
  return extractorStream(target.url, sink, options);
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
