import { dirname, join } from "node:path";
import { binary, mac, win } from "./config";

export function playerPath() {
  if (process.env.TYT_FFPLAY) return Bun.which(process.env.TYT_FFPLAY);
  const ffmpeg = Bun.which("ffmpeg");
  const candidates = [
    "ffplay",
    binary("ffplay"),
    ...(ffmpeg ? [join(dirname(ffmpeg), win ? "ffplay.exe" : "ffplay")] : []),
    ...(mac ? ["/opt/homebrew/bin/ffplay", "/usr/local/bin/ffplay"] : []),
  ];
  for (const path of candidates) {
    const found = Bun.which(path);
    if (found) return found;
  }
  return null;
}
