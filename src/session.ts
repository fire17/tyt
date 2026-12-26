import page from "./mini.html" with { type: "text" };
import { inspect, format, type Options } from "./media";
import { playerPath } from "./ffplay";
import { trackReader } from "./prefix";
import { streams } from "./stream";
import {
  isActive,
  transition,
  type Command,
  type PlaybackState,
  type SessionInfo,
} from "./controller";

export type SessionOptions = Pick<
  Options,
  "browser" | "quality" | "signal" | "fresh"
> & {
  paused?: boolean;
  preload?: boolean;
  start?: number;
  volume?: number;
};
export function selectTrack(
  raw: any,
  urls: Map<string, string>,
  quality: string,
) {
  format(quality);
  if (quality === "mp3")
    throw Error("MP3 conversion is for downloads. Use -a for playback.");
  const entry = streams(raw, urls);
  if (
    !Number.isFinite(entry.duration) ||
    entry.duration <= 0 ||
    raw.is_live ||
    raw.is_upcoming
  )
    throw Error("Seeking requires an on-demand video with a known duration.");
  const variants: {
    id: string;
    video: string;
    audio: string | null;
    ext: string;
    codec: string;
    height: number;
  }[] = entry.variants;
  const { sound } = entry;
  const exactAudio = raw.formats.find(
    (f: any) =>
      "format:" + f.format_id === quality &&
      f.vcodec === "none" &&
      f.acodec !== "none" &&
      !f.has_drm &&
      f.protocol === "https" &&
      f.url,
  );
  let selected;
  if (exactAudio) {
    const id = crypto.randomUUID();
    urls.set(id, exactAudio.url);
    selected = { audio: "/stream/" + id, video: null, id: quality };
  } else if (["uhq", "audio"].includes(quality)) selected = sound;
  else if (quality === "mp4")
    selected =
      variants.find((f) => f.ext === "mp4" && f.codec.startsWith("avc")) ||
      variants.find((f) => f.ext === "mp4");
  else if (quality.startsWith("format:"))
    selected = variants.find((f) => f.id === quality);
  else
    selected = variants.find(
      (f) => quality === "best" || f.height <= parseInt(quality),
    );
  if (!selected)
    throw Error(
      "No seekable source at this quality. Check tyt formats or try another quality.",
    );
  // Only expose opaque, session-specific paths for the selected tracks.
  const { video, audio } = selected;
  for (const id of urls.keys())
    if (![video, audio].includes("/stream/" + id)) urls.delete(id);
  return { entry, video, audio: audio || video, formatId: selected.id };
}

// FFplay's lavfi input can read independent tracks. Only generated loopback
// addresses enter the filter graph. Seek to a keyframe, trim both tracks at
// the precise timestamp, then reset their time bases for FFplay's clock.
export function miniArgs(
  base: string,
  tracks: { video: string | null; audio: string | null },
  s: Pick<PlaybackState, "volume" | "muted" | "position" | "audioOnly">,
) {
  const parts: string[] = [];
  const offset = s.position.toFixed(3);
  function input(path: string, audio: boolean) {
    if (
      !/^http:\/\/127\.0\.0\.1:\d+$/.test(base) ||
      !/^\/stream\/[\da-f-]+$/.test(path)
    )
      throw Error("Invalid track path.");
    const prefix = audio ? "a" : "";
    const source = (base + path).replaceAll(":", "\\:");
    parts.push(
      `${prefix}movie='${source}':seek_point=${offset},${prefix}trim=start=${offset},${prefix}setpts=PTS-STARTPTS[out${parts.length}]`,
    );
  }
  if (tracks.video) input(tracks.video, false);
  if (tracks.audio) input(tracks.audio, true);
  return [
    "-hide_banner",
    "-loglevel",
    "info",
    "-stats",
    "-autoexit",
    "-volume",
    String(s.muted ? 0 : s.volume),
    ...(s.audioOnly
      ? ["-nodisp"]
      : [
          "-window_title",
          "tyt · Mini",
          "-x",
          "480",
          "-y",
          "270",
          "-alwaysontop",
        ]),
    "-f",
    "lavfi",
    "-i",
    parts.join(";"),
  ];
}

