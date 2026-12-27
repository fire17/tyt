import { parseArgs } from "node:util";
import { isLink, video, format } from "./media";
import { browser } from "./config";

export const help = `tyt  ·  Search, inspect, play and save YouTube media

  tyt URL                        Save the best available video
  tyt "words"                    Pick interactively, or list when scripted
  tyt search "words" -n 5        List five matches without downloading
  tyt "words" --first            Save the top result without asking
  tyt "words" --pick 1,3         Save specific results in order
  tyt get URL [URL ...]          Save a batch
  tyt info URL                   Show title, description, cover and chapters
  tyt formats URL                List source IDs, codecs and bitrates
  tyt play URL [-q 1080p]        Play video and sound directly in ffplay
  tyt play "words" -1            Play the first result without prompting
  tyt play URL -a                Listen without a window
  tyt warm URL [-q 1080p]        Prepare a selected item without playback
  tyt warm "words" -1            Prepare the first result and return its ID
  tyt mini URL                   Mini player with a local control API
  tyt mini "words" -1 --json     Return a paused session for an app
  tyt play URL --stdout          Stream bytes into a pipe, no local player
  tyt ui                         Print a private local picker link
  tyt raw --help                 Show native yt-dlp options

Inputs & actions   Flags can go before or after the input
  -s, --search "words"           List results for the supplied search phrase
  -u, --url URL                  Specify the video explicitly
  -l, --list                     List only, no prompts or downloads
  -n, --limit N                  Show 1–25 results (default 6)
  -1, --first                    Choose the first match (downloads by default)
      --pick 1,3                 Choose one or more numbered matches
  -i, --info                     Inspect without downloading
  -F, --formats, --options       Show available formats without downloading
  -p, --play                     Play a URL or selected search result
      --mini                     Use the controllable player with play
      --start SECONDS            Start mini at this position
      --volume 0-100             Set mini volume (default 70)
      --paused                   Start mini paused (automatic in JSON mode)
      --fullscreen               Start video in fullscreen
      --timings                  Show startup stages through ffplay progress
      --link                     Return a private link instead of starting ffplay
      --stdout                   Pipe media bytes to another program
      --download                 Request a download explicitly

Files & quality
  -a, --audio                    UHQ original audio only, no conversion
      --mp3                      Convert audio to MP3
  -q, --quality QUALITY          best, mp4, 720p, 1080p, 4k, uhq, mp3 or format:ID
  -f, --format ID                Specific video or audio source ID
  -d, --dir PATH                 Override ~/Downloads for this transfer
      --subs en,fr               Save captions when available
      --thumbnail                Save the cover alongside the file

Automation & setup
      --preload                  Prepare the start of a Mini session now
      --fresh                    Refresh a search or selected source
      --headless                 Suppress prompts and terminal players
      --json                     Machine output, no interactive prompts
  -b, --browser NAME             none (default), auto, PROFILE or fallback:PROFILE
  tyt cache [status | clear]     Inspect or discard the private RAM cache
  tyt chrome setup|status|remove Optional Chrome connection on macOS and Linux
  tyt config [--dir PATH]        Show or change persistent settings
  tyt config --browser NAME      Remember a session source or none to disable
  tyt hybrid [status]            Show the saved fallback and detected profiles
  tyt hybrid on [PROFILE]        Allow one profile only on a sign-in challenge
  tyt hybrid off                 Return to public access only
  tyt browsers                   List optional profiles without reading cookies
  -b auto                        Try detected profiles except Google Chrome
  tyt login                      Print optional sign-in instructions
  tyt doctor [--fix] | update    Check helpers or refresh versions
  tyt skill install              Install or update the optional Codex skill
  tyt examples                   Show common commands
  -h, --help    -V, --version

fallback:PROFILE tries public access first and uses PROFILE only on sign-in.
Loading a session can also take time.
tyt never opens a browser for you. Stop a link server with Ctrl+C.`;

