#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import {
  browsers,
  config,
  save,
  prefs,
  openUrl,
  home,
  atomic,
  browser,
} from "./config";
import { version, prepare } from "./tools";
import {
  search,
  info,
  download,
  choose,
  video,
  isLink,
  SessionError,
  format,
  type Video,
  type Options,
} from "./media";
import { serve } from "./server";
import skill from "../skills/tyt/SKILL.md" with { type: "text" };
import meta from "../skills/tyt/agents/openai.yaml" with { type: "text" };

const help = `tyt  ·  YouTube from your terminal
  tyt ui                        Open the visual picker on this computer
  tyt "search terms"            Select one or more results interactively
  tyt search "terms" -n 8       List results without downloading
  tyt play URL [-q uhq]         Quick Play in your browser, no saved file
  tyt info URL                  Show description, thumbnail and formats
  tyt get URL [URL ...]         Save videos (also works as tyt URL)
  tyt get "terms" --pick 1,3    Save specific results from a new search
  tyt config                    Show current defaults
  tyt config --dir ~/Videos     Change the default folder
  tyt browsers                  List available default profiles
  tyt login                     Open YouTube to create or refresh a session
  tyt doctor [--fix]            Check tools and refresh managed copies
  tyt update                    Check for updates now
  tyt skill install             Install the optional Codex skill

  -q, --quality best | mp4 | 720p | uhq | mp3 | format:ID    Video height is a ceiling
  -d, --dir PATH                 Override the folder for this download
  -b, --browser auto | chrome:Default | firefox | none
  --subs en,fr   --thumbnail    Save captions or cover alongside the file
  --json                        Machine output with no interactive prompts
  --version                     Print the version`;
const argv = process.argv.slice(2);
let json = argv.includes("--json");
const interactive = () => !json && process.stdin.isTTY && process.stdout.isTTY;
const say = (obj: unknown, human?: string) =>
  console.log(
    json ? JSON.stringify(obj) : (human ?? JSON.stringify(obj, null, 2)),
  );
