import { expect, test } from "bun:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  copyFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { publicList } from "../src/first";

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "tyt-anonymous-"));
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: root,
    TYT_HOME: root,
    LOCALAPPDATA: root,
    APPDATA: root,
    XDG_CONFIG_HOME: root,
    TYT_CACHE: "0",
    TYT_OFFLINE: "1",
  };
  const cli = (...args: string[]) => {
    const r = Bun.spawnSync(
      [process.execPath, "src/cli.ts", ...args, "--json"],
      { env, timeout: 5000 },
    );
    return { code: r.exitCode, out: JSON.parse(r.stdout.toString()) };
  };
  return {
    root,
    env,
    cli,
    cleanup: () => rmSync(root, { force: true, recursive: true }),
  };
}

test("new and legacy implicit auto settings need opt-in, explicit choices persist", () => {
  const { root, cli, cleanup } = sandbox();
  try {
    expect(cli("config").out.browser).toBe("none");
    expect(cli("config", "--dir", root).out.browser).toBe("none");
    writeFileSync(
      join(root, "config.json"),
      JSON.stringify({ dir: root, browser: "auto" }),
    );
    expect(cli("config").out.browser).toBe("none");
    expect(cli("config").out.dir).toBe(root);
    expect(cli("config", "--browser", "auto").out.browser).toBe("auto");
    expect(cli("config", "--dir", root).out.browser).toBe("auto");
    expect(cli("config", "--browser", "firefox").out.browser).toBe("firefox");
    expect(cli("config").out.browser).toBe("firefox");
    const fallback = "fallback:chrome:Default";
    expect(cli("config", "--browser", fallback).out.browser).toBe(fallback);
    for (const invalid of [
      "",
      "none",
      "auto",
      "fallback:firefox",
      "chrome:../X",
    ]) {
      expect(cli("config", "--browser", "fallback:" + invalid).code).toBe(1);
    }
    expect(cli("config").out.browser).toBe(fallback);
    expect(cli("config", "--browser", "none").out.browser).toBe("none");
  } finally {
    cleanup();
  }
}, 15000);

