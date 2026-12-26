import { stream, type Options } from "./media";
import { playerPath } from "./ffplay";
export { playerPath } from "./ffplay";
import { quickPlay } from "./quick";
export function playerArgs(quality = "best", fullscreen = false) {
  const audio = quality === "uhq" || quality === "audio";
  return [
    ...(audio
      ? ["-nodisp"]
      : ["-window_title", "tyt · " + quality, ...(fullscreen ? ["-fs"] : [])]),
    "-autoexit",
    "-loglevel",
    "error",
    "-analyzeduration",
    "500000",
    "-probesize",
    "1048576",
    "-i",
    "pipe:0",
  ];
}

// Do not start the player until there is media. A failed lookup must not leave
// a black window or a process waiting for input. Closing the window aborts yt-dlp.
export async function play(
  input: string,
  options: Options = {},
  fullscreen = false,
) {
  const player = playerPath();
  if (!player)
    throw Error(
      "ffplay was not found. Install an FFmpeg build with ffplay or set TYT_FFPLAY to its executable path.",
    );
  const abort = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, abort.signal])
    : abort.signal;
  const launch = () =>
    Bun.spawn([player, ...playerArgs(options.quality, fullscreen)], {
      stdin: "pipe",
      stdout: "ignore",
      stderr: "inherit",
    });
  const state: { child?: ReturnType<typeof launch> } = {};
  let ended = false;
  let interrupted = false;
  const stop = () => {
    interrupted = true;
    abort.abort();
    if (state.child?.exitCode === null) state.child.kill();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    if (await quickPlay(player, input, { ...options, signal }, fullscreen))
      return;
    signal.throwIfAborted();
    await stream(
      input,
      async (chunk) => {
        if (!state.child) {
          state.child = launch();
          state.child.exited.then(() => {
            if (!ended) abort.abort();
          });
        }
        if (signal.aborted) throw Error("Playback stopped");
        state.child.stdin.write(chunk);
        await state.child.stdin.flush();
      },
      { ...options, signal },
    );
    const active = state.child;
    if (!active) throw Error("No playable stream was received.");
    ended = true;
    await active.stdin.end();
    if ((await active.exited) !== 0)
      throw Error("ffplay could not play the selected stream.");
  } catch (error) {
    const active = state.child;
    if (interrupted) return;
    if (
      active &&
      (abort.signal.aborted || (error as { code?: string }).code === "EPIPE")
    ) {
      if ((await active.exited) === 0) return;
      throw Error("ffplay stopped before playback finished.");
    }
    throw error;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    const active = state.child;
    if (active && active.exitCode === null) active.kill();
  }
}
