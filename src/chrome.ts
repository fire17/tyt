// Optional native messaging transport. Chrome makes its own authenticated GET.
// No browser database access, login exports, open TCP ports or browser launcher.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  realpathSync,
} from "node:fs";
import { join } from "node:path";
import { home, root, mac, win, atomic } from "./config";
import manifest from "../chrome/manifest.json";
import worker from "../chrome/worker.js" with { type: "text" };
import { publicTracks } from "./public";

const extensionId = new Bun.CryptoHasher("sha256")
  .update(Buffer.from(manifest.key, "base64"))
  .digest("hex")
  .slice(0, 32)
  .replace(/./g, (x) => "abcdefghijklmnop"[parseInt(x, 16)]);
export const chromeOrigin = "chrome-extension://" + extensionId + "/";
const host = "io.akeyo.tyt";
const folder = join(root, "chrome");
const extension = join(folder, "extension");
const socket = join(folder, "play.sock");
const hostFile = join(
  mac
    ? join(home, "Library/Application Support/Google/Chrome")
    : join(
        process.env.XDG_CONFIG_HOME || join(home, ".config"),
        "google-chrome",
      ),
  "NativeMessagingHosts",
  host + ".json",
);

function privateFolder() {
  const st = lstatSync(folder);
  return (
    st.isDirectory() && st.uid === process.getuid!() && (st.mode & 0o077) === 0
  );
}
function registered() {
  if (win || !existsSync(hostFile) || !existsSync(folder)) return false;
  try {
    const info = JSON.parse(readFileSync(hostFile, "utf8"));
    return (
      privateFolder() &&
      info.name === host &&
      info.type === "stdio" &&
      info.allowed_origins?.length === 1 &&
      info.allowed_origins[0] === chromeOrigin &&
      info.description === "tyt YouTube playback"
    );
  } catch {
    return false;
  }
}
export function chromeAvailable() {
  return !win && existsSync(socket) && registered();
}

async function send(path: string, signal?: AbortSignal) {
  try {
    const timeout = AbortSignal.timeout(path === "status" ? 250 : 1550);
    const response = await fetch("http://localhost/" + path, {
      unix: socket,
      method: "POST",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (response.status === 200) return await response.json();
    await response.body?.cancel();
    return response.status === 204 ? null : undefined;
  } catch {
    signal?.throwIfAborted();
  }
}

export async function chromeCommand(action = "status") {
  if (win || !["darwin", "linux"].includes(process.platform))
    throw Error(
      "The optional Chrome connection requires macOS or Linux. Regular browser playback is unchanged.",
    );
  if (action === "setup") {
    if (!Bun.main.includes("$bunfs"))
      throw Error("Use the installed native tyt executable for chrome setup.");
    if (
      Buffer.byteLength(socket) >= 103 ||
      root !== join(home, ".local/share/tyt")
    )
      throw Error(
        "Chrome setup needs the default tyt directory and a socket path under 103 bytes.",
      );
    if (existsSync(hostFile) && !registered())
      throw Error("An unrelated native host registration already exists.");
    mkdirSync(folder, { mode: 0o700, recursive: true });
    if (!privateFolder()) throw Error("Chrome needs a private tyt directory.");
    if (existsSync(extension) && !lstatSync(extension).isDirectory())
      throw Error("Invalid extension directory.");
    atomic(join(extension, "manifest.json"), JSON.stringify(manifest, null, 2));
    atomic(join(extension, "worker.js"), worker);
    atomic(
      hostFile,
      JSON.stringify(
        {
          name: host,
          description: "tyt YouTube playback",
          type: "stdio",
          path: realpathSync(process.execPath),
          allowed_origins: [chromeOrigin],
        },
        null,
        2,
      ),
    );
  } else if (action === "remove") {
    if (registered()) {
      unlinkSync(hostFile);
      if (existsSync(socket))
        await send("stop", AbortSignal.timeout(350)).catch(() => {});
    }
  } else if (action !== "status")
    throw Error("Use tyt chrome setup, status or remove.");
  const connected = chromeAvailable() && (await send("status"))?.ready === true;
  return {
    registered: registered(),
    connected,
    extension,
    ...(action === "setup"
      ? {
          next: "Load this folder once with Load unpacked in chrome://extensions in a single profile. Click the tyt extension to reconnect.",
        }
      : action === "remove"
        ? { next: "Remove the tyt extension in Chrome if installed." }
        : {}),
  };
}

// A transport failure means we can still try the public page. A valid
// signed-in page with no complete selection goes straight to the fallback.
export async function chromeVideo(
  id: string,
  quality: string,
  signal?: AbortSignal,
) {
  if (!/^[\w-]{11}$/.test(id) || !chromeAvailable()) return;
  const player = await send("video/" + id, signal);
  if (player === undefined) return;
  return { raw: publicTracks(player, id, quality) };
}

export class NativeFrames {
  private pending = Buffer.alloc(0);
  push(chunk: Uint8Array, receive: (msg: any) => void) {
    this.pending = Buffer.concat([this.pending, chunk]);
    while (this.pending.length >= 4) {
      const size = this.pending.readUInt32LE(0);
      if (!size || size > 512 * 1024) throw Error("Invalid native message.");
      if (this.pending.length < size + 4) return;
      const msg = JSON.parse(this.pending.toString("utf8", 4, 4 + size));
      this.pending = this.pending.subarray(size + 4);
      receive(msg);
    }
  }
}

export async function serveChrome() {
  if (!registered() || process.stdin.isTTY) return;
  if (existsSync(socket)) {
    if ((await send("status"))?.ready || !lstatSync(socket).isSocket()) return;
    unlinkSync(socket);
  }
  let seq = 0;
  const pending = new Map<number, (data?: unknown) => void>();
  const server = Bun.serve({
    unix: socket,
    maxRequestBodySize: 1,
    async fetch(req) {
      if (
        req.method !== "POST" ||
        req.headers.get("host") !== "localhost" ||
        req.headers.has("origin") ||
        req.headers.has("sec-fetch-site")
      )
        return new Response(null, { status: 403 });
      const path = new URL(req.url).pathname;
      if (!registered()) {
        setTimeout(() => process.exit(0), 25);
        return new Response(null, { status: 204 });
      }
      if (path === "/status") return Response.json({ ready: true });
      const id = /^\/video\/([\w-]{11})$/.exec(path)?.[1];
      if (!id || pending.size >= 4) return new Response(null, { status: 400 });
      const request = ++seq;
      const answer = new Promise<unknown>((resolve) =>
        pending.set(request, resolve),
      );
      const bytes = Buffer.from(JSON.stringify({ request, id }));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(bytes.length);
      const expire = () => pending.get(request)?.();
      const timer = setTimeout(expire, 1500);
      req.signal.addEventListener("abort", expire, { once: true });
      try {
        process.stdout.write(Buffer.concat([header, bytes]));
        const player = await answer;
        return player
          ? Response.json(player)
          : new Response(null, { status: 204 });
      } finally {
        clearTimeout(timer);
        pending.delete(request);
        req.signal.removeEventListener("abort", expire);
      }
    },
  });
  const frames = new NativeFrames();
  try {
    for await (const chunk of process.stdin) {
      frames.push(chunk, (msg) => pending.get(msg?.request)?.(msg?.player));
    }
  } finally {
    for (const expire of pending.values()) expire();
    server.stop(true);
  }
}