test.skipIf(process.platform === "win32")(
  "listing is local and public playback never reads a remembered profile",
  () => {
    const { root, cli, cleanup } = sandbox();
    try {
      const tools = join(root, "tools");
      const seen = join(root, "calls");
      mkdirSync(tools);
      const stub = `#!/usr/bin/env bun
import {appendFileSync} from "node:fs";
const args=process.argv.slice(2);
if(args.includes("--version")||args.includes("-version")) console.log("2026.12.12")
else{
 const i=args.indexOf("--cookies-from-browser");
 appendFileSync(process.env.TYT_HOME+"/calls",JSON.stringify([args.includes("--ignore-config"),i===-1?"none":args[i+1]])+"\\n");
 if(i===-1){console.error("ERROR: Sign in");process.exit(1)}
 console.log(JSON.stringify({id:"Abc_-012345",title:"test",formats:[]}))
}`;
      for (const name of ["yt-dlp", "node", "ffmpeg", "ffprobe"])
        writeFileSync(join(tools, name), stub, { mode: 0o755 });
      expect(cli("browsers").out.available).toEqual([]);
      const app =
        process.platform === "darwin"
          ? join(root, "Library/Application Support")
          : root;
      mkdirSync(
        join(
          app,
          process.platform === "darwin" ? "Google/Chrome" : "google-chrome",
          "Default",
        ),
        { recursive: true },
      );
      writeFileSync(
        join(root, "last-browser.json"),
        JSON.stringify({ name: "chrome:Default" }),
      );
      const profile =
        process.platform === "darwin"
          ? join(app, "Firefox")
          : join(root, ".mozilla/firefox");
      mkdirSync(profile, { recursive: true });
      writeFileSync(join(profile, "profiles.ini"), "");
      const list = cli("browsers").out;
      expect(list.available).toEqual(["firefox", "chrome:Default"]);
      expect(list.automatic).toEqual(["firefox"]);
      expect(list.preference).toBe("none");
      expect(list.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(existsSync(seen)).toBeFalse();
      const blocked = cli("info", "Abc_-012345");
      expect(blocked.code).toBe(2);
      expect(blocked.out.code).toBe("SIGN_IN_REQUIRED");
      expect(blocked.out.error).toContain("tyt browsers");
      expect(cli("info", "Abc_-012345", "--browser", "auto").code).toBe(0);
      expect(cli("config").out.browser).toBe("none");
      expect(cli("info", "Abc_-012345", "--browser", "firefox").code).toBe(0);
      expect(
        cli("info", "Abc_-012345", "--browser", "fallback:chrome:Default").code,
      ).toBe(0);
      expect(
        readFileSync(seen, "utf8")
          .trim()
          .split("\n")
          .map((x) => JSON.parse(x)),
      ).toEqual([
        [true, "none"],
        [true, "firefox"],
        [true, "firefox"],
        [true, "none"],
        [true, "chrome:Default"],
      ]);
    } finally {
      cleanup();
    }
  },
  15000,
);

test("public lists contain ordinary videos and reject ambiguous or truncated results", async () => {
  const original = globalThis.fetch;
  const video = (videoId: string) => ({
    videoRenderer: {
      videoId,
      title: { runs: [{ text: "Test " }, { text: "video" }] },
      ownerText: { runs: [{ text: "Presenter" }] },
      lengthText: { simpleText: "1:23:45" },
      viewCountText: { simpleText: "12,345 views" },
      thumbnail: { thumbnails: [{ url: "https://outside.invalid/title" }] },
      detailedMetadataSnippets: [
        { snippetText: { runs: [{ text: "Summary" }] } },
      ],
      trackingParams: "discard",
    },
  });
  const rows = [
    { adSlotRenderer: {} },
    video("Abc_-012345"),
    { gridShelfViewModel: {} },
    video("Abc_-012346"),
  ];
  const primaryContents = {
    sectionListRenderer: {
      contents: [{ itemSectionRenderer: { contents: rows } }],
    },
  };
  const data = {
    contents: { twoColumnSearchResultsRenderer: { primaryContents } },
  };
  let credentials: RequestCredentials | undefined;
  globalThis.fetch = Object.assign(
    async (_url: unknown, init?: RequestInit) => {
      credentials = init?.credentials;
      return new Response(
        "var ytInitialData = " + JSON.stringify(data) + ";</script>",
        { headers: { "content-type": "text/html" } },
      );
    },
    { preconnect: original.preconnect },
  ) as typeof fetch;
  try {
    const items = await publicList("test", 2);
    expect(credentials).toBe("omit");
    expect(items?.map((v) => v.id)).toEqual(["Abc_-012345", "Abc_-012346"]);
    expect(items?.[0]).toMatchObject({
      title: "Test video",
      duration: 5025,
      view_count: 12345,
      description: "Summary",
      channel: "Presenter",
    });
    expect(JSON.stringify(items)).not.toContain("outside.invalid");
    expect(JSON.stringify(items)).not.toContain("discard");
    expect(await publicList("test", 3)).toBeUndefined();
    rows.unshift({} as any);
    expect(await publicList("test", 1)).toBeUndefined();
  } finally {
    globalThis.fetch = original;
  }
});

test("hybrid setup pins one detected profile on this OS and never switches behind the user's back", () => {
  const { root, cli, cleanup } = sandbox();
  try {
    const mac = process.platform === "darwin",
      win = process.platform === "win32";
    expect(cli("hybrid", "status").out).toMatchObject({
      enabled: false,
      profile: null,
      available: [],
    });
    expect(cli("hybrid", "on").code).toBe(1);
    expect(cli("config").out.browser).toBe("none");
    const app = mac ? join(root, "Library", "Application Support") : root;
    const firefox = win
      ? join(root, "Mozilla", "Firefox")
      : mac
        ? join(app, "Firefox")
        : join(root, ".mozilla", "firefox");
    mkdirSync(firefox, { recursive: true });
    writeFileSync(join(firefox, "profiles.ini"), "");
    expect(cli("hybrid", "on").out).toMatchObject({
      enabled: true,
      profile: "firefox",
      detected: true,
    });
    const chrome = win
      ? "Google/Chrome/User Data"
      : mac
        ? "Google/Chrome"
        : "google-chrome";
    mkdirSync(join(app, chrome, "Default"), { recursive: true });
    expect(cli("hybrid", "on").out.profile).toBe("firefox");
    rmSync(firefox, { recursive: true });
    expect(cli("hybrid").out).toMatchObject({
      enabled: true,
      profile: "firefox",
      detected: false,
    });
    expect(cli("hybrid", "on").code).toBe(1);
    expect(cli("config").out.browser).toBe("fallback:firefox");
    mkdirSync(firefox, { recursive: true });
    writeFileSync(join(firefox, "profiles.ini"), "");
    expect(cli("hybrid", "off").out.enabled).toBeFalse();
    expect(cli("hybrid", "on").code).toBe(1);
    for (const invalid of [
      "auto",
      "none",
      "../chrome",
      "fallback:firefox",
      "unknown",
    ])
      expect(cli("hybrid", "on", invalid).code).toBe(1);
    expect(cli("config").out.browser).toBe("none");
    expect(cli("hybrid", "on", "chrome:Default").out.profile).toBe(
      "chrome:Default",
    );
    expect(cli("config", "--dir", root).out.browser).toBe(
      "fallback:chrome:Default",
    );
    expect(cli("hybrid", "off").out.preference).toBe("none");
    expect(existsSync(join(root, "tools"))).toBeFalse();
  } finally {
    cleanup();
  }
}, 30000);

test("a hybrid replay skips duplicate extraction, respects --fresh and keeps public and other profiles isolated", () => {
  const { root, cleanup, env } = sandbox();
  try {
    const tools = join(root, "tools");
    mkdirSync(tools);
    const stub =
      "#!/usr/bin/env bun\n" +
      [
        'import {appendFileSync} from "node:fs";',
        "const args=process.argv.slice(2);",
        'if(args.includes("--version")){console.log("2026.12.12");process.exit(0)}',
        'if(!args.includes("--ignore-config"))process.exit(3);',
        'const i=args.indexOf("--cookies-from-browser");',
        'const name=i<0?"public":args[i+1];',
        'appendFileSync(process.env.TYT_HOME+"/attempts",name+"\\n");',
        'if(name!=="firefox"){console.error("ERROR: Sign in");process.exit(1)}',
        'console.log(JSON.stringify({id:"Abc_-012345",duration:20,formats:[{format_id:"251",protocol:"https",vcodec:"none",acodec:"opus",url:"https://example.googlevideo.com/videoplayback?itag=251"}]}))',
      ].join("\n");
    if (process.platform === "win32") {
      const source = join(root, "stub.ts");
      writeFileSync(source, stub);
      const dest = join(tools, "yt-dlp.exe");
      const build = Bun.spawnSync(
        [process.execPath, "build", "--compile", source, "--outfile", dest],
        { timeout: 30000 },
      );
      expect(build.exitCode).toBe(0);
      copyFileSync(dest, join(tools, "node.exe"));
    } else
      for (const name of ["yt-dlp", "node"])
        writeFileSync(join(tools, name), stub, { mode: 0o755 });
    const child = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        [
          'import {playbackVideo,playbackHit} from "./src/media";',
          'const opt={browser:"fallback:firefox",quality:"uhq"},url="https://www.youtube.com/watch?v=Abc_-012345";',
          "await playbackVideo(url,opt);await playbackVideo(url,opt);",
          'for(const browser of ["none","fallback:chrome:Default","firefox"])if(await playbackHit(url,{...opt,browser}))throw Error("wrong cache scope");',
          "await playbackVideo(url,{...opt,fresh:true});",
        ].join("\n"),
      ],
      { env: { ...env, TYT_CACHE: "1" }, timeout: 15000 },
    );
    expect(child.stderr.toString()).toBe("");
    expect(child.exitCode).toBe(0);
    expect(readFileSync(join(root, "attempts"), "utf8")).toBe(
      "public\nfirefox\npublic\nfirefox\n",
    );
  } finally {
    cleanup();
  }
}, 60000);
