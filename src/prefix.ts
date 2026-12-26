import { cacheKey, cached, remember } from "./cache";
import { proxy } from "./stream";
import { continuousRange } from "./ranges";
import { setTimeout as delay } from "node:timers/promises";

// Fetch only the start of explicitly selected tracks. Read audio and video
// concurrently so ffplay never has to open two remote connections in series.
type Prefix = { data: Uint8Array; total: number };
async function initial(
  target: string,
  signal: AbortSignal,
  readyBy: number,
  fresh: boolean,
  bytes: number,
) {
  const key = cacheKey("prefix-v1", target);
  const hit = fresh ? undefined : await cached(key);
  if (hit && hit.byteLength > 8) {
    const total = Number(
      new DataView(hit.buffer, hit.byteOffset).getBigUint64(0),
    );
    if (Number.isSafeInteger(total) && total >= hit.length - 8)
      return { total, data: hit.subarray(8) };
  }
  const request = () =>
    proxy(
      new Request("http://127.0.0.1/", {
        headers: { range: "bytes=0-" + (bytes - 1) },
        signal,
      }),
      target,
    );
  let res = await request();
  const wait = readyBy - Date.now();
  if (res.status === 403 && wait > 0) {
    await res.body?.cancel();
    await delay(wait, undefined, { signal });
    res = await request();
  }
  const match = /^bytes 0-(\d+)\/(\d+)$/.exec(
    res.headers.get("content-range") || "",
  );
  if (
    res.status !== 206 ||
    !match ||
    +match[1] >= bytes ||
    +match[2] <= +match[1] ||
    !Number.isSafeInteger(+match[2])
  ) {
    await res.body?.cancel();
    throw Error("No seekable start was available. Try --fresh.");
  }
  const data = new Uint8Array(await res.arrayBuffer());
  if (data.length !== +match[1] + 1) throw Error("Incomplete stream start.");
  const total = +match[2];
  const packed = new Uint8Array(data.length + 8);
  new DataView(packed.buffer).setBigUint64(0, BigInt(total));
  packed.set(data, 8);
  if (readyBy) await remember(key, packed);
  else void remember(key, packed).catch(() => {});
  return { total, data };
}
export function prefixRange(req: Request, block: Prefix) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") || "");
  if (!match) return;
  const start = Number(match[1]);
  const end = Math.min(
    block.data.length - 1,
    match[2] ? Number(match[2]) : Infinity,
  );
  if (start > end) return;
  const headers = {
    "content-type": "application/octet-stream",
    "cache-control": "no-store",
    "content-range": "bytes " + start + "-" + end + "/" + block.total,
    "content-length": String(end - start + 1),
  };
  return new Response(
    req.method === "HEAD"
      ? null
      : new Uint8Array(block.data.subarray(start, end + 1)),
    { status: 206, headers },
  );
}
export function trackReader(
  urls: Map<string, string>,
  fresh = false,
  mode: "warm" | "bun" | "yt-dlp" = "warm",
) {
  const immediate = mode !== "warm";
  const bytes = (immediate ? 192 : 384) * 1024;
  const controller = new AbortController();
  const readyBy = mode === "bun" ? 0 : Date.now() + (immediate ? 2500 : 5500);
  const pending = new Map<string, Promise<Prefix>>();
  const get = (target: string) => {
    if (!pending.has(target)) {
      const task = initial(target, controller.signal, readyBy, fresh, bytes);
      pending.set(target, task);
      if (!immediate) task.catch(() => pending.delete(target));
    }
    return pending.get(target)!;
  };
  const load = () => Promise.all([...new Set(urls.values())].map(get));
  async function read(req: Request, target: string) {
    const part = async (r: Request, url: string) => {
      const offset = Number(r.headers.get("range")?.slice(6).split("-")[0]);
      if (offset < bytes) {
        const chunk = prefixRange(r, await get(url));
        if (chunk) return chunk;
      }
      return proxy(r, url);
    };
    return continuousRange(req, target, part);
  }
  return { load, read, close: () => controller.abort() };
}