export async function startSession(
  input: string,
  options: SessionOptions = {},
) {
  const player = playerPath();
  if (!player)
    throw Error(
      "Mini needs ffplay. Install FFmpeg with ffplay or set TYT_FFPLAY.",
    );
  const quality = options.quality || "best";
  const volume = options.volume ?? 70,
    start = options.start ?? 0;
  if (
    !Number.isInteger(volume) ||
    volume < 0 ||
    volume > 100 ||
    !Number.isFinite(start) ||
    start < 0
  )
    throw Error("Choose volume 0–100 and a nonnegative start in seconds.");
  const urls = new Map<string, string>();
  const tracks = selectTrack(await inspect(input, options), urls, quality);
  const reader = trackReader(urls, options.fresh);
  options.signal?.throwIfAborted();
  const { id, title, channel, thumbnail, duration } = tracks.entry;
  if (start >= duration) throw Error("Start time must be before the end.");
  if (options.preload) {
    const cancel = () => reader.close();
    options.signal?.addEventListener("abort", cancel, { once: true });
    try {
      await reader.load();
      options.signal?.throwIfAborted();
    } catch (error) {
      reader.close();
      throw error;
    } finally {
      options.signal?.removeEventListener("abort", cancel);
    }
  }
  let state: PlaybackState = {
    id,
    title,
    channel,
    thumbnail,
    quality,
    formatId: tracks.formatId,
    audioOnly: !tracks.video,
    duration,
    volume,
    position: start,
    muted: false,
    status: "paused",
    error: null,
  };
  const token = crypto.randomUUID();
  let baseUrl = "";
  const listeners = new Set<(s: PlaybackState) => void>();
  const notify = () => {
    for (const fn of listeners) {
      // A disconnected controller cannot interrupt playback for other clients.
      try {
        fn({ ...state });
      } catch {
        listeners.delete(fn);
      }
    }
  };
  type Child = Bun.Subprocess<"ignore", "ignore", "pipe">;
  let current: Child | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  let finish!: () => void;
  const closed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const snapshot = () => ({ ...state });
  function release() {
    clearTimeout(timer);
    const old = current;
    current = undefined;
    if (old?.exitCode === null) {
      old.kill();
      const force = setTimeout(() => {
        if (old.exitCode === null) old.kill("SIGKILL");
      }, 800);
      old.exited.finally(() => clearTimeout(force));
    }
  }
  async function monitor(proc: Child, offset: number) {
    const decode = new TextDecoder();
    let pending = "",
      progress = false,
      lastUpdate = 0;
    try {
      for await (const chunk of proc.stderr) {
        if (proc !== current) return;
        pending += decode.decode(chunk, { stream: true });
        const lines = pending.split(/[\r\n]/);
        pending = lines.pop()!.slice(-2048);
        for (const line of lines) {
          if (proc !== current) return;
          const match = /^\s*(-?\d+\.\d+)\s+(?:A-V|M-A|M-V):/.exec(line);
          if (!match) continue;
          const position = Math.min(
            state.duration,
            offset + Math.max(0, Number(match[1])),
          );
          if (position < state.position) continue;
          progress = true;
          state.position = position;
          state.status = "playing";
          if (Date.now() - lastUpdate >= 240) {
            lastUpdate = Date.now();
            notify();
          }
        }
      }
    } catch {}
    const code = await proc.exited;
    if (proc !== current) return;
    current = undefined;
    if (!progress || code !== 0) {
      state.status = "error";
      state.error =
        "Could not decode this track. Try another format or refresh the session.";
    } else if (state.position >= state.duration - 1) {
      state.status = "ended";
      state.position = state.duration;
    } else state.status = "paused";
    notify();
  }
  function launch() {
    try {
      void reader.load().catch(() => {});
      current = Bun.spawn([player!, ...miniArgs(baseUrl, tracks, state)], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
      });
      void monitor(current, state.position);
    } catch {
      state.status = "error";
      state.error = "Could not launch ffplay.";
      notify();
    }
  }
  const close = () => {
    if (state.status === "closed") return;
    release();
    state = transition(state, { action: "close" });
    notify();
    listeners.clear();
    reader.close();
    urls.clear();
    options.signal?.removeEventListener("abort", close);
    // Allow the close response and final event to reach local clients first.
    setTimeout(() => {
      server.stop(true);
      finish();
    }, 50);
  };
  function command(cmd: Command) {
    const next = transition(state, cmd);
    if (next.status === "closed") close();
    else if (next !== state) {
      release();
      state = next;
      if (isActive(state))
        timer = setTimeout(
          launch,
          ["volume", "skip"].includes(cmd.action) ? 35 : 0,
        );
      notify();
    }
    return snapshot();
  }
  function subscribe(fn: (s: PlaybackState) => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }
  function events(req: Request) {
    let dispose = () => {};
    const body = new ReadableStream({
      start(controller) {
        const encode = new TextEncoder();
        const update = (s: PlaybackState) => {
          controller.enqueue(
            encode.encode("data: " + JSON.stringify(s) + "\n\n"),
          );
          if (s.status === "closed") {
            dispose();
            controller.close();
          }
        };
        const remove = subscribe(update);
        const heartbeat = setInterval(() => {
          try {
            controller.enqueue(encode.encode(": heartbeat\n\n"));
          } catch {
            dispose();
          }
        }, 15000);
        dispose = () => {
          clearInterval(heartbeat);
          remove();
          req.signal.removeEventListener("abort", dispose);
        };
        req.signal.addEventListener("abort", dispose, { once: true });
        update(snapshot());
      },
      cancel() {
        dispose();
      },
    });
    return new Response(body, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
      },
    });
  }
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: 1024,
    async fetch(req, server) {
      const path = new URL(req.url).pathname;
      const origin = req.headers.get("origin");
      const forbidden = () => new Response("Forbidden", { status: 403 });
      if (
        "http://" + req.headers.get("host") !== baseUrl ||
        (origin !== null && origin !== baseUrl) ||
        req.headers.get("sec-fetch-site") === "cross-site"
      )
        return forbidden();
      server.timeout(req, 0);
      if (req.method === "GET" && path === "/")
        return new Response(page, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
            "content-security-policy":
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' https://*.ytimg.com data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          },
        });
      if (path.startsWith("/stream/") && ["GET", "HEAD"].includes(req.method)) {
        const target = urls.get(path.slice(8));
        if (!target) return forbidden();
        try {
          return await reader.read(req, target);
        } catch {
          return new Response(null, { status: 502 });
        }
      }
      if (req.headers.get("authorization") !== "Bearer " + token)
        return forbidden();
      const json = (data: unknown, status = 200) =>
        Response.json(data, {
          status,
          headers: { "cache-control": "no-store" },
        });
      if (req.method === "GET" && path === "/v1/state") return json(snapshot());
      if (req.method === "GET" && path === "/v1/events") return events(req);
      if (req.method === "POST" && path === "/v1/control") {
        if (
          req.headers.get("content-type")?.split(";")[0] !== "application/json"
        )
          return json({ error: "Expected JSON." }, 415);
        try {
          return json(command((await req.json()) as Command));
        } catch (e) {
          return json(
            {
              error:
                e instanceof SyntaxError
                  ? "Invalid JSON."
                  : (e as Error).message,
            },
            400,
          );
        }
      }
      return json({ error: "Unknown route." }, 404);
    },
  });
  baseUrl = "http://127.0.0.1:" + server.port;
  options.signal?.addEventListener("abort", close, { once: true });
  if (!options.paused) command({ action: "play" });
  const info: SessionInfo = {
    url: baseUrl + "/#" + token,
    baseUrl,
    token,
    state: snapshot(),
  };
  return { info, snapshot, command, subscribe, close, closed };
}
