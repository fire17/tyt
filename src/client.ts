// The public, promise-based Bun API. Transfer options are identical to the CLI.
export {
  search,
  info,
  download,
  stream,
  type Options,
  type Video,
} from "./media";
export { config, save as configure, browsers } from "./config";
export { prepare as doctor, version } from "./tools";

export { play } from "./player";
export { startSession, type SessionOptions } from "./session";
export {
  connectPlayer,
  type SessionInfo,
  type Command,
  type PlaybackState,
} from "./controller";
export { warm } from "./quick";
