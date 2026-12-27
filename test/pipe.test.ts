import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { chromeOrigin } from "../src/chrome";
import { mac, win, atomic } from "../src/config";

const url = "https://www.youtube.com/watch?v=Abc_-012345";
const start = 192 * 1024;
function pipe(mode: string, args: string[] = [url], browser = "none") {
  const root = mkdtempSync("/tmp/tyt-audio-");
  try {
    const bin = join(root, "tools");
    mkdirSync(bin);
    const stub = `#!/usr/bin/env bun
import {appendFileSync} from "node:fs";
const args=process.argv.slice(2);
if(args.includes("--version"))console.log("2026.12.12");
else if(!args.includes("--ignore-config")||args.includes("--cookies-from-browser")&&process.env.PIPE_CASE!=="chrome"){
 appendFileSync(process.env.TYT_HOME+"/events","unexpected session\\n");
 process.exit(3);
}else if(args.includes("-o")){
 appendFileSync(process.env.TYT_HOME+"/events","native\\n");
 if(args[args.indexOf("-f")+1]!=="bestaudio"||args[args.indexOf("-o")+1]!=="-")process.exit(4);
 await Bun.write(Bun.stdout,new Uint8Array([0,255,1]));
}else if(process.env.PIPE_CASE==="native"){
 console.log(JSON.stringify({id:"Abc_-012345",duration:20,formats:[
 {format_id:"250",protocol:"https",vcodec:"none",acodec:"opus",url:"https://example.googlevideo.com/videoplayback?itag=250"},
 {format_id:"251",protocol:"m3u8_native",vcodec:"none",acodec:"opus"}
 ]}));
}else { console.error("ERROR: Sign in");process.exit(1); }
`;
    for (const name of ["yt-dlp", "node"])
      writeFileSync(join(bin, name), stub, { mode: 0o755 });
    atomic(join(root, "checked.json"), JSON.stringify({ checked: Date.now() }));
    atomic(
      join(root, "config.json"),
      JSON.stringify({ dir: join(root, "output"), browser }),
    );
    // Simulate an existing connection even in public mode. Only a caller
    // explicitly selecting Chrome may use it. No real profile participates.
    atomic(join(root, "chrome/play.sock"), "");
    atomic(
      join(
        root,
        mac ? "Library/Application Support/Google/Chrome" : "google-chrome",
        "NativeMessagingHosts/io.akeyo.tyt.json",
      ),
      JSON.stringify({
        name: "io.akeyo.tyt",
        type: "stdio",
        description: "tyt YouTube playback",
        allowed_origins: [chromeOrigin],
      }),
    );
    const child = Bun.spawnSync(
      [
        process.execPath,
        "--preload",
        "./test/support/pipe.ts",
        "src/cli.ts",
        "play",
        ...args,
        "-a",
        "--stdout",
        "--headless",
      ],
      {
        env: {
          HOME: root,
          TYT_HOME: root,
          TYT_CACHE: "0",
          XDG_CONFIG_HOME: root,
          PATH: process.env.PATH,
          PIPE_CASE: mode,
        },
        stdin: "ignore",
        timeout: 8000,
      },
    );
    const events = existsSync(join(root, "events"))
      ? readFileSync(join(root, "events"), "utf8").trim().split("\n")
      : [];
    expect(existsSync(join(root, "output"))).toBeFalse();
    expect(events).not.toContain("unexpected session");
    return {
      code: child.exitCode,
      bytes: child.stdout,
      error: child.stderr.toString(),
      events,
    };
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}
test.skipIf(win)(
  "audio stdout preserves original bytes and joins ranges once for URLs, search and opted-in connections",
  () => {
    const expected = Buffer.alloc(1310723);
    for (let i = 0; i < expected.length; i++) expected[i] = i % 251;
    for (const mode of ["public", "search", "chrome"]) {
      const result = pipe(
        mode,
        mode === "search" ? ["spoken words", "-1"] : [url],
        mode === "chrome" ? "chrome" : "none",
      );
      expect(result.error).toBe("");
      expect(result.code).toBe(0);
      expect(result.events).toEqual([
        ...(mode === "search" ? ["search"] : []),
        mode === "chrome" ? "chrome" : "public",
        "bytes=0-196607",
        "bytes=196608-1245183",
        "bytes=1245184-2293759",
      ]);
      expect(result.bytes.length).toBe(expected.length);
      expect(result.bytes.equals(expected)).toBeTrue();
    }
  },
  30000,
);
test.skipIf(win)(
  "an interrupted pipe fails without appending an extractor download",
  () => {
    const result = pipe("truncated");
    expect(result.code).toBe(1);
    expect(result.bytes.length).toBe(start);
    expect(result.events).not.toContain("native");
    expect(result.error).not.toContain("googlevideo");
  },
  10000,
);
test.skipIf(win)(
  "missing direct top audio uses the native bestaudio pipe before any write",
  () => {
    const result = pipe("native");
    expect(result.code).toBe(0);
    expect(result.events).toEqual(["public", "native"]);
    expect([...result.bytes]).toEqual([0, 255, 1]);
  },
  10000,
);
test.skipIf(win)(
  "public sign-in failure is machine-readable on stderr only",
  () => {
    const result = pipe("denied");
    expect(result.code).toBe(2);
    expect(result.bytes.length).toBe(0);
    expect(result.events).toEqual(["public"]);
    expect(result.error).toContain("SIGN_IN_REQUIRED");
    expect(result.error).toContain("Browser sessions are off");
    const invalid = pipe("invalid", [url, "--json"]);
    expect(invalid.bytes.length).toBe(0);
    expect(invalid.code).toBe(1);
  },
  20000,
);
