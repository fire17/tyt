import { test, expect } from "bun:test";
import { join } from "node:path";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import {
  connectPlayer,
  transition,
  type PlaybackState,
} from "../src/controller";
import { parse } from "../src/args";
import { selectTrack, miniArgs } from "../src/session";
import { continuousRange } from "../src/ranges";

const id = "Abc_-012345";
const initial: PlaybackState = {
  id,
  title: "Demo",
  channel: "Channel",
  thumbnail: "",
  volume: 70,
  muted: false,
  quality: "best",
  audioOnly: false,
  formatId: "format:399",
  position: 12,
  duration: 50,
  status: "paused",
  error: null,
};
const raw = {
  id,
  title: "Demo",
  duration: 50,
  formats: [
    {
      protocol: "https",
      url: "https://example.invalid/sound",
      format_id: "251",
      vcodec: "none",
      acodec: "opus",
      ext: "webm",
    },
    {
      protocol: "https",
      url: "https://example.invalid/v",
      format_id: "398",
      height: 720,
      vcodec: "av01",
      acodec: "none",
      ext: "mp4",
    },
    {
      protocol: "https",
      url: "https://example.invalid/h",
      format_id: "399",
      height: 1080,
      vcodec: "av01",
      acodec: "none",
      ext: "mp4",
    },
    {
      protocol: "https",
      url: "https://example.invalid/drm",
      has_drm: true,
      format_id: "401",
      height: 2160,
      vcodec: "av01",
      acodec: "none",
      ext: "mp4",
    },
  ],
};
test("session flags opt in explicitly and never fall back to a download", () => {
  const args = parse([
    "mini",
    "search query",
    "-1",
    "-q",
    "4k",
    "--volume",
    "20",
    "--start",
    "2.5",
    "--json",
  ]);
  expect(args.cmd).toBe("play");
  expect(args.v.mini).toBe(true);
  expect(args.v.quality).toBe("2160p");
  expect(args.v.pick).toBe("1");
  expect(parse(["play", id, "--mini", "-a"]).v.quality).toBe("uhq");
  for (const args of [
    ["mini", id, "--stdout"],
    ["mini", id, "--link"],
    ["mini", id, "--volume", "101"],
    [id, "--volume", "75"],
    ["mini", id, "--start", "NaN"],
    ["mini", id, "--fullscreen"],
    ["mini", id, "--download"],
  ])
    expect(() => parse(args)).toThrow();
});
test("paused seeks stay paused, active seeks rebuffer and end is replayable", () => {
  const paused = transition(initial, { action: "skip", seconds: -30 });
  expect(paused.position).toBe(0);
  expect(paused.status).toBe("paused");
  const active = transition(paused, { action: "play" });
  const jumped = transition(active, { action: "seek", seconds: 19.75 });
  expect(jumped.status).toBe("buffering");
  expect(jumped.position).toBe(19.75);
  const ended = transition(jumped, { action: "skip", seconds: 100 });
  expect(ended.status).toBe("ended");
  expect(ended.position).toBe(50);
  expect(transition(ended, { action: "play" }).position).toBe(0);
  const muted = transition(initial, { action: "mute", value: true });
  expect(muted.volume).toBe(70);
  expect(transition(muted, { action: "volume", value: 0 }).muted).toBe(false);
  for (const bad of [
    null,
    { action: "seek", seconds: null },
    { action: "volume", value: -1 },
    { action: "skip", seconds: Infinity },
    { action: "mute", value: "true" },
    { action: "unknown" },
  ])
    expect(() => transition(initial, bad)).toThrow();
});
test("only chosen direct audio and video are retained and the graph contains no upstream URLs", () => {
  const urls = new Map<string, string>();
  const chosen = selectTrack(raw, urls, "720p");
  expect(chosen.formatId).toBe("format:398");
  expect(urls.size).toBe(2);
  const args = miniArgs("http://127.0.0.1:10000", chosen, initial);
  expect(args.join(" ")).not.toContain("example.invalid");
  expect(args.at(-1)).toContain("atrim=start=12.000");
  expect(args.at(-1)).toContain("trim=start=12.000");
  expect(selectTrack(raw, urls, "best").formatId).toBe("format:399");
  expect(selectTrack(raw, urls, "format:251").video).toBeNull();
  expect(selectTrack(raw, urls, "uhq").video).toBeNull();
  expect(urls.size).toBe(1);
  expect(() => selectTrack(raw, urls, "format:401")).toThrow();
  expect(() => selectTrack({ ...raw, is_live: true }, urls, "best")).toThrow();
});
test("ffplay reads past a bounded source range, clips explicit ends and rejects gaps", async () => {
  const calls: string[] = [];
  const part = async (req: Request) => {
    const range = req.headers.get("range")!;
    calls.push(range);
    const [start, end] = range.slice(6).split("-");
    const tail = Math.min(+start + 2, 9, Number(end || 9));
    return new Response("0123456789".slice(+start, tail + 1), {
      status: 206,
      headers: { "content-range": "bytes " + start + "-" + tail + "/10" },
    });
  };
  const r = await continuousRange(
    new Request("http://localhost", { headers: { range: "bytes=2-8" } }),
    "",
    part,
  );
  expect(r.headers.get("content-range")).toBe("bytes 2-8/10");
  expect(await r.text()).toBe("2345678");
  expect(calls).toEqual(["bytes=2-8", "bytes=5-8", "bytes=8-8"]);
  const full = await continuousRange(new Request("http://localhost"), "", part);
  expect(full.status).toBe(200);
  expect(await full.text()).toBe("0123456789");
  const bad = await continuousRange(
    new Request("http://localhost", { headers: { range: "bytes=6-2" } }),
    "",
    part,
  );
  expect(bad.status).toBe(416);
  const gap = await continuousRange(
    new Request("http://localhost"),
    "",
    async () =>
      new Response("abc", {
        status: 206,
        headers: { "content-range": "bytes 1-3/10" },
      }),
  );
  expect(gap.status).toBe(502);
});
test.skipIf(process.platform === "win32")(
  "separate clients share one protected paused session, events and decoder progress",
  async () => {
    const home = mkdtempSync(join(tmpdir(), "tyt mini "));
    const tools = join(home, "tools"),
      log = join(home, "launch.json");
    mkdirSync(tools);
    const fake = `#!/usr/bin/env bun
const a=process.argv.slice(2)
if(a.includes("-version")||a.includes("--version"))console.log("24.1.0")
else if(a.includes("-J")||a.includes("--print"))console.log(JSON.stringify(${JSON.stringify(raw)}))
`;
    for (const tool of ["yt-dlp", "node", "ffmpeg", "ffprobe"])
      writeFileSync(join(tools, tool), fake, { mode: 0o755 });
    const player = join(tools, "ffplay");
    writeFileSync(
      player,
      `#!/usr/bin/env bun
import {writeFileSync} from "node:fs"
writeFileSync(process.env.MARKER,JSON.stringify(process.argv.slice(2)))
process.stderr.write("    0.47 A-V: 0.00  fd= 0\\r")
setInterval(()=>{},5000)
`,
      { mode: 0o755 },
    );
    const proc = Bun.spawn(
      [process.execPath, "src/cli.ts", "mini", id, "--json"],
      {
        env: {
          ...process.env,
          TYT_HOME: home,
          TYT_OFFLINE: "1",
          TYT_FFPLAY: player,
          MARKER: log,
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: 15000,
      },
    );
    try {
      const session = JSON.parse(
        new TextDecoder().decode((await proc.stdout.getReader().read()).value),
      );
      expect(session.state.status).toBe("paused");
      expect(JSON.stringify(session)).not.toContain("example.invalid");
      const { baseUrl, token } = session;
      const url = baseUrl + "/v1/state";
      expect((await fetch(url)).status).toBe(403);
      expect(
        (
          await fetch(url, {
            headers: {
              authorization: "Bearer " + token,
              origin: "https://another.invalid",
            },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(baseUrl + "/v1/control", {
            method: "POST",
            headers: {
              authorization: "Bearer " + token,
              "content-type": "application/json",
            },
            body: '{"action":"volume","value":999}',
          })
        ).status,
      ).toBe(400);
      const one = connectPlayer(session),
        two = connectPlayer(session);
      const events = two.events();
      expect((await events.next()).value?.position).toBe(0);
      await one.seek(19);
      expect((await events.next()).value?.position).toBe(19);
      await events.return(undefined);
      await two.volume(25);
      expect((await one.state()).volume).toBe(25);
      expect(existsSync(log)).toBe(false);
      await one.play();
      for (let i = 0; i < 60 && (await two.state()).status === "buffering"; i++)
        await Bun.sleep(50);
      expect((await two.pause()).position).toBeCloseTo(19.47);
      const flags = JSON.parse(readFileSync(log, "utf8"));
      expect(flags[flags.indexOf("-volume") + 1]).toBe("25");
      expect((await two.stop()).position).toBe(0);
      await one.close();
      expect(await proc.exited).toBe(0);
    } finally {
      if (proc.exitCode === null) proc.kill();
      await proc.exited;
      rmSync(home, { recursive: true, force: true });
    }
  },
  18000,
);

test("only newly resolved media retries a temporary refusal, once", async () => {
  const req = new Request("http://localhost");
  let attempts = 0;
  const denied = async () => {
    attempts++;
    return new Response(null, { status: 403 });
  };
  const response = await continuousRange(req, "", denied, Date.now() + 80);
  expect(response.status).toBe(403);
  expect(attempts).toBe(2);
  await continuousRange(req, "", denied, Date.now() - 1);
  expect(attempts).toBe(3);
});
