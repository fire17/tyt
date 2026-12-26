import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { join } from "node:path";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { NativeFrames, chromeOrigin } from "../src/chrome";
import { publicTracks } from "../src/public";
import { atomic, mac, win } from "../src/config";
import { parse } from "../src/args";
import manifest from "../chrome/manifest.json";
import worker from "../chrome/worker.js" with { type: "text" };

const id = "LocalTest01";
const url = (itag: number) =>
  "https://media.googlevideo.com/videoplayback?itag=" + itag;
const video = {
  itag: 137,
  bitrate: 1800000,
  fps: 24,
  height: 1080,
  mimeType: 'video/mp4; codecs="avc1.640028"',
  url: url(137),
};
const audio = {
  itag: 251,
  bitrate: 144000,
  audioSampleRate: "48000",
  audioQuality: "AUDIO_QUALITY_MEDIUM",
  audioChannels: 2,
  mimeType: 'audio/webm; codecs="opus"',
  url: url(251),
};
const player = {
  playabilityStatus: { status: "OK" },
  videoDetails: { videoId: id, lengthSeconds: "2" },
  streamingData: {
    adaptiveFormats: [video, audio],
    serverAbrStreamingUrl: "omit-this",
  },
  trackingParams: "omit-this",
};

function background() {
  let connect!: () => void,
    receive!: (message: unknown) => Promise<void>,
    output: any,
    payload: any = player;
  const observed: Request[] = [];
  const event = { addListener: (fn: () => void) => (connect = fn) };
  const chrome = {
    action: { onClicked: event },
    runtime: {
      onStartup: event,
      onInstalled: event,
      connectNative: (name: string) => {
        expect(name).toBe("io.akeyo.tyt");
        return {
          onDisconnect: { addListener() {} },
          onMessage: {
            addListener(fn: typeof receive) {
              receive = fn;
            },
          },
          postMessage(message: any) {
            output = JSON.parse(JSON.stringify(message));
          },
        };
      },
    },
  };
  runInNewContext(worker, {
    chrome,
    URL,
    AbortSignal,
    TextDecoder,
    TextEncoder,
    fetch: async (url: string, init: RequestInit) => {
      observed.push(new Request(url, init));
      const html =
        "var ytInitialPlayerResponse = " +
        JSON.stringify(payload) +
        ";</script>";
      return new Response(html, { headers: { "content-type": "text/html" } });
    },
  });
  connect();
  return {
    observed,
    ask: async (request: unknown, p: any = player) => {
      payload = p;
      output = undefined;
      await receive(request);
      return output;
    },
  };
}

test("Chrome requests only playback for a valid ID and filters the response", async () => {
  expect(manifest.permissions).toEqual(["nativeMessaging"]);
  expect(manifest.host_permissions).toEqual(["https://www.youtube.com/*"]);
  expect(parse(["chrome", "status"]).cmd).toBe("chrome");
  const { observed, ask } = background();
  await ask({ request: 1, id: "../../secret" });
  await ask({ request: "invalid", id });
  expect(observed).toHaveLength(0);
  const result = await ask({ request: 2, id });
  expect(observed).toHaveLength(1);
  expect(observed[0].url).toBe("https://www.youtube.com/watch?v=" + id);
  expect(observed[0].credentials).toBe("include");
  expect(observed[0].redirect).toBe("error");
  expect(observed[0].cache).toBe("no-store");
  expect(JSON.stringify(result)).not.toContain("omit-this");
  expect(result.request).toBe(2);
  expect(
    publicTracks(result.player, id)?.formats.map((f) => f.format_id),
  ).toEqual(["251", "137"]);
});