function duration(value: number | null) {
  if (value == null) return "—";
  return [
    Math.floor(value / 3600) || null,
    Math.floor((value % 3600) / 60),
    Math.floor(value % 60),
  ]
    .filter((v) => v !== null)
    .map((v, i) => (i ? String(v).padStart(2, "0") : v))
    .join(":");
}
function card(v: Video, long = false) {
  return [
    v.title,
    [
      v.channel,
      duration(v.duration),
      v.views == null ? "" : v.views.toLocaleString() + " views",
      v.uploaded,
    ]
      .filter(Boolean)
      .join(" · "),
    v.url,
    "Cover  " + v.thumbnail,
    long ? v.description : v.description.slice(0, 160),
    long ? "Heights  " + v.heights.map((n) => n + "p").join("  ") : "",
    long
      ? "Sources  " +
        v.formats
          .filter((f: any) => f.video !== "none" && f.height)
          .map((f: any) => f.height + "p #" + f.id)
          .join("  ")
      : "",
    long ? "Captions  " + (v.subtitles.join(", ") || "no manual captions") : "",
    long
      ? v.chapters
          .map((c: any) => duration(c.start) + "  " + c.title)
          .join("\n")
      : "",
  ]
    .filter(Boolean)
    .join("\n   ");
}
async function main() {
  const { positionals, values: v } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "V" },
      dir: { type: "string", short: "d" },
      quality: { type: "string", short: "q" },
      browser: { type: "string", short: "b" },
      limit: { type: "string", short: "n" },
      pick: { type: "string" },
      subs: { type: "string" },
      thumbnail: { type: "boolean" },
      fix: { type: "boolean" },
      "no-open": { type: "boolean" },
    },
  });
  json = !!v.json;
  if (v.version) return say({ version }, version);
  if (v.help || !positionals.length) return say({ help }, help);
  let [cmd, ...rest] = positionals;
  const query = rest.join(" ").trim();
  const opt: Options = {
    dir: v.dir,
    browser: v.browser,
    quality: v.quality,
    subs: v.subs,
    thumbnail: v.thumbnail,
  };
  if (v.browser !== undefined) browser(v.browser);
  if (v.quality !== undefined) format(v.quality);
  switch (cmd) {
    case "help":
      return say({ help }, help);
    case "config": {
      if (rest.length)
        throw Error("Use tyt config --dir PATH or --browser NAME.");
      const changes = {
        ...(v.dir !== undefined ? { dir: v.dir } : {}),
        ...(v.browser ? { browser: v.browser } : {}),
      };
      return say({
        ...(Object.keys(changes).length ? save(changes) : config()),
        file: prefs,
      });
    }
    case "browsers":
      return say({ available: browsers(), preference: config().browser });
    case "login": {
      const url = "https://www.youtube.com/";
      if (!json && !v["no-open"]) openUrl(url, v.browser ?? config().browser);
      return say(
        { url, action: "Sign in with your chosen browser and retry." },
        "Sign in at " +
          url +
          " using your selected browser, then retry. Cookies stay in the browser.",
      );
    }
    case "doctor":
    case "update": {
      const tools = await prepare(cmd === "update" || !!v.fix, true);
      say({
        version,
        bun: Bun.version,
        ...tools,
        settings: config(),
        browsers: browsers(),
      });
      if (tools.warnings.length && (v.fix || cmd === "update"))
        process.exitCode = 1;
      return;
    }
    case "skill": {
      if (query !== "install") throw Error("Use tyt skill install.");
      const dir = join(
        process.env.CODEX_HOME || join(home, ".codex"),
        "skills",
        "tyt",
      );
      const targets = [
        [join(dir, "SKILL.md"), skill],
        [join(dir, "agents", "openai.yaml"), meta],
      ];
      for (const [path, text] of targets)
        if (existsSync(path) && readFileSync(path, "utf8") !== text)
          throw Error("Existing skill differs. Review " + path);
      for (const [path, text] of targets) atomic(path, text);
      return say({ dir }, "Installed in " + dir);
    }
    case "ui": {
      if (json) throw Error("Use search, info or get for JSON output.");
      const url = serve(undefined, v.browser);
      console.log("Local picker  " + url + "\nStop with Ctrl+C.");
      if (!v["no-open"]) openUrl(url);
      return;
    }
    case "info": {
      if (rest.length !== 1) throw Error("Provide one URL.");
      const item = await info(rest[0], opt);
      return say(item, card(item, true));
    }
    case "play":
    case "search":
    case "get":
      break;
    default:
      rest = positionals;
      cmd = "quick";
  }
  if (!rest.length) throw Error("Provide a video URL or a search phrase.");
  let links = rest;
  if (cmd === "search" || !isLink(rest[0])) {
    if (cmd === "get" && !v.pick && !interactive())
      throw Error("Pass a URL or use --pick to select search results.");
    const results = await search(rest.join(" "), Number(v.limit ?? 6), opt);
    const list =
      results.map((item, i) => i + 1 + ". " + card(item)).join("\n\n") ||
      "No matching videos.";
    if (cmd === "search" || (!interactive() && !v.pick) || !results.length)
      return say(results, list);
    if (!v.pick) console.log(list);
    const selection =
      v.pick ?? prompt("\nPick one or more numbers (1,3) · Enter cancels");
    if (!selection) return;
    links = choose(results.length, selection).map((i) => results[i].url);
  } else if (v.pick) throw Error("Use --pick with search terms.");
  if (cmd === "play") {
    if (links.length !== 1)
      throw Error("Quick Play takes one video at a time.");
    const url = serve(
      { input: video(links[0]), quality: v.quality || "best" },
      v.browser,
    );
    say(
      { url },
      "Quick Play  " + url + "\nKeep this terminal open. Stop with Ctrl+C.",
    );
    if (!json && !v["no-open"]) openUrl(url);
    return;
  }
  if (!opt.quality && interactive() && cmd === "quick") {
    opt.quality =
      prompt("Quality · best / mp4 / 720p / uhq / mp3", "best") || "best";
  }
  const done: Awaited<ReturnType<typeof download>>[] = [];
  const errors: { index: number; error: string }[] = [];
  if (!json) opt.progress = (s) => console.error(s);
  for (const [i, url] of links.entries()) {
    try {
      const file = await download(url, opt);
      done.push(file);
      if (!json) console.log("✓ " + file.path);
    } catch (e) {
      if (links.length === 1) throw e;
      errors.push({ index: i + 1, error: (e as Error).message });
      if (!json)
        console.error("Item " + (i + 1) + " — " + (e as Error).message);
    }
  }
  if (errors.length) process.exitCode = 1;
  if (json) say({ files: done, errors });
}
main().catch((e) => {
  const code = e instanceof SessionError ? "SIGN_IN_REQUIRED" : "TYT_ERROR";
  if (json) console.log(JSON.stringify({ error: e.message, code }));
  else console.error("tyt · " + e.message);
  process.exitCode = code === "SIGN_IN_REQUIRED" ? 2 : 1;
});