export const examples = `tyt search "design of experiments" -n 5
tyt "design of experiments" --first -q 720p
tyt "design of experiments" --pick 1,3 -a
tyt "https://www.youtube.com/watch?v=5oULEuOoRd0" -q 1080p -d ./clips
tyt -F 5oULEuOoRd0
tyt browsers
tyt hybrid status --json
tyt --info 5oULEuOoRd0 --json
tyt warm 5oULEuOoRd0
tyt play 5oULEuOoRd0
tyt play "design of experiments" -1 -q 720p
tyt play 5oULEuOoRd0 --fullscreen -q 1080p
tyt play 5oULEuOoRd0 -a
tyt mini 5oULEuOoRd0 --start 45 --volume 35
tyt mini "design of experiments" -1 -a --json
tyt get 5oULEuOoRd0 --thumbnail --subs en
tyt raw --list-formats "https://www.youtube.com/watch?v=5oULEuOoRd0"`;

export function parse(argv: string[]) {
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
      preload: { type: "boolean" },
      fresh: { type: "boolean" },
      "no-open": { type: "boolean" },
      headless: { type: "boolean" },
      stdout: { type: "boolean" },
      link: { type: "boolean" },
      mini: { type: "boolean" },
      start: { type: "string" },
      volume: { type: "string" },
      paused: { type: "boolean" },
      fullscreen: { type: "boolean" },
      timings: { type: "boolean" },
      search: { type: "boolean", short: "s" },
      url: { type: "string", short: "u" },
      list: { type: "boolean", short: "l" },
      first: { type: "boolean", short: "1" },
      info: { type: "boolean", short: "i" },
      play: { type: "boolean", short: "p" },
      formats: { type: "boolean", short: "F" },
      options: { type: "boolean" },
      download: { type: "boolean" },
      audio: { type: "boolean", short: "a" },
      "audio-only": { type: "boolean" },
      mp3: { type: "boolean" },
      format: { type: "string", short: "f" },
    },
  });
  if (v.browser !== undefined) browser(v.browser);
  const choices = [
    v.quality,
    v.audio || v["audio-only"] ? "uhq" : undefined,
    v.mp3 ? "mp3" : undefined,
    v.format !== undefined ? "format:" + v.format : undefined,
  ].filter((x) => x !== undefined);
  if (choices.length > 1)
    throw Error("Choose one of --quality, --audio, --mp3 or --format.");
  v.quality = choices[0];
  if (v.quality) {
    const value = v.quality.toLowerCase();
    const aliases: Record<string, string> = {
      "2k": "1440p",
      "4k": "2160p",
      "8k": "4320p",
    };
    v.quality = Object.hasOwn(aliases, value)
      ? aliases[value]
      : value.startsWith("format:")
        ? v.quality
        : value;
  }
  if (v.quality !== undefined) format(v.quality);
  if (v.first && v.pick !== undefined)
    throw Error("Choose either --first or --pick.");
  if (v.first) v.pick = "1";
  if (v.pick !== undefined && !/^\d+(,\s*\d+)*$/.test(v.pick))
    throw Error("Use --pick 1,3 or --first.");
  if (
    v.limit !== undefined &&
    (!Number.isInteger(+v.limit) || +v.limit < 1 || +v.limit > 25)
  )
    throw Error("Limit must be 1–25.");
  const known = [
    "help",
    "examples",
    "warm",
    "cache",
    "config",
    "browsers",
    "hybrid",
    "chrome",
    "login",
    "doctor",
    "update",
    "skill",
    "ui",
    "get",
    "download",
    "dl",
    "info",
    "play",
    "mini",
    "formats",
    "options",
    "search",
    "list",
  ];
  const rest = [...positionals];
  let cmd = !v.search && known.includes(rest[0]) ? rest.shift()! : "quick";
  if (
    v.search &&
    ["get", "play", "mini", "warm", "info", "formats"].includes(rest[0]) &&
    argv.indexOf(rest[0]) === 0
  )
    cmd = rest.shift()!;
  if (cmd === "mini") {
    v.mini = true;
    cmd = "play";
  }
  if (cmd === "dl" || cmd === "download") cmd = "get";
  if (cmd === "options") cmd = "formats";
  const forceSearch =
    !!v.search ||
    cmd === "search" ||
    (!!v.pick && rest.length === 1 && /^[\w-]{11}$/.test(rest[0]));
  if (v.url !== undefined) {
    if (rest.length || forceSearch)
      throw Error("Use --url alone or pass URLs directly.");
    rest.push(video(v.url));
  }
  const list = !!v.list || cmd === "list";
  const actions = new Set([
    ...(["get", "play", "warm", "info", "formats"].includes(cmd) ? [cmd] : []),
    ...(list ? ["list"] : []),
    ...(v.play || v.stdout || v.link || v.mini ? ["play"] : []),
    ...(v.info ? ["info"] : []),
    ...(v.formats || v.options ? ["formats"] : []),
    ...(v.download ? ["get"] : []),
  ]);
  if (actions.size > 1 || (list && v.pick))
    throw Error(
      "Choose one action. --list cannot be combined with a selection.",
    );
  const media = [
    "quick",
    "warm",
    "search",
    "list",
    "get",
    "play",
    "info",
    "formats",
  ].includes(cmd);
  if (!media && (actions.size || v.pick))
    throw Error("That action requires a video or search query.");
  if (actions.size) cmd = [...actions][0];
  if (cmd === "quick" && v.search) cmd = "search";
  if (cmd === "search" && v.pick) cmd = "get";
  if (
    v.timings &&
    (cmd !== "play" ||
      v.mini ||
      v.stdout ||
      v.link ||
      v["no-open"] ||
      v.json ||
      v.headless ||
      process.env.TYT_HEADLESS === "1")
  )
    throw Error("Use --timings with direct ffplay playback.");
  if (v.preload && !v.mini) throw Error("Use --preload with tyt mini.");
  if ((v.start !== undefined || v.volume !== undefined || v.paused) && !v.mini)
    throw Error("Use --start, --volume and --paused with tyt mini.");
  if (v.mini && (v.stdout || v.link || v.fullscreen || v["no-open"]))
    throw Error(
      "Mini uses its own output. Use --json for a paused app session.",
    );
  if (v.volume !== undefined && (!/^\d+$/.test(v.volume) || +v.volume > 100))
    throw Error("Volume must be an integer from 0 to 100.");
  if (
    v.start !== undefined &&
    (!/^\d+(?:\.\d+)?$/.test(v.start) || !Number.isFinite(+v.start))
  )
    throw Error("Use nonnegative seconds with --start.");
  if (
    v.fullscreen &&
    (cmd !== "play" ||
      v.json ||
      v.headless ||
      v.link ||
      v.stdout ||
      v["no-open"] ||
      ["uhq", "audio"].includes(v.quality || "") ||
      process.env.TYT_HEADLESS === "1")
  )
    throw Error("Use --fullscreen with direct video playback.");
  if (["play", "warm"].includes(cmd) && v.quality === "mp3")
    throw Error(
      "Use --audio to play original audio or tyt get --mp3 to convert it.",
    );
  if (v.stdout && (v.json || v.link || v["no-open"]))
    throw Error("Use --stdout without JSON or link mode.");
  if (
    v.stdout &&
    (rest.length !== 1 || forceSearch || !isLink(rest[0])) &&
    !v.pick
  )
    throw Error("Use --stdout with a single video or --first.");
  if (v.stdout && v.pick?.includes(","))
    throw Error("Stream one selection at a time.");
  if (v.help || (!rest.length && ((cmd === "quick" && !v.search) || v.options)))
    cmd = "help";
  return { cmd, rest, v, forceSearch };
}
