import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clockReader } from "../src/playtime";
import { parse } from "../src/args";

test("timings require an advancing ffplay clock, including split lines and audio", () => {
  for (const clock of ["M-A", "M-V", "A-V"]) {
    const stages: string[] = [];
    const read = clockReader((stage) => stages.push(stage));
    read("connecting\r nan M-A: 0.1\r 0.");
    read("00 " + clock + ": 0.1\r 0.00 " + clock + ": 0.2\n 0.03 ");
    expect(stages).toEqual([]);
    read(clock + ": 0.1\r 0.07 " + clock + ": 0.2\r");
    expect(stages).toEqual(["playing"]);
  }
});
test("timings stay out of downloads, Mini, JSON, link and pipe output", () => {
  expect(
    parse(["play", "first query", "-1", "--timings"]).v.timings,
  ).toBeTrue();
  for (const argv of [
    ["get", "topic"],
    ["mini", "topic"],
    ["play", "--stdout", "topic"],
    ["play", "--json", "topic"],
    ["play", "--headless", "topic"],
    ["play", "--link", "topic"],
  ])
    expect(() => parse([...argv, "--timings"])).toThrow();
});

for (const mode of ["auto", "none"])
  test.skipIf(process.platform === "win32")(
    "first-match lookup overlaps search with the selected session mode · " +
      mode,
    () => {
      const root = mkdtempSync(join(tmpdir(), "tyt-query-"));
      try {
        mkdirSync(join(root, "tools"));
        mkdirSync(
          join(
            root,
            process.platform === "darwin"
              ? "Library/Application Support/Microsoft Edge/Default"
              : ".config/microsoft-edge/Default",
          ),
          { recursive: true },
        );
        writeFileSync(
          join(root, "checked.json"),
          JSON.stringify({ checked: Date.now() }),
        );
        const stub = `#!/usr/bin/env bun
import {writeFileSync} from "node:fs";
const args=process.argv.slice(2);
if(args.includes("--version"))console.log("2026.12.12");
else if(args.includes("--load-info-json")){
 const file=process.env.TYT_HOME+"/started";
 writeFileSync(file,String(process.pid));
 const input=JSON.parse(await Bun.stdin.text());
 const ok=(process.env.TEST_MODE==="auto"?args.includes("edge:Default"):!args.includes("--cookies-from-browser")&&!args.includes("--extractor-args")) && JSON.stringify(input)===JSON.stringify({_type:"url",ie_key:"Youtube",url:"https://www.youtube.com/watch?v=Abc_-012345"});
 if(!ok)process.exit(4);
 console.log(JSON.stringify({id:"Abc_-012345",title:"direct", duration:90,formats:[
 {url:"https://example.invalid/a",vcodec:"none",acodec:"opus",protocol:"https"},
 {url:"https://example.invalid/v",height:2160,vcodec:"av1",acodec:"none",protocol:"https"}]}))
} else if(args.includes("-J")) console.log(JSON.stringify({entries:[{id:"OtherID0123"}]}));
else process.exit(5);
`;
        for (const name of ["node", "yt-dlp"])
          writeFileSync(join(root, "tools", name), stub, { mode: 0o755 });
        const driver = `
import {existsSync,readFileSync,unlinkSync} from "node:fs"
import {firstForPlayer,playbackVideo} from "./src/media"
const started=process.env.TYT_HOME+"/started";
let behavior="success";
let requests=0;
globalThis.fetch=async (url, init)=>{
  requests++;
  if(new URL(url).hostname!=="www.youtube.com" || init.headers.cookie)throw Error("unexpected fetch");
  for(let i=0;i<250 && !existsSync(started);i++)await Bun.sleep(8);
  if(!existsSync(started)) throw Error("resolver did not overlap search");
  if(behavior==="cancel") controller.abort();
  const items=[{videoRenderer:{videoId:"Abc_-012345"}}];
  const primaryContents={sectionListRenderer:{contents:[{itemSectionRenderer:{contents:items}}]}};
  const json=JSON.stringify({contents:{twoColumnSearchResultsRenderer:{primaryContents}}});
  return new Response(behavior==="miss"?"no result":"var ytInitialData = "+json+";</script>",{headers:{"content-type":"text/html"}});
};
const opt={browser:process.env.TEST_MODE};
const controller=new AbortController();
const a=await firstForPlayer("lesson",opt);
console.log((await playbackVideo(a,opt)).title);
unlinkSync(started);
const b=await firstForPlayer("lesson",opt);
console.log((await playbackVideo(b,opt)).title,requests,existsSync(started));
const c=await firstForPlayer("synonym",opt);
console.log((await playbackVideo(c,opt)).title,await c.pending===undefined);
unlinkSync(started);
behavior="miss";
const d=await firstForPlayer("ambiguous",opt);
console.log(d.url.slice(-11));
unlinkSync(started);
behavior="cancel";
try{await firstForPlayer("cancel",{...opt,signal:controller.signal})}catch{console.log(controller.signal.aborted?"cancelled":"error")}
`;
        const env = {
          ...process.env,
          TEST_MODE: mode,
          HOME: root,
          TYT_HOME: root,
          XDG_CONFIG_HOME: join(root, ".config"),
          TYT_OFFLINE: "0",
          TYT_CACHE: "1",
        };
        const result = Bun.spawnSync([process.execPath, "-e", driver], {
          env,
          timeout: 20000,
        });
        expect(result.stderr.toString()).toBe("");
        expect(result.exitCode).toBe(0);
        expect(result.stdout.toString().trim().split("\n")).toEqual([
          "direct",
          "direct 1 false",
          "direct true",
          "OtherID0123",
          "cancelled",
        ]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    25000,
  );
