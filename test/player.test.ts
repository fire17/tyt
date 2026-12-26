import { test, expect } from "bun:test";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { playerArgs } from "../src/player";
import { parse } from "../src/args";
import { format } from "../src/media";

const id = "Abc_-012345";
test("default playback uses video, fullscreen is optional, audio never opens a window", () => {
  expect(playerArgs()).not.toContain("-nodisp");
  expect(playerArgs()).toContain("-autoexit");
  expect(playerArgs("720p", true)).toContain("-fs");
  expect(playerArgs("uhq")).toContain("-nodisp");
  expect(playerArgs("audio")).not.toContain("-window_title");
  for (const opt of ["--link", "--stdout", "-a", "--json", "--headless"])
    expect(() => parse(["play", id, "--fullscreen", opt])).toThrow();
});
test("quality flags work for direct URLs and first search matches", () => {
  for (const [flag, value] of [
    ["720p", "720p"],
    ["1080", "1080"],
    ["4K", "2160p"],
    ["8k", "4320p"],
    ["best", "best"],
    ["mp4", "mp4"],
  ]) {
    const args = parse(["play", "design of experiments", "-1", "-q", flag]);
    expect(args.cmd).toBe("play");
    expect(args.v.pick).toBe("1");
    expect(args.v.quality).toBe(value);
    expect(format(args.v.quality)).toEqual(format(value));
    expect(
      parse(["play", "-q", flag, "https://youtu.be/" + id]).v.quality,
    ).toBe(value);
  }
  expect(parse(["play", id, "-f", "399"]).v.quality).toBe("format:399");
});
test("missing ffplay fails cleanly without a browser or a hanging server", () => {
  const cmd = Bun.spawnSync([process.execPath, "src/cli.ts", "play", id], {
    env: {
      ...process.env,
      TYT_HEADLESS: "0",
      TYT_FFPLAY: join(tmpdir(), "absent-" + crypto.randomUUID()),
    },
    timeout: 5000,
  });
  expect(cmd.exitCode).toBe(1);
  expect(cmd.stderr.toString()).toContain("TYT_FFPLAY");
  expect(cmd.stdout.toString()).toBe("");
});
test.skipIf(process.platform === "win32")(
  "direct player forwards selected streams, uses no files and reaps the downloader on early exit",
  () => {
    const root = mkdtempSync(join(tmpdir(), "tyt play "));
    const tools = join(root, "tools"),
      out = join(root, "observed"),
      player = join(tools, "ffplay");
    mkdirSync(tools);
    try {
      const stub = `#!/usr/bin/env bun
const a=process.argv.slice(2)
if(a.includes("-version")||a.includes("--version"))console.log("24.1.0")
else if(a.includes("protocol=http")) console.log("-request_size -initial_request_size -multiple_requests ")
else if(a.includes("-J")||a.includes("--print"))console.log(JSON.stringify({entries:[{id:"Abc_-012345",title:"test"}]}))
else {
 if(!a.includes("-o")||a[a.indexOf("-o")+1]!=="-")process.exit(3)
 if(a.includes("bv*[height<=720]+ba/b[height<=720]")&&!a.some(flag=>flag.includes("-initial_request_size 524288")))process.exit(4)
 process.stdout.write(JSON.stringify([a.at(-1),a[a.indexOf("-f")+1]]))
 if(process.env.TEST_EARLY==="1"){
   Bun.spawn([process.execPath,"-e","setTimeout(()=>{},16000)"],{stdout:"inherit",stderr:"inherit"})
   setInterval(()=>{},10000)
 }
}
`;
      for (const name of ["ffmpeg", "ffprobe", "yt-dlp", "node"])
        writeFileSync(join(tools, name), stub, { mode: 0o755 });
      writeFileSync(
        player,
        `#!/usr/bin/env bun
import {writeFileSync} from "node:fs"
if(process.env.TEST_EARLY==="1"){await Bun.sleep(80);process.exit(0)}
writeFileSync(process.env.TEST_OUT,JSON.stringify({flags:process.argv.slice(2),data:JSON.parse(await Bun.stdin.text())}))
`,
        { mode: 0o755 },
      );
      function run(args: string[], early = false) {
        const result = Bun.spawnSync(
          [process.execPath, "src/cli.ts", "play", ...args],
          {
            env: {
              ...process.env,
              TYT_HEADLESS: "0",
              TYT_OFFLINE: "1",
              TYT_HOME: root,
              TYT_FFPLAY: player,
              TEST_OUT: out,
              TEST_EARLY: early ? "1" : "0",
            },
            timeout: 6000,
            stdin: "ignore",
          },
        );
        expect(result.exitCode).toBe(0);
        expect(result.stdout.length).toBe(0);
        return JSON.parse(readFileSync(out, "utf8"));
      }
      const direct = run(["https://youtu.be/" + id, "--fullscreen"]);
      expect(direct.flags).toContain("-fs");
      expect(direct.data[1]).toBe(format("best")[1]);
      const first = run(["design of experiments", "-1", "-q", "720p"]);
      expect(first.flags).not.toContain("-nodisp");
      expect(first.data).toEqual([
        "https://www.youtube.com/watch?v=" + id,
        format("720p")[1],
      ]);
      expect(run([id, "-a"]).flags).toContain("-nodisp");
      expect(run([id, "-f", "137"]).data[1]).toBe(format("format:137")[1]);
      run([id], true);
      expect(existsSync(join(root, "Downloads"))).toBeFalse();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  35000,
);