test("Chrome skips unavailable, protected and wrong-video playback", async () => {
  const { ask } = background();
  const check = async (p: any) => (await ask({ request: 3, id }, p)).player;
  for (const invalid of [
    { ...player, playabilityStatus: { status: "LOGIN_REQUIRED" } },
    { ...player, videoDetails: { videoId: "WrongID0001" } },
    {
      ...player,
      streamingData: { formats: [{ itag: 18, height: 360, url: url(18) }] },
    },
    {
      ...player,
      streamingData: { adaptiveFormats: [video, { ...audio, url: undefined }] },
    },
    {
      ...player,
      streamingData: {
        adaptiveFormats: [video, { ...audio, signatureCipher: "omit-this" }],
      },
    },
  ])
    expect(await check(invalid)).toBeUndefined();
  const data = await check({
    ...player,
    streamingData: {
      adaptiveFormats: [
        video,
        audio,
        { ...video, itag: 401, height: 2160, url: undefined },
      ],
    },
  });
  expect(publicTracks(data, id)).toBeUndefined();
  expect(publicTracks(data, id, "1080p")?.formats.at(-1)?.format_id).toBe(
    "137",
  );
  expect(publicTracks(data, id, "uhq")?.formats.length).toBe(1);
});

function frame(value: unknown) {
  const data = Buffer.from(JSON.stringify(value));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(data.byteLength);
  return Buffer.concat([size, data]);
}
test("Native messages tolerate split frames and reject unbounded input", () => {
  const frames = new NativeFrames();
  const output: unknown[] = [];
  const data = Buffer.concat([frame({ request: 1 }), frame({ request: 2 })]);
  for (const bytes of [
    data.subarray(0, 2),
    data.subarray(2, 6),
    data.subarray(6),
  ])
    frames.push(bytes, (item) => output.push(item));
  expect(output).toEqual([{ request: 1 }, { request: 2 }]);
  expect(() => frames.push(Buffer.alloc(4, 255), () => {})).toThrow();
});

test.skipIf(win)(
  "The host accepts a video ID through a private socket and exits on disconnect",
  async () => {
    const base = mkdtempSync("/tmp/tyt-chrome-");
    const root = join(base, ".local/share/tyt");
    const socket = join(root, "chrome/play.sock");
    const host = join(
      base,
      mac
        ? "Library/Application Support/Google/Chrome"
        : ".config/google-chrome",
      "NativeMessagingHosts/io.akeyo.tyt.json",
    );
    atomic(
      host,
      JSON.stringify({
        name: "io.akeyo.tyt",
        type: "stdio",
        description: "tyt YouTube playback",
        allowed_origins: [chromeOrigin],
      }),
    );
    atomic(join(root, "chrome/extension/worker.js"), worker);
    const env = {
      HOME: base,
      TYT_HOME: root,
      XDG_CONFIG_HOME: join(base, ".config"),
      PATH: process.env.PATH,
    };
    const proc = Bun.spawn([process.execPath, "src/cli.ts", chromeOrigin], {
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const call = (path: string, headers?: Record<string, string>) =>
      fetch("http://localhost/" + path, {
        unix: socket,
        method: "POST",
        headers,
        signal: AbortSignal.timeout(2000),
      });
    try {
      for (
        let i = 0;
        i < 200 && !existsSync(socket) && proc.exitCode === null;
        i++
      )
        await Bun.sleep(10);
      expect(existsSync(socket)).toBeTrue();
      expect((await call("status")).status).toBe(200);
      expect(
        (await call("status", { origin: "https://www.youtube.com" })).status,
      ).toBe(403);
      expect((await call("video/invalid")).status).toBe(400);
      const reply = call("video/" + id);
      const mock = background();
      const reader = proc.stdout.getReader();
      const frames = new NativeFrames();
      let request: any;
      while (!request) {
        const part = await reader.read();
        if (part.done) throw Error("Native host closed");
        frames.push(part.value, (msg) => (request = msg));
      }
      expect(request).toEqual({ id, request: 1 });
      const message = await mock.ask(request);
      proc.stdin.write(frame(message));
      await proc.stdin.flush();
      const r = await reply;
      expect(r.status).toBe(200);
      expect(publicTracks(await r.json(), id)?.formats.length).toBe(2);
      await proc.stdin.end();
      expect(await proc.exited).toBe(0);
    } finally {
      if (proc.exitCode === null) proc.kill();
      await proc.exited;
      rmSync(base, { recursive: true, force: true });
    }
  },
);
