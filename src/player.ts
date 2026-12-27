import { clockReader, logArgs, type Mark } from "./playtime";
import { extractorStream, firstForPlayer, video, type Options } from "./media";
import { playerPath } from "./ffplay";
export { playerPath } from "./ffplay";
import { quickPlay } from "./quick";
export function playerArgs(
  quality = "best",
  fullscreen = false,
  timed = false,
) {
  const audio = quality === "uhq" || quality === "audio";
  return [
    ...(audio
      ? ["-nodisp"]
      : ["-window_title", "tyt · " + quality, ...(fullscreen ? ["-fs"] : [])]),
    "-autoexit",
    ...logArgs(timed),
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
  options: Options & { first?: boolean; onStage?: Mark } = {},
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
  const mark = options.onStage;
  const launch = () =>
    Bun.spawn([player, ...playerArgs(options.quality, fullscreen, !!mark)], {
      stdin: "pipe",
      stdout: "ignore",
      stderr: mark ? "pipe" : "inherit",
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
    const request = { ...options, signal };
    const target = options.first
      ? await firstForPlayer(input, request)
      : { url: video(input) };
    mark?.("selected");
    if (await quickPlay(player, target, request, fullscreen, mark)) return;
    signal.throwIfAborted();
    mark?.("fallback");
    await extractorStream(
      target.url,
      async (chunk) => {
        if (!state.child) {
          state.child = launch();
          const errors = state.child.stderr;
          if (mark && errors && typeof errors !== "number") {
            mark("buffered");
            const clock = clockReader(mark);
            const decoder = new TextDecoder();
            void errors
              .pipeTo(
                new WritableStream({
                  write(bytes) {
                    clock(decoder.decode(bytes, { stream: true }));
                  },
                }),
              )
              .catch(() => {});
          }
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
