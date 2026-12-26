// Keep ffplay diagnostics private. Emit one playing event only after
// two increasing clock readings. Launch and buffering are separate events.
export type Stage =
  | "chrome"
  | "chrome-miss"
  | "bun"
  | "yt-dlp"
  | "cached"
  | "selected"
  | "resolved"
  | "buffered"
  | "fallback"
  | "playing";
export type Mark = (stage: Stage) => void;

export function clockReader(mark: Mark) {
  let previous: number | undefined;
  let pending = "";
  let done = false;
  return (text: string) => {
    if (done) return;
    const lines = (pending + text).split(/[\r\n]/);
    pending = lines.pop()!.slice(-256);
    for (const line of lines) {
      const match = /^\s*(\d+\.\d+)\s+(?:A-V|M-A|M-V):/.exec(line);
      if (!match) continue;
      const current = Number(match[1]);
      if (previous !== undefined && current > previous) {
        done = true;
        mark("playing");
        return;
      }
      previous = current;
    }
  };
}

export function logArgs(timed: boolean) {
  return timed ? ["-loglevel", "info", "-stats"] : ["-loglevel", "error"];
}
