import { startSession, type SessionOptions } from "./session";
import { type PlaybackState, isActive } from "./controller";

function clock(n: number) {
  const seconds = Math.floor(n);
  const pad = (v: number) => String(v).padStart(2, "0");
  return (
    (seconds >= 3600 ? Math.floor(seconds / 3600) + ":" : "") +
    pad(Math.floor(seconds / 60) % 60) +
    ":" +
    pad(seconds % 60)
  );
}

export async function mini(
  input: string,
  options: SessionOptions,
  json: boolean,
  interactive: boolean,
) {
  const session = await startSession(input, options);
  const { stdin, stdout } = process;
  const draw = (s: PlaybackState) => {
    if (!interactive) return;
    const progress = Math.round((s.position / s.duration) * 18);
    const time = clock(s.position) + " / " + clock(s.duration);
    const bar =
      stdout.columns >= 62
        ? "  " + "━".repeat(progress) + "─".repeat(18 - progress)
        : "";
    const vol = s.muted ? "Muted" : s.volume + "%";
    stdout.write(
      "\r\x1b[K" + (s.error || s.status + "  " + time + bar + "  Vol " + vol),
    );
  };
  const key = (data: Buffer) => {
    const text = data
      .toString()
      .replace(/^[QJLM]$/, (key) => key.toLowerCase());
    const s = session.snapshot();
    switch (text) {
      case "\x03":
      case "q":
      case "\x1b":
        session.close();
        break;
      case " ":
        session.command({ action: isActive(s) ? "pause" : "play" });
        break;
      case "m":
        session.command({ action: "mute", value: !s.muted });
        break;
      case "\x1b[C":
      case "l":
        session.command({ action: "skip", seconds: 10 });
        break;
      case "\x1b[D":
      case "j":
        session.command({ action: "skip", seconds: -10 });
        break;
      case "\x1b[A":
      case "+":
      case "=":
        session.command({
          action: "volume",
          value: Math.min(100, s.volume + 5),
        });
        break;
      case "\x1b[B":
      case "-":
        session.command({ action: "volume", value: Math.max(0, s.volume - 5) });
        break;
      default:
        if (/^\d$/.test(text))
          session.command({
            action: "seek",
            seconds: (s.duration * Number(text)) / 10,
          });
    }
  };
  const interrupt = () => session.close();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const wasRaw = stdin.isRaw;
  try {
    if (json) console.log(JSON.stringify(session.info));
    else {
      const state = session.snapshot();
      console.log(state.title.replace(/[\r\n]/g, " ") + " · " + state.quality);
      console.log("Mini controls  " + session.info.url);
      if (interactive) {
        console.log(
          "Space play/pause · ← → 10s · ↑ ↓ volume · M mute · 0–9 jump · Q quit",
        );
        stdin.setRawMode(true);
        stdin.resume();
        stdin.on("data", key);
        session.subscribe(draw);
        draw(state);
      } else
        console.log(
          "Open the private link to control playback. Ctrl+C closes the session.",
        );
    }
    await session.closed;
  } finally {
    session.close();
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    if (interactive) {
      stdin.off("data", key);
      stdin.setRawMode(!!wasRaw);
      stdin.pause();
      stdout.write("\n");
    }
  }
}
