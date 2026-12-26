// Pure transport model. Only the decoder may advance the playback clock.
export type Command =
  | { action: "play" | "pause" | "toggle" | "stop" | "close" }
  | { action: "seek" | "skip"; seconds: number }
  | { action: "volume"; value: number }
  | { action: "mute"; value: boolean };
export type PlaybackState = {
  id: string;
  title: string;
  channel: string;
  thumbnail: string;
  quality: string;
  formatId: string;
  audioOnly: boolean;
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  status: "paused" | "buffering" | "playing" | "ended" | "error" | "closed";
  error: string | null;
};
export type SessionInfo = {
  baseUrl: string;
  token: string;
  url: string;
  state: PlaybackState;
};
export function parseCommand(data: unknown): Command {
  if (!data || typeof data !== "object")
    throw Error("Expected a command object.");
  const { action, seconds, value } = data as Record<string, unknown>;
  switch (action) {
    case "play":
    case "pause":
    case "toggle":
    case "stop":
    case "close":
      return { action };
    case "seek":
    case "skip":
      if (typeof seconds !== "number" || !Number.isFinite(seconds))
        throw Error("Provide seconds as a finite number.");
      return { action, seconds };
    case "volume":
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > 100
      )
        throw Error("Volume must be an integer from 0 to 100.");
      return { action, value };
    case "mute":
      if (typeof value !== "boolean")
        throw Error("Mute takes a boolean value.");
      return { action, value };
    default:
      throw Error("Unknown player action.");
  }
}
export function isActive(state: PlaybackState) {
  return state.status === "playing" || state.status === "buffering";
}
export function transition(
  state: PlaybackState,
  input: unknown,
): PlaybackState {
  const cmd = parseCommand(input);
  if (state.status === "closed") throw Error("Session closed.");
  const active = isActive(state);
  const next = { ...state, error: null };
  switch (cmd.action) {
    case "close":
      return { ...next, status: "closed" };
    case "stop":
      return { ...next, position: 0, status: "paused" };
    case "pause":
      return active ? { ...next, status: "paused" } : state;
    case "toggle":
      if (active) return { ...next, status: "paused" };
    // fall through
    case "play":
      if (active) return state;
      return {
        ...next,
        status: "buffering",
        position: state.position >= state.duration ? 0 : state.position,
      };
    case "seek":
    case "skip": {
      const target =
        cmd.action === "seek" ? cmd.seconds : state.position + cmd.seconds;
      const position = Math.min(state.duration, Math.max(0, target));
      if (position === state.position) return state;
      return {
        ...next,
        position,
        status:
          position === state.duration
            ? "ended"
            : active
              ? "buffering"
              : "paused",
      };
    }
    case "volume":
      if (cmd.value === state.volume && !state.muted) return state;
      next.volume = cmd.value;
      next.muted = false;
      break;
    case "mute":
      if (cmd.value === state.muted) return state;
      next.muted = cmd.value;
      break;
  }
  return {
    ...state,
    volume: next.volume,
    muted: next.muted,
    status: active ? "buffering" : state.status,
  };
}

// Also usable from Node and browser clients with fetch. No Bun runtime calls.
export function connectPlayer({
  baseUrl,
  token,
}: Pick<SessionInfo, "baseUrl" | "token">) {
  const headers = { Authorization: "Bearer " + token };
  const request = async (command?: Command) => {
    const response = await fetch(
      baseUrl + (command ? "/v1/control" : "/v1/state"),
      {
        headers: { ...headers, "Content-Type": "application/json" },
        method: command ? "POST" : "GET",
        body: command ? JSON.stringify(command) : undefined,
        redirect: "error",
      },
    );
    if (!response.ok)
      throw Error("Player request failed (" + response.status + ")");
    return (await response.json()) as PlaybackState;
  };
  return {
    state: () => request(),
    command: (cmd: Command) => request(cmd),
    play: () => request({ action: "play" }),
    pause: () => request({ action: "pause" }),
    seek: (seconds: number) => request({ action: "seek", seconds }),
    skip: (seconds: number) => request({ action: "skip", seconds }),
    volume: (value: number) => request({ action: "volume", value }),
    mute: (value: boolean) => request({ action: "mute", value }),
    stop: () => request({ action: "stop" }),
    close: () => request({ action: "close" }),
    async *events(signal?: AbortSignal) {
      const response = await fetch(baseUrl + "/v1/events", {
        headers,
        signal,
        redirect: "error",
      });
      if (!response.ok || !response.body)
        throw Error("Player events unavailable.");
      const decode = new TextDecoder();
      let pending = "";
      for await (const chunk of response.body) {
        pending += decode.decode(chunk, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop()!;
        for (const line of lines)
          if (line.startsWith("data: "))
            yield JSON.parse(line.slice(6)) as PlaybackState;
      }
    },
  };
}
