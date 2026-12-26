import { test, expect } from "bun:test";
import { publicTracks, publicVideo, publicQuality } from "../src/public";
import { selectTrack } from "../src/session";
import { trackReader } from "../src/prefix";
import { publicData } from "../src/first";

const id = "ClipTest001";
const link = (n: number) =>
  "https://test.googlevideo.com/videoplayback?itag=" + n;
const video = {
  itag: 401,
  bitrate: 13000000,
  height: 2160,
  fps: 60,
  mimeType: 'video/mp4; codecs="av01.0.12M.08"',
  url: link(401),
};
const hd = {
  ...video,
  itag: 137,
  height: 1080,
  fps: 30,
  mimeType: 'video/mp4; codecs="avc1.640028"',
  url: link(137),
};
const opus = {
  itag: 251,
  mimeType: 'audio/webm; codecs="opus"',
  audioQuality: "AUDIO_QUALITY_MEDIUM",
  audioChannels: 2,
  audioSampleRate: "48000",
  bitrate: 139000,
  url: link(251),
};
const m4a = {
  ...opus,
  itag: 140,
  mimeType: 'audio/mp4; codecs="mp4a.40.2"',
  bitrate: 128000,
  url: link(140),
};
const response = (...adaptiveFormats: unknown[]) => ({
  playabilityStatus: { status: "OK" },
  videoDetails: { videoId: id, title: "Test", lengthSeconds: "81" },
  streamingData: { adaptiveFormats },
});
const data = response(opus, video, m4a, hd);

test("public resolution retains top video, audio, frame rate and requested height", () => {
  for (const [quality, expected] of [
    ["best", "401"],
    ["1080p", "137"],
    ["uhq", "uhq"],
  ] as const) {
    const raw = publicTracks(data, id, quality)!;
    const urls = new Map<string, string>();
    const chosen = selectTrack(raw, urls, quality);
    expect(chosen.formatId).toBe(
      expected === "uhq" ? "uhq" : "format:" + expected,
    );
    expect([...urls.values()]).toContain(opus.url);
    if (expected === "uhq") expect(urls.size).toBe(1);
    else expect([...urls.values()]).toContain(link(+expected));
    if (quality === "best")
      expect(
        chosen.entry.formats.find((row: any) => row.id === expected)?.fps,
      ).toBe(60);
  }
  expect(publicTracks(data, id, "720p")).toBeUndefined();
  for (const q of ["format:401", "mp4", "mp3"])
    expect(publicQuality(q)).toBeFalse();
});

test("missing or protected top renditions do not silently fall through to lower ones", () => {
  for (const missing of [
    { url: undefined },
    { drmFamilies: ["restricted"] },
    { signatureCipher: "opaque" },
    { url: "https://test.googlevideo.com/videoplayback?itag=137" },
    { url: "http://test.googlevideo.com/videoplayback" },
    { url: "https://test.googlevideo.com.invalid/videoplayback" },
    { url: "https://foo@test.googlevideo.com/videoplayback" },
    { url: "https://test.googlevideo.com:8080/videoplayback" },
    { url: "https://test.googlevideo.com/initplayback" },
  ]) {
    expect(
      publicTracks(response({ ...video, ...missing }, hd, opus), id),
    ).toBeUndefined();
    expect(
      publicTracks(response({ ...opus, ...missing }, m4a, hd), id, "uhq"),
    ).toBeUndefined();
  }
  expect(
    publicTracks(
      response(
        { ...opus, audioTrack: { id: "de" } },
        { ...m4a, audioTrack: { id: "en" } },
        hd,
      ),
      id,
    ),
  ).toBeUndefined();
  expect(
    publicTracks(response({ ...video, url: undefined }, opus), id, "uhq")
      ?.formats.length,
  ).toBe(1);
});

test("rejects wrong ID, signed-out, preview-only and live responses", () => {
  for (const player of [
    null,
    {},
    { ...data, playabilityStatus: { status: "LOGIN_REQUIRED" } },
    { ...data, videoDetails: { ...data.videoDetails, isLive: true } },
    { ...data, streamingData: { formats: [{ height: 360 }] } },
    {
      ...data,
      streamingData: { adaptiveFormats: [hd, m4a], formats: [video] },
    },
  ])
    expect(publicTracks(player, id)).toBeUndefined();
  expect(publicTracks(data, "WrongID0001")).toBeUndefined();
});

test("public watch metadata is bounded, cookie-free and inert across chunks", async () => {
  const original = globalThis.fetch;
  let request: Request | undefined;
  let html =
    "var ytInitialPlayerResponse = " + JSON.stringify(data) + ";</script>";
  try {
    globalThis.fetch = Object.assign(
      async (input: any, init?: RequestInit) => {
        request = new Request(input, init);
        const text = html;
        const body = new ReadableStream({
          start(c) {
            for (const str of [
              text.slice(0, 20),
              text.slice(20, -4),
              text.slice(-4),
            ])
              c.enqueue(new TextEncoder().encode(str));
            c.close();
          },
        });
        return new Response(body, { headers: { "Content-type": "text/html" } });
      },
      { preconnect: original.preconnect },
    ) as typeof fetch;
    expect((await publicVideo(id, "best"))?.id).toBe(id);
    expect(request!.url).toBe("https://www.youtube.com/watch?v=" + id);
    expect(request!.redirect).toBe("error");
    expect(request!.headers.has("cookie")).toBeFalse();
    html = "var ytInitialPlayerResponse = alert(1);</script>";
    expect(await publicVideo(id, "best")).toBeUndefined();
    html = " ".repeat(3 * 1024 * 1024) + html;
    expect(await publicVideo(id, "best")).toBeUndefined();
    request = undefined;
    await publicData(
      new URL("https://invalid.example/"),
      "marker",
      undefined,
      100,
    );
    await publicVideo("not-an-id", "best");
    expect(request).toBeUndefined();
  } finally {
    globalThis.fetch = original;
  }
});

test("verified track starts are handed to the player once and refused sources do not retry", async () => {
  const original = globalThis.fetch;
  let reads = 0;
  const urls = new Map([
    ["audio", opus.url],
    ["video", video.url],
  ]);
  const first = trackReader(urls, true, "bun");
  const failed = trackReader(urls, true, "bun");
  try {
    globalThis.fetch = Object.assign(
      async () => {
        reads++;
        if (reads > 2) return new Response(null, { status: 403 });
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 206,
          headers: { "content-range": "bytes 0-3/4" },
        });
      },
      { preconnect: original.preconnect },
    ) as typeof fetch;
    await first.load();
    const request = new Request("http://127.0.0.1/", {
      headers: { range: "bytes=0-" },
    });
    for (const url of urls.values()) {
      const response = await first.read(request, url);
      expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([
        1, 2, 3, 4,
      ]);
    }
    expect(reads).toBe(2);
    await expect(failed.load()).rejects.toThrow();
    expect(reads).toBe(4);
  } finally {
    first.close();
    failed.close();
    globalThis.fetch = original;
  }
});
