#!/usr/bin/env bun
import { chromeOrigin, chromeCommand, serveChrome } from "./chrome";
import { parse, help, examples } from "./args";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import {
  browsers,
  config,
  fallbackProfile,
  save,
  prefs,
  home,
  atomic,
} from "./config";
import { version, prepare } from "./tools";
import {
  search,
  info,
  download,
  raw,
  choose,
  video,
  isLink,
  SessionError,
  sessionTip,
  type Video,
  type Options,
} from "./media";
import { serve } from "./server";
import { cacheInfo, serveCache, shareCache } from "./cache";
import { warm, stream } from "./quick";
import { mini } from "./terminal";
import { play, playerPath } from "./player";
import skill from "../skills/tyt/SKILL.md" with { type: "text" };
import meta from "../skills/tyt/agents/openai.yaml" with { type: "text" };

const argv = process.argv.slice(2);
let json = argv.includes("--json");
let headless = process.env.TYT_HEADLESS === "1";
const interactive = () =>
  !headless && !json && process.stdin.isTTY && process.stdout.isTTY;
async function pipeMedia(url: string, opt: Options & { first?: boolean }) {
  const output = Bun.stdout.writer();
  await stream(
    url,
    async (chunk) => {
      await output.write(chunk);
      await output.flush();
    },
    opt,
  );
}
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
// Setup is local and independent of yt-dlp. Save a concrete profile so a new
// browser installation cannot change the user's approved account source.
function hybrid(args: string[]) {
  const [action = "status", requested] = args;
  if (
    args.length > (action === "on" ? 2 : 1) ||
    !["status", "on", "off"].includes(action)
  )
    throw Error(
      "Use tyt hybrid status, tyt hybrid on [PROFILE] or tyt hybrid off.",
    );
  const available = browsers();
  let preference = config().browser;
  if (action === "off") preference = save({ browser: "none" }).browser;
  if (action === "on") {
    const saved =
      fallbackProfile(preference) ??
      (["none", "auto"].includes(preference) ? undefined : preference);
    let choice = requested ?? saved;
    if (!choice && available.length === 1) choice = available[0];
    if (!choice && available.length > 1 && interactive()) {
      console.log(
        "Choose one profile. yt-dlp may read its cookies only if YouTube requires sign-in. This applies to all apps using tyt.",
      );
      available.forEach((name, i) => console.log(i + 1 + ". " + name));
      const number = prompt("Profile number · Enter cancels")?.trim();
      if (!number) return;
      if (/^[1-9]\d*$/.test(number)) choice = available[Number(number) - 1];
    }
    if (!choice || !available.includes(choice)) {
      const hint = available.length
        ? "Choose a detected profile with tyt hybrid on PROFILE. Available profiles include " +
          available.join(", ") +
          "."
        : "No supported profiles detected. Public playback works without a browser.";
      throw Error(hint + " Settings unchanged.");
    }
    preference = save({ browser: "fallback:" + choice }).browser;
  }
  const profile = fallbackProfile(preference) ?? null;
  const detected = profile !== null && available.includes(profile);
  const status = profile
    ? "Hybrid on · " + profile
    : "Hybrid off · " + preference;
  const note = profile
    ? "Public first. Only a sign-in challenge allows yt-dlp to read the selected profile’s cookies."
    : "Run tyt hybrid on to choose one sign-in fallback for all apps.";
  return say(
    { enabled: profile !== null, profile, preference, detected, available },
    [
      status,
      note,
      ...(profile && !detected
        ? [
            "Profile not detected in a standard location. Run tyt browsers to review the options.",
          ]
        : []),
      "Setup does not test sign-in or launch a browser.",
    ].join("\n"),
  );
}
async function main() {
  if (argv[0] === chromeOrigin) return serveChrome();
  if (argv[0] === "__ram" && process.env.TYT_RAM_WORKER === "1")
    return serveCache();
  shareCache();
  if (argv[0] === "raw") {
    json = false;
    process.exitCode = await raw(argv.slice(1));
    return;
  }
  const { cmd, rest, v, forceSearch } = parse(argv);
  json = !!v.json;
  headless ||= !!v.headless || !!v.stdout;
  if (v.version) return say({ version }, version);
  if (v.stdout && process.stdout.isTTY)
    throw Error("Pipe --stdout into another program or redirect it to a file.");
  const query = rest.join(" ").trim();
  const opt: Options = {
    dir: v.dir,
    browser: v.browser,
    fresh: v.fresh,
    quality: v.quality,
    subs: v.subs,
    thumbnail: v.thumbnail,
  };
  switch (cmd) {
    case "chrome":
      return say(await chromeCommand(query || "status"));
    case "cache": {
      if (query && query !== "status" && query !== "clear")
        throw Error("Use tyt cache status or tyt cache clear.");
      return say(await cacheInfo(query === "clear"));
    }
    case "examples":
      return say({ examples }, examples);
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
    case "hybrid":
      if (v.browser !== undefined || v.dir !== undefined)
        throw Error("Use tyt hybrid on PROFILE to select a fallback.");
      return hybrid(rest);
    case "browsers": {
      const start = performance.now();
      const available = browsers();
      const elapsedMs = Math.round((performance.now() - start) * 1000) / 1000;
      const preference = config().browser;
      const automatic = available.filter((name) => !name.startsWith("chrome:"));
      const hint =
        "Detection checks profile locations only. Sign-in is unverified. A session can save a failed public retry, but loading cookies can also add time.";
      return say(
        { available, preference, automatic, elapsedMs, hint },
        [
          "Session preference  " + preference,
          "Detected in " + elapsedMs + " ms",
          ...available.map((name) => "  --browser " + name),
          ...(!available.length
            ? ["  No supported profiles detected. Public mode is available."]
            : []),
          hint,
          "Use --browser NAME once or tyt config --browser fallback:NAME to remember a sign-in fallback. Auto excludes Google Chrome. Use none to turn sessions off.",
        ].join("\n"),
      );
    }
    case "login": {
      const url = "https://www.youtube.com/";
      return say(
        { url, action: sessionTip },
        "If a video requires sign-in, sign in yourself at " +
          url +
          " in a browser you choose. " +
          sessionTip,
      );
    }
    case "doctor":
    case "update": {
      const tools = await prepare(cmd === "update" || !!v.fix, true);
      say({
        version,
        bun: Bun.version,
        ffplay: playerPath(),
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
      // Upgrade only known, unmodified stock skills.
      const previous = new Set([
        "ba063d27db8e3b86c043437534840b9527b23e9c57cc03b66f986e87cfb7e33d",
        "13712d1566ae36ed30a125d0bf3ce24c9aa34e75d3c4bf4d5db5df121d557b95",
        "cdd7e43ddfcafb41e5bb14846da5a02c7f5bdc0dcf960a2f36e40d1508a0ea4e",
        "7f69d8c9708b6b661c8c4404194bde5718cd2a9fb4dc6aa7225c829d328440fb",
        "db10e58f3d711d610a3a7be5fab0cd2fdf4941c462d33b0f3c456a6ced09996b",
        "f7c674434bc8a52fbd54fd1022d82f6de6bb2cfe3a8b276e30836bc1888eaf10",
        "17791ff19d633b7d94fd0ca0fff5d6a44d0af7af0daae6e41fb99b20c0fe363a",
        "0e402bab6314856e07032ce9f184afc374ee17c5e14c3db254c6d8fc4d322190",
        "28852e5a88a408eea3896b3715f1cb5bd34ee8828135e71a2aa43718e6a3c90f",
        "6b4403b7d53f5d4427c196e18b19b5051ed68cb4adbabc7723add7554f5ddaf7",
        "76f80b0b4fb76eee136b5b0c2247735c8ea858b9ff453e8bf3c4b2285bdfe4fc",
        "564301ce8f914d34753505812ebe8562852a376ee0727047a16c2855509561d7",
      ]);
      for (const [path, text] of targets)
        if (
          existsSync(path) &&
          readFileSync(path, "utf8") !== text &&
          !(
            path.endsWith("SKILL.md") &&
            previous.has(
              new Bun.CryptoHasher("sha256")
                .update(readFileSync(path))
                .digest("hex"),
            )
          )
        )
          throw Error("Existing skill differs. Review " + path);
      for (const [path, text] of targets) atomic(path, text);
      return say({ dir }, "Installed in " + dir);
    }
    case "ui": {
      const url = serve(undefined, v.browser);
      say(
        { url },
        "Local picker  " + url + "\nOpen this link manually. Stop with Ctrl+C.",
      );
      return;
    }
  }
  if (!rest.length) throw Error("Provide a video URL or a search phrase.");
  let links = rest;
  const byQuery = forceSearch || !isLink(rest[0]);
  const nativePlay =
    cmd === "play" &&
    !v.mini &&
    !v.stdout &&
    !json &&
    !headless &&
    !v.link &&
    !v["no-open"];
  const audioPipe =
    cmd === "play" && v.stdout && ["uhq", "audio"].includes(v.quality || "");
  const playQuery =
    byQuery && (nativePlay || audioPipe) && !!v.first && !v.limit;
  if (playQuery) {
    links = [query];
  } else if (byQuery) {
    if (
      !v.pick &&
      ["get", "info", "formats", "play", "warm"].includes(cmd) &&
      !interactive()
    )
      throw Error(
        "Pass a URL or select a search result with --first or --pick.",
      );
    const results = await search(
      query,
      Number(v.limit ?? (v.first ? 1 : 6)),
      opt,
    );
    const list =
      results.map((item, i) => i + 1 + ". " + card(item)).join("\n\n") ||
      "No matching videos.";
    if (cmd === "search" || cmd === "list" || (!interactive() && !v.pick))
      return say(results, list);
    if (!results.length) throw Error("No matching videos.");
    if (!v.pick) console.log(list);
    const selection =
      v.pick ?? prompt("\nPick one or more numbers (1,3) · Enter cancels");
    if (!selection) return;
    links = choose(results.length, selection).map((i) => results[i].url);
  } else if (v.pick) throw Error("Use --first or --pick with search terms.");
  if (cmd === "info" || cmd === "formats" || cmd === "list") {
    if (links.length !== 1) throw Error("Inspect one video at a time.");
    const item = await info(links[0], opt);
    if (cmd === "formats") {
      const lines = item.formats.map((f: any) =>
        [
          String(f.id).padEnd(12),
          f.video === "none" ? "audio" : f.height + "p",
          f.ext,
          f.video === "none" ? f.audio : f.video,
          f.fps ? f.fps + "fps" : "",
          f.bitrate ? Math.round(f.bitrate) + "kb/s" : "",
          f.language,
          f.bytes ? (f.bytes / 1048576).toFixed(1) + "MiB" : "",
        ]
          .filter(Boolean)
          .join("  "),
      );
      return say(
        item.formats,
        [
          item.title,
          "Use -f ID for a source or -a for original audio.",
          ...lines,
        ].join("\n"),
      );
    }
    return say(item, card(item, true));
  }
  if (cmd === "warm") {
    if (links.length !== 1)
      throw Error("Warm one URL or selected result at a time.");
    const result = await warm(links[0], opt);
    return say(result, "Ready · " + result.title + " · " + result.quality);
  }
  if (cmd === "play") {
    if (links.length !== 1)
      throw Error("Quick Play takes one video at a time.");
    const input = playQuery ? query : video(links[0]);
    if (v.mini)
      return mini(
        input,
        {
          ...opt,
          paused: !!(json || headless || v.paused),
          preload: v.preload,
          start: Number(v.start ?? 0),
          volume: Number(v.volume ?? 70),
        },
        json,
        !!interactive(),
      );
    if (v.stdout) return pipeMedia(input, { ...opt, first: playQuery });
    if (nativePlay) {
      const audio = ["uhq", "audio"].includes(v.quality || "");
      console.error(
        audio
          ? "Starting audio · Ctrl+C to stop"
          : "Starting ffplay · Space to pause · F for fullscreen · Q to quit",
      );
      return play(
        input,
        {
          ...opt,
          first: playQuery,
          onStage: v.timings
            ? (stage) =>
                console.error(
                  "tyt · " +
                    stage +
                    " · " +
                    Math.round(performance.now()) +
                    " ms",
                )
            : undefined,
        },
        v.fullscreen,
      );
    }
    const url = serve({ input, quality: v.quality || "best" }, v.browser);
    say(
      { url },
      "Quick Play  " + url + "\nOpen this link manually. Stop with Ctrl+C.",
    );
    return;
  }
  if (!opt.quality && interactive() && byQuery && !v.pick && cmd === "quick") {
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
  if (json && !argv.includes("--stdout"))
    console.log(JSON.stringify({ error: e.message, code }));
  else
    console.error(
      "tyt · " +
        (code === "SIGN_IN_REQUIRED" && argv.includes("--stdout")
          ? code + " · "
          : "") +
        e.message,
    );
  process.exitCode = code === "SIGN_IN_REQUIRED" ? 2 : 1;
});
