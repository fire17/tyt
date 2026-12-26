import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  existsSync,
  readFileSync,
  renameSync,
  writeFileSync,
  mkdirSync,
  rmSync,
} from "node:fs";
import { dirname } from "node:path";
export const home = homedir(),
  win = process.platform === "win32",
  mac = process.platform === "darwin";
export const root = resolve(
  process.env.TYT_HOME || join(home, ".local", "share", "tyt"),
);
export const prefs = join(root, "config.json");
export const binary = (name: string) =>
  join(root, "tools", name + (win ? ".exe" : ""));
export const bundle = join(root, "app", "tyt.mjs");
export const offline = () => process.env.TYT_OFFLINE === "1";
export function atomic(path: string, data: string | Uint8Array, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = path + "." + crypto.randomUUID();
  try {
    writeFileSync(tmp, data, { flag: "wx", mode });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}
export function read<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw Error("Cannot read " + path + ". Move it aside or fix its JSON.");
  }
}
export function directory(input: string) {
  if (!input?.trim() || /[\x00-\x1f]/.test(input))
    throw Error("Provide a folder path.");
  return resolve(input.replace(/^~(?=[/\\]|$)/, () => home));
}
export function browser(name: string) {
  if (
    !/^(none|auto|safari|(?:chrome|brave|chromium|firefox|edge|vivaldi|opera)(?::[\p{L}\p{N}_. -]+)?)$/u.test(
      name,
    ) ||
    name.includes("..")
  )
    throw Error(
      "Use auto, none, or a browser such as chrome:Default or firefox.",
    );
  return name;
}
export function config() {
  const value = read(prefs, { dir: join(home, "Downloads"), browser: "auto" });
  if (typeof value?.dir !== "string" || typeof value.browser !== "string")
    throw Error("Invalid settings in " + prefs);
  return { dir: directory(value.dir), browser: browser(value.browser) };
}
export function save(changes: Partial<ReturnType<typeof config>>) {
  const next = { ...config(), ...changes };
  next.dir = directory(next.dir);
  next.browser = browser(next.browser);
  atomic(prefs, JSON.stringify(next, null, 2) + "\n");
  return next;
}
export function browsers() {
  const app = win
    ? process.env.LOCALAPPDATA || join(home, "AppData", "Local")
    : mac
      ? join(home, "Library", "Application Support")
      : process.env.XDG_CONFIG_HOME || join(home, ".config");
  const chromium = [
    [
      "chrome",
      win ? "Google/Chrome/User Data" : mac ? "Google/Chrome" : "google-chrome",
    ],
    [
      "edge",
      win
        ? "Microsoft/Edge/User Data"
        : mac
          ? "Microsoft Edge"
          : "microsoft-edge",
    ],
    ["brave", "BraveSoftware/Brave-Browser" + (win ? "/User Data" : "")],
    ["chromium", win ? "Chromium/User Data" : mac ? "Chromium" : "chromium"],
    ["vivaldi", win ? "Vivaldi/User Data" : mac ? "Vivaldi" : "vivaldi"],
  ];
  const available = chromium
    .filter(([, path]) => existsSync(join(app, path, "Default")))
    .map(([name]) => name + ":Default");
  const firefox = win
    ? join(process.env.APPDATA || home, "Mozilla", "Firefox")
    : mac
      ? join(app, "Firefox")
      : join(home, ".mozilla", "firefox");
  if (existsSync(join(firefox, "profiles.ini"))) available.push("firefox");
  if (mac && existsSync(join(home, "Library", "Safari")))
    available.push("safari");
  return available;
}
export function openUrl(url: string, profile = "auto") {
  const chrome =
    profile === "chrome:Default" ||
    profile === "chrome" ||
    (profile === "auto" && browsers()[0] === "chrome:Default");
  const path = win
    ? join(
        process.env.PROGRAMFILES || "C:\\Program Files",
        "Google",
        "Chrome",
        "Application",
        "chrome.exe",
      )
    : mac
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : Bun.which("google-chrome");
  const args =
    chrome && path && existsSync(path)
      ? [path, "--profile-directory=Default", url]
      : win
        ? ["rundll32.exe", "url.dll,FileProtocolHandler", url]
        : [mac ? "open" : "xdg-open", url];
  try {
    Bun.spawn(args, {
      stdout: "ignore",
      stderr: "ignore",
      stdin: "ignore",
    }).unref();
  } catch {}
}
