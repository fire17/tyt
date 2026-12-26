import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { atomic, root, win } from "./config";

// A short-lived, per-user RAM cache. The worker only stores bounded opaque
// byte strings. It cannot run commands, fetch URLs or choose filesystem paths.
const folder = join(root, "runtime");
const address = join(folder, "ram-v1.json");
const maxBytes = 32 * 1024 * 1024,
  maxItem = 2 * 1024 * 1024,
  lifetime = 600_000;
const enabled = () => process.env.TYT_CACHE !== "0";
type Row = { data: Uint8Array; until: number };
export class MemoryStore {
  private entries = new Map<string, Row>();
  private bytes = 0;
  private remove(key: string) {
    const item = this.entries.get(key);
    if (item) {
      this.bytes -= item.data.byteLength;
      this.entries.delete(key);
    }
  }
  expire() {
    const now = Date.now();
    for (const [key, row] of this.entries)
      if (row.until <= now) this.remove(key);
  }
  get(key: string) {
    const row = this.entries.get(key);
    if (!row) return;
    this.entries.delete(key);
    if (row.until <= Date.now()) {
      this.bytes -= row.data.byteLength;
      return;
    }
    this.entries.set(key, row);
    return row.data;
  }
  set(key: string, data: Uint8Array, ttl: number) {
    if (data.byteLength > maxItem || !Number.isFinite(ttl) || ttl <= 0)
      return false;
    this.remove(key);
    this.expire();
    while (this.bytes + data.byteLength > maxBytes || this.entries.size >= 256)
      this.remove(this.entries.keys().next().value!);
    this.entries.set(key, {
      data,
      until: Date.now() + Math.min(ttl, lifetime),
    });
    this.bytes += data.byteLength;
    return true;
  }
  stats() {
    this.expire();
    return { entries: this.entries.size, bytes: this.bytes };
  }
}
type Endpoint = { token: string; port: number };
function descriptor(): Endpoint | undefined {
  try {
    if (!existsSync(address)) return;
    const d = JSON.parse(readFileSync(address, "utf8"));
    if (
      !Number.isInteger(d.port) ||
      d.port < 1 ||
      d.port > 65535 ||
      !/^[\da-f-]{36}$/.test(d.token)
    )
      return;
    return d;
  } catch {}
}
function privateFolder() {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const meta = statSync(folder);
  if (!win && ((meta.mode & 0o077) !== 0 || meta.uid !== process.getuid!()))
    throw Error("Cache requires a private runtime directory.");
}
const local = new MemoryStore();
export function serveCache() {
  privateFolder();
  const token = crypto.randomUUID();
  let touched = Date.now();
  const stop = () => {
    if (descriptor()?.token === token) rmSync(address, { force: true });
    clearInterval(expiry);
    server.stop(true);
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: maxItem,
    async fetch(req, s) {
      if (
        req.headers.get("host") !== "127.0.0.1:" + s.port ||
        req.headers.has("origin") ||
        req.headers.has("sec-fetch-site") ||
        req.headers.get("authorization") !== "Bearer " + token
      )
        return new Response(null, { status: 403 });
      touched = Date.now();
      const key = new URL(req.url).pathname.slice(1);
      if (req.method === "GET" && key === "status")
        return Response.json(local.stats());
      if (req.method === "POST" && key === "clear") {
        if (descriptor()?.token === token) rmSync(address, { force: true });
        setTimeout(stop, 35);
        return Response.json({ cleared: true });
      }
      if (!/^[0-9a-f]{64}$/.test(key))
        return new Response(null, { status: 400 });
      if (req.method === "POST") {
        const ok = local.set(
          key,
          new Uint8Array(await req.arrayBuffer()),
          Number(req.headers.get("x-ttl")),
        );
        return new Response(null, { status: ok ? 204 : 400 });
      }
      const value = local.get(key);
      return value
        ? new Response(new Uint8Array(value), {
            headers: { "cache-control": "no-store" },
          })
        : new Response(null, { status: 404 });
    },
  });
  const expiry = setInterval(() => {
    local.expire();
    if (Date.now() - touched >= lifetime || descriptor()?.token !== token)
      stop();
  }, 5000);
  process.once("SIGTERM", stop);
  atomic(address, JSON.stringify({ port: server.port, token }));
}
let shared = false;
export function shareCache() {
  shared = true;
}
let opening: Promise<Endpoint | undefined> | undefined;
async function open() {
  if (opening) return opening;
  opening = (async () => {
    privateFolder();
    const native = Bun.main.includes("$bunfs");
    const cmd = [process.execPath, ...(native ? [] : [Bun.main]), "__ram"];
    // Do not inherit browser, proxy, API or other application credentials.
    const proc = Bun.spawn(cmd, {
      cwd: folder,
      env: {
        TYT_HOME: root,
        TYT_RAM_WORKER: "1",
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        USERPROFILE: process.env.USERPROFILE,
        SystemRoot: process.env.SystemRoot,
      },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      detached: true,
    });
    proc.unref();
    for (let n = 0; n < 45; n++) {
      await Bun.sleep(8);
      const fresh = descriptor();
      if (fresh) return fresh;
      if (proc.exitCode !== null) break;
    }
  })().finally(() => {
    opening = undefined;
  });
  return opening;
}
async function call(key: string, data?: Uint8Array, ttl = 0) {
  const invoke = async (d: Endpoint) =>
    fetch("http://127.0.0.1:" + d.port + "/" + key, {
      method: data ? "POST" : "GET",
      body: data ? new Uint8Array(data) : undefined,
      headers: { Authorization: "Bearer " + d.token, "x-ttl": String(ttl) },
      redirect: "error",
      proxy: "",
      signal: AbortSignal.timeout(300),
    });
  try {
    const d = descriptor();
    if (d) {
      try {
        return await invoke(d);
      } catch {
        if (descriptor()?.token === d.token) rmSync(address, { force: true });
      }
    }
    if (!data || key === "clear") return;
    const next = await open();
    if (next) return await invoke(next);
  } catch {}
}
export function cacheKey(...keys: string[]) {
  return new Bun.CryptoHasher("sha256")
    .update(JSON.stringify(keys))
    .digest("hex");
}
export async function cached(key: string) {
  if (!enabled()) return;
  if (!shared) return local.get(key);
  const response = await call(key);
  if (response?.ok)
    try {
      return new Uint8Array(await response.arrayBuffer());
    } catch {}
}
export async function remember(key: string, data: Uint8Array, ttl = lifetime) {
  if (!enabled() || data.byteLength > maxItem) return false;
  if (!shared) return local.set(key, data, ttl);
  return !!(await call(key, data, ttl))?.ok;
}
export async function cacheInfo(clear = false) {
  const res = clear
    ? await call("clear", new Uint8Array())
    : await call("status");
  if (clear) {
    if (res && !res.ok) throw Error("Could not clear the playback cache.");
    return { cleared: true };
  }
  return {
    enabled: enabled(),
    running: !!res?.ok,
    ...(res?.ok ? ((await res.json()) as object) : { entries: 0, bytes: 0 }),
  };
}
export async function cachedJson(key: string) {
  try {
    const data = await cached(key);
    if (data) return JSON.parse(new TextDecoder().decode(data));
  } catch {}
}
export async function rememberJson(key: string, value: unknown, ttl?: number) {
  return remember(key, new TextEncoder().encode(JSON.stringify(value)), ttl);
}
