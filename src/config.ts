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
export function fallbackProfile(mode: string) {
  return mode.startsWith("fallback:")
    ? mode.slice("fallback:".length)
    : undefined;
}
export function browser(name: string) {
  const fallback = fallbackProfile(name);
  if (
    !/^(none|auto|safari|(?:chrome|brave|chromium|firefox|edge|vivaldi|opera|whale)(?::[\p{L}\p{N}_. -]+)?)$/u.test(
      fallback ?? name,
    ) ||
    fallback === "auto" ||
    fallback === "none" ||
    name.includes("..")
  )
    throw Error(
      "Use none, auto, a profile from tyt browsers or fallback:PROFILE.",
    );
  return name;
}
export function config() {
  const value = read(prefs, {
    dir: join(home, "Downloads"),
    browser: "none",
    sessionOptIn: false,
  });
  if (typeof value?.dir !== "string" || typeof value.browser !== "string")
    throw Error("Invalid settings in " + prefs);
  // Earlier versions also wrote "auto" when saving just the output folder.
  // A legacy auto setting alone is not evidence of a session choice.
  const selected =
    value.browser === "auto" && value.sessionOptIn !== true
      ? "none"
      : value.browser;
  return { dir: directory(value.dir), browser: browser(selected) };
}
export function save(changes: Partial<ReturnType<typeof config>>) {
  const next = { ...config(), ...changes };
  next.dir = directory(next.dir);
  next.browser = browser(next.browser);
  const persisted =
    next.browser === "auto" ? { ...next, sessionOptIn: true } : next;
  atomic(prefs, JSON.stringify(persisted, null, 2) + "\n");
  return next;
}
// Bounded presence checks only. Never open profile contents, inspect cookies,
// launch applications or invoke a subprocess to build this list.
export function browsers(includeChrome = true) {
  const app = win
    ? process.env.LOCALAPPDATA || join(home, "AppData", "Local")
    : mac
      ? join(home, "Library", "Application Support")
      : process.env.XDG_CONFIG_HOME || join(home, ".config");
  const chrome = win
    ? "Google/Chrome/User Data"
    : mac
      ? "Google/Chrome"
      : "google-chrome";
  const chromium = [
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
  chromium.push([
    "whale",
    win ? "Naver/Naver Whale/User Data" : mac ? "Naver/Whale" : "naver-whale",
  ]);
  const available: string[] = [];
  const firefox = win
    ? join(process.env.APPDATA || home, "Mozilla", "Firefox")
    : mac
      ? join(app, "Firefox")
      : join(home, ".mozilla", "firefox");
  if (existsSync(join(firefox, "profiles.ini"))) available.push("firefox");
  for (const [name, path] of chromium) {
    if (existsSync(join(app, path, "Default")))
      available.push(name + ":Default");
  }
  const opera = win
    ? join(process.env.APPDATA || home, "Opera Software", "Opera Stable")
    : join(app, mac ? "com.operasoftware.Opera" : "opera");
  if (
    existsSync(join(opera, "Local State")) ||
    existsSync(join(opera, "Preferences"))
  )
    available.push("opera");
  if (mac && existsSync(join(home, "Library", "Safari")))
    available.push("safari");
  if (includeChrome && existsSync(join(app, chrome, "Default")))
    available.push("chrome:Default");
  return available;
}
