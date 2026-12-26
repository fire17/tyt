import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "bun:test";
import { firstVideo, publicFirst } from "../src/first";
import {
  firstForPlayer,
  usableForPlayback,
  playbackVideo,
  retainedVideo,
} from "../src/media";
import { cacheKey, rememberJson } from "../src/cache";

const id = "Abc_-012345";
const item = { videoRenderer: { videoId: id } };
function page(...contents: any[]) {
  const rows = [{ itemSectionRenderer: { contents } }];
  const primaryContents = { sectionListRenderer: { contents: rows } };
  return (
    "<script>var ytInitialData = " +
    JSON.stringify({
      contents: { twoColumnSearchResultsRenderer: { primaryContents } },
    }) +
    ";</script>"
  );
}
test("first playback accepts only a top-level organic video", () => {
  const ad = { adSlotRenderer: { videoRenderer: { videoId: "Advert12345" } } };
  expect(firstVideo(page(ad, item))).toBe(id);
  expect(firstVideo(page({ shelfRenderer: { item } }, item))).toBeUndefined();
  expect(
    firstVideo(page({ playlistRenderer: { item } }, item)),
  ).toBeUndefined();
  expect(
    firstVideo(page({ videoRenderer: { videoId: "../../other" } })),
  ).toBeUndefined();
  expect(firstVideo(JSON.stringify(item))).toBeUndefined();
  expect(firstVideo(page(item).slice(0, -10))).toBeUndefined();
  expect(
    firstVideo("<script>var ytInitialData = alert(1);</script>"),
  ).toBeUndefined();
});

test("public first result encodes the query, uses no credentials, and bounds the response", async () => {
  const original = globalThis.fetch;
  const phrase = "lesson + demo & part=2";
  let called: Request | undefined;
  let html = page(item);
  try {
    globalThis.fetch = Object.assign(
      async (input: any, init?: RequestInit) => {
        called = new Request(input, init);
        const text = html;
        return new Response(
          new ReadableStream({
            start(c) {
              for (const part of [
                text.slice(0, 12),
                text.slice(12, -7),
                text.slice(-7),
              ])
                c.enqueue(new TextEncoder().encode(part));
              c.close();
            },
          }),
          { headers: { "Content-Type": "text/html; charset=utf-8" } },
        );
      },
      { preconnect: original.preconnect },
    ) as typeof fetch;
    expect(await publicFirst(phrase)).toBe(id);
    expect(new URL(called!.url).searchParams.get("search_query")).toBe(phrase);
    expect(called!.headers.has("cookie")).toBeFalse();
    expect(called!.redirect).toBe("error");
    html = " ".repeat(3 * 1024 * 1024) + html;
    expect(await publicFirst(phrase)).toBeUndefined();
  } finally {
    globalThis.fetch = original;
  }
});
test("empty, multiline and cancelled search never starts playback", async () => {
  await expect(firstForPlayer("", {})).rejects.toThrow();
  await expect(firstForPlayer("bad\nquery", {})).rejects.toThrow();
  await expect(
    firstForPlayer("lesson", { signal: AbortSignal.abort() }),
  ).rejects.toThrow();
});

const audio = {
  vcodec: "none",
  acodec: "opus",
  protocol: "https",
  url: "https://example.invalid/a",
};
const video = {
  vcodec: "av1",
  acodec: "none",
  height: 1080,
  protocol: "https",
  url: "https://example.invalid/v",
};
const raw = { id, duration: 35, formats: [video, audio] };
test("partial results, missing audio, unavailable quality and live sources need full lookup", () => {
  expect(usableForPlayback(raw, id)).toBeTrue();
  expect(usableForPlayback(raw, id, "1080p")).toBeTrue();
  expect(usableForPlayback(raw, id, "720p")).toBeFalse();
  expect(usableForPlayback(raw, id, "2160p")).toBeFalse();
  expect(usableForPlayback(raw, "OtherID0123")).toBeFalse();
  expect(usableForPlayback({ ...raw, is_live: true }, id)).toBeFalse();
  expect(usableForPlayback({ ...raw, formats: [video] }, id)).toBeFalse();
  expect(
    usableForPlayback(
      { ...raw, formats: [{ ...video, has_drm: true }, audio] },
      id,
    ),
  ).toBeFalse();
  expect(usableForPlayback({ ...raw, formats: [audio] }, id, "uhq")).toBeTrue();
});
test.skipIf(process.env.TYT_CACHE === "0")(
  "play-only entries never replace complete metadata for inspection",
  async () => {
    const browser = "chrome:Test";
    const key = cacheKey(
      "v1",
      "video",
      "https://www.youtube.com/watch?v=" + id,
      browser,
      browser,
    );
    const opt = { browser };
    expect(await rememberJson(key, { ...raw, playbackOnly: true })).toBeTrue();
    expect(await retainedVideo(id, opt)).toBeUndefined();
    expect((await playbackVideo(id, opt)).id).toBe(id);
    const full = { ...raw, description: "Full record" };
    await rememberJson(key, full);
    expect(await retainedVideo(id, opt)).toEqual(full);
    expect(await playbackVideo(id, opt)).toEqual(full);
  },
);
test.skipIf(process.platform === "win32")(
  "native playback asks for one player, falls back and preserves exact IDs",
  () => {
    const root = mkdtempSync(join(tmpdir(), "tyt-cold-"));
    try {
      const tools = join(root, "tools");
      mkdirSync(tools);
      const stub =
        `#!/usr/bin/env bun
const args = process.argv.slice(2);
if (args.includes("--version")) console.log("2026.10.10");
else {
  const fast=args.includes("--extractor-args");
  if(args[args.indexOf("--cookies-from-browser")+1]!=="chrome:Test")process.exit(2);
  const raw=` +
        JSON.stringify(raw) +
        `;
  raw.title = fast ? "fast" : "full";
  if(fast && process.env.INCOMPLETE) raw.formats = [];
  console.log(JSON.stringify(raw));
}
`;
      for (const name of ["node", "yt-dlp"])
        writeFileSync(join(tools, name), stub, { mode: 0o755 });
      const run = Bun.spawnSync(
        [
          process.execPath,
          "-e",
          `
        import {playbackVideo,inspect} from "./src/media";
        const opts={browser:"chrome:Test"}, id="Abc_-012345";
        console.log((await playbackVideo(id,opts)).title);
        console.log((await inspect(id,opts)).title);
        console.log((await playbackVideo(id,{...opts,fresh:true,quality:"format:399"})).title);
        process.env.INCOMPLETE="yes";
        console.log((await playbackVideo(id,{...opts,fresh:true})).title);
      `,
        ],
        {
          env: {
            ...process.env,
            TYT_HOME: root,
            TYT_OFFLINE: "1",
            INCOMPLETE: "",
          },
          timeout: 20000,
        },
      );
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString().trim().split(/\s+/)).toEqual([
        "fast",
        "full",
        "full",
        "full",
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  },
  25000,
);
