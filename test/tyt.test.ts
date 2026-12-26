import { test, expect, afterAll } from "bun:test";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { video, choose, describe, format, clean } from "../src/media";
import { verify, newer, ytdlpAsset } from "../src/tools";
import { browser } from "../src/config";
import { streams, proxy } from "../src/stream";
const id = "Abc_-012345";
const tmp = mkdtempSync(join(tmpdir(), "tyt tests "));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
function cli(...args: string[]) {
  const r = Bun.spawnSync([process.execPath, "src/cli.ts", ...args, "--json"], {
    env: {
      ...process.env,
      TYT_HOME: tmp,
      TYT_OFFLINE: "1",
      CODEX_HOME: join(tmp, "codex"),
    },
    stdin: "ignore",
    timeout: 15000,
  });
  return { code: r.exitCode, data: JSON.parse(r.stdout.toString()) };
}
test("canonical URL strips playlist, tracking, fragment", () => {
  for (const s of [
    id,
    "https://youtu.be/" + id + "?t=5",
    "https://youtube.com/shorts/" + id,
    "https://www.youtube.com/watch?list=PL123&v=" + id + "#watch",
  ])
    expect(video(s)).toBe("https://www.youtube.com/watch?v=" + id);
});
test("reject unrelated domains and option injection", () => {
  for (const s of [
    "file:///etc/passwd",
    "--output",
    "https://youtube.com.example/watch?v=" + id,
    "https://youtube.com@localhost/" + id,
    "https://youtube.com/playlist?list=xyz",
  ])
    expect(() => video(s)).toThrow();
});
test("selection preserves user order and rejects invalid indices", () => {
  expect(choose(3, "3,1,3")).toEqual([2, 0]);
  for (const s of ["0", "4", "1.2", "2,", "-1"])
    expect(() => choose(3, s)).toThrow();
});
test("UHQ exclusively requests the best original audio-only source", () => {
  expect(format("uhq")).toEqual(["-f", "bestaudio", "--fixup", "never"]);
  expect(format("audio")).toEqual(format("uhq"));
  expect(format("mp3")).toContain("--audio-quality");
});
test("height cap and specific source", () => {
  expect(format("720p")[1]).toBe("bv*[height<=720]+ba/b[height<=720]");
  expect(format("format:137")[1]).toBe("137[acodec=none]+ba/137");
  for (const q of ["format:137/ba", "0p", "9999p", "--exec"])
    expect(() => format(q)).toThrow();
});
test("terminal control codes and credentials stay out of results", () => {
  const result = describe({
    id,
    title: "Open\u001b[31m",
    formats: [
      {
        url: "sensitive",
        http_headers: { Cookie: "sensitive" },
        height: 720,
        vcodec: "avc1",
      },
    ],
  });
  expect(result.heights).toEqual([720]);
  expect(clean(result.title)).not.toContain("\u001b");
  expect(JSON.stringify(result)).not.toContain("sensitive");
});
test("Quick Play associates highest ranked original audio only to silent video", () => {
  const urls = new Map<string, string>();
  const track = (format_id: string, vcodec: string, acodec: string) => ({
    format_id,
    vcodec,
    acodec,
    protocol: "https",
    url: "https://signed/" + format_id,
  });
  const result = streams(
    {
      id,
      formats: [
        track("140", "none", "aac"),
        track("251", "none", "opus"),
        track("18", "avc1", "aac"),
        track("137", "avc1", "none"),
      ],
    },
    urls,
  );
  expect(result.sound?.label).toContain("opus");
  expect(result.variants[0].audio).toBe(result.sound?.audio);
  expect(result.variants[1].audio).toBeNull();
  expect(JSON.stringify(result)).not.toContain("https://signed");
});
test("loopback proxy refuses other hosts and multiple ranges", async () => {
  expect(
    (
      await proxy(
        new Request("http://localhost/"),
        "https://googlevideo.com.example.org/",
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await proxy(
        new Request("http://localhost/", {
          headers: { range: "bytes=1-2,4-6" },
        }),
        "https://v.googlevideo.com/",
      )
    ).status,
  ).toBe(416);
});
test("browser selection takes a name, never an arbitrary file path", () => {
  expect(browser("chrome:Profile 2")).toBe("chrome:Profile 2");
  expect(() => browser("chrome:../../other")).toThrow();
});
test("version ordering handles calendar releases", () => {
  expect(newer("2026.12.12", "2026.9.30")).toBe(true);
  expect(newer("v1.1.0", "1.1.1")).toBe(false);
  expect(newer("v1.2.0", "1.2")).toBe(false);
});
test("cross-platform release assets", () => {
  expect(ytdlpAsset("darwin", "arm64")).toBe("yt-dlp_macos");
  expect(ytdlpAsset("win32", "x64")).toBe("yt-dlp.exe");
  expect(ytdlpAsset("linux", "arm64", true)).toBe("yt-dlp_musllinux_aarch64");
});
test("mismatched bytes never pass verification", () => {
  const bytes = new Uint8Array();
  verify(
    bytes,
    "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
  expect(() => verify(bytes, "sha256:abcd")).toThrow();
});
test("default folder, explicit folder, settings persistence", () => {
  expect(cli("config").data.dir.endsWith("Downloads")).toBe(true);
  const out = join(tmp, "100% new");
  expect(cli("config", "--dir", out, "--browser", "none").data.dir).toBe(out);
  expect(cli("config").data.browser).toBe("none");
  expect(cli("get", "fake query").code).toBe(1);
  expect(cli("get", id, "--fake").data.code).toBe("TYT_ERROR");
});
test("skill install repeats safely and preserves local changes", () => {
  const path = join(tmp, "codex", "skills", "tyt", "SKILL.md");
  expect(cli("skill", "install").code).toBe(0);
  expect(cli("skill", "install").code).toBe(0);
  writeFileSync(path, "local edits");
  expect(cli("skill", "install").code).toBe(1);
  expect(readFileSync(path, "utf8")).toBe("local edits");
});
test.skipIf(process.platform === "win32")(
  "CLI handles search, one-off folders, partial failures and auto fallback",
  () => {
    const tools = join(tmp, "tools");
    mkdirSync(tools, { recursive: true });
    const stub = `#!/usr/bin/env bun
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
const a=process.argv.slice(2)
if(['-version','--version'].includes(a[0]))console.log('24.11.0')
else if(a.includes('--cookies-from-browser')){console.error('ERROR: Sign in');process.exit(1)}
else if(a.includes('-J'))console.log(JSON.stringify({entries:[{id:'Abc_-012345',title:'A'},{id:'Abc_-012346',title:'B'}]}))
else if(a.includes('-o')&&a[a.indexOf('-o')+1]==='-')process.stdout.write(Buffer.from([0,1,255,10,0]))
else {
 const path=join(a[a.indexOf('-P')+1],'fixture.webm')
 writeFileSync(path,'sample')
 console.log(JSON.stringify(path))
}`;
    for (const n of ["yt-dlp", "ffprobe", "ffmpeg", "node"])
      writeFileSync(join(tools, n), stub, { mode: 0o755 });
    expect(cli("search", "topic").data[0].title).toBe("A");
    expect(cli("-s", "topic", "--list").data.length).toBe(2);
    expect(cli("search", "topic", "--first", "-a").data.files[0].quality).toBe(
      "uhq",
    );
    expect(
      cli("--pick", "2,1", "topic").data.files.map((f: any) => f.url.slice(-1)),
    ).toEqual(["6", "5"]);
    expect(cli("topic", "-1", "-q", "720p").data.files[0].quality).toBe("720p");
    expect(
      cli("--url", "https://youtu.be/" + id, "-f", "137").data.files[0].quality,
    ).toBe("format:137");
    const stream = Bun.spawnSync(
      [process.execPath, "src/cli.ts", "play", id, "--stdout", "-a"],
      {
        env: { ...process.env, TYT_HOME: tmp, TYT_OFFLINE: "1" },
        timeout: 10000,
      },
    );
    expect(stream.exitCode).toBe(0);
    expect([...stream.stdout]).toEqual([0, 1, 255, 10, 0]);
    const out = join(tmp, "extra 25%");
    const r = cli("get", id, "bad", "--dir", out, "-q", "uhq");
    expect(r.code).toBe(1);
    expect(r.data.files[0].path).toBe(join(out, "fixture.webm"));
    expect(r.data.errors.length).toBe(1);
    expect(cli("config").data.dir).not.toBe(out);
    expect(cli("get", id, "--browser", "chrome:Default").code).toBe(2);
    expect(cli("get", id, "--browser", "auto").code).toBe(0);
  },
  // This integration case starts several CLI processes with their own helpers.
  30000,
);
test("invalid settings stay intact", () => {
  const p = join(tmp, "config.json");
  writeFileSync(p, "{");
  expect(cli("config", "--dir", tmp).code).toBe(1);
  expect(readFileSync(p, "utf8")).toBe("{");
});
