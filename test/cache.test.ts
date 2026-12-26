import { expect, test } from "bun:test";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cacheKey, MemoryStore } from "../src/cache";
import { compact } from "../src/media";
import { parse } from "../src/args";
import { prefixRange } from "../src/prefix";
import { continuousRange } from "../src/ranges";

const id = "Abc_-012345";
test("warm and preload never default to a download", () => {
  const parsed = parse(["warm", "search topic", "-1", "-q", "4k", "--fresh"]);
  expect(parsed.cmd).toBe("warm");
  expect(parsed.v.fresh).toBe(true);
  expect(parsed.v.quality).toBe("2160p");
  expect(parse(["mini", id, "--preload", "--json"]).v.preload).toBe(true);
  for (const cmd of [
    ["warm", id, "--download"],
    ["warm", id, "--stdout"],
    ["warm", id, "--mp3"],
    [id, "--preload"],
    ["cache", "clear", "--download"],
  ])
    expect(() => parse(cmd)).toThrow();
});
test("bounded store expires entries, evicts oldest and excludes excessive payloads", async () => {
  const store = new MemoryStore();
  const bytes = new Uint8Array([42]);
  store.set("short", bytes, 20);
  expect(store.get("short")).toEqual(bytes);
  await Bun.sleep(28);
  expect(store.get("short")).toBeUndefined();
  expect(store.set("large", new Uint8Array(3 * 1024 * 1024), 1000)).toBe(false);
  for (let i = 0; i < 257; i++) store.set(String(i), bytes, 5000);
  expect(store.get("0")).toBeUndefined();
  expect(store.stats()).toEqual({ entries: 256, bytes: 256 });
  expect(cacheKey("chrome", "1")).not.toBe(cacheKey("none", "1"));
});
test("metadata keeps caption languages but discards cookies, headers, caption contents and restricted URLs", () => {
  const safe = compact({
    id,
    description: "demo",
    cookies: "private",
    subtitles: { fr: [{ url: "private" }] },
    automatic_captions: { en: "private" },
    formats: [
      { url: "private", protocol: "https", has_drm: true },
      {
        protocol: "https",
        url: "direct",
        cookies: "private",
        http_headers: { secret: "private" },
      },
    ],
  });
  expect(JSON.stringify(safe)).not.toContain("private");
  expect(Object.keys(safe.subtitles)).toEqual(["fr"]);
  expect(Object.keys(safe.automatic_captions)).toEqual(["en"]);
  expect(safe.formats[1].url).toBe("direct");
});
test("cached media connects to the remaining bytes exactly once, including a seek", async () => {
  const block = { data: new Uint8Array([0, 1, 2, 3]), total: 7 };
  const calls: string[] = [];
  const read = async (req: Request) => {
    const hit = prefixRange(req, block);
    if (hit) return hit;
    calls.push(req.headers.get("range")!);
    return new Response(new Uint8Array([4, 5, 6]), {
      status: 206,
      headers: { "content-range": "bytes 4-6/7" },
    });
  };
  const response = await continuousRange(
    new Request("http://localhost/", { headers: { range: "bytes=2-" } }),
    "",
    read,
  );
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([
    2, 3, 4, 5, 6,
  ]);
  expect(calls).toEqual(["bytes=4-"]);
  const small = await continuousRange(
    new Request("http://localhost/", { headers: { range: "bytes=1-2" } }),
    "",
    read,
  );
  expect([...new Uint8Array(await small.arrayBuffer())]).toEqual([1, 2]);
  expect(calls.length).toBe(1);
});
test.skipIf(process.platform === "win32")(
  "isolated commands reuse safe results, separate profiles, honor refresh and stop the worker",
  async () => {
    const home = mkdtempSync(join(tmpdir(), "tyt-speed-"));
    const bin = join(home, "tools"),
      counter = join(home, "count");
    mkdirSync(bin);
    const stub = `#!/usr/bin/env bun
import {appendFileSync} from 'node:fs'
const a=process.argv.slice(2)
if(a.includes('--version')||a.includes('-version'))console.log("25.2.0")
else {
 appendFileSync(process.env.TYT_HOME+'/count','x')
 const item={id:"Abc_-012345",title:"example",formats:[{format_id:"123",protocol:"https",url:"https://example.invalid/private",height:720,vcodec:"avc",acodec:"aac"}]}
 if(a.includes("-J"))console.log(JSON.stringify({entries:[item]}))
 else console.log(JSON.stringify(item)+"\\nsubs=en, fr\\nauto=es")
}
`;
    for (const name of ["yt-dlp", "node", "ffprobe", "ffmpeg"])
      writeFileSync(join(bin, name), stub, { mode: 0o755 });
    const cli = (args: string[], enabled = true) => {
      const p = Bun.spawnSync(
        [process.execPath, "src/cli.ts", ...args, "--json"],
        {
          env: {
            ...process.env,
            TYT_HOME: home,
            TYT_OFFLINE: "1",
            TYT_CACHE: enabled ? "1" : "0",
          },
          timeout: 6000,
        },
      );
      expect(p.exitCode).toBe(0);
      return JSON.parse(p.stdout.toString());
    };
    const count = () => readFileSync(counter, "utf8").length;
    try {
      const item = cli(["info", id, "-b", "none"]);
      expect(item.subtitles).toEqual(["en", "fr"]);
      expect(item.autoCaptions).toEqual(["es"]);
      expect(JSON.stringify(item)).not.toContain("example.invalid");
      cli(["formats", id, "-b", "none"]);
      expect(count()).toBe(1);
      cli(["info", id, "-b", "chrome:Default"]);
      cli(["info", id, "-b", "none", "--fresh"]);
      cli(["info", id, "-b", "none"], false);
      expect(count()).toBe(4);
      cli(["search", "example query", "-n", "5"]);
      cli(["search", "example query", "-n", "1"]);
      expect(count()).toBe(5);
      const file = join(home, "runtime", "ram-v1.json");
      expect(statSync(file).mode & 0o077).toBe(0);
      const descriptor = JSON.parse(readFileSync(file, "utf8"));
      const url = "http://127.0.0.1:" + descriptor.port + "/status";
      expect((await fetch(url)).status).toBe(403);
      expect(
        (
          await fetch(url, {
            headers: {
              authorization: "Bearer " + descriptor.token,
              origin: "https://example.invalid",
            },
          })
        ).status,
      ).toBe(403);
      expect(cli(["cache", "status"]).entries).toBe(3);
      cli(["cache", "clear"]);
      expect(existsSync(file)).toBe(false);
      expect(cli(["cache", "status"]).entries).toBe(0);
    } finally {
      if (existsSync(join(home, "runtime", "ram-v1.json")))
        cli(["cache", "clear"]);
      rmSync(home, { recursive: true, force: true });
    }
  },
  22000,
);
