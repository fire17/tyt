import { setTimeout as wait } from "node:timers/promises";
import { proxy } from "./stream";

// FFplay expects an open byte range to run until EOF. The CDN works better
// with bounded requests. Join them lazily and stop upstream reads on seeks.
export async function continuousRange(
  req: Request,
  target: string,
  part = proxy,
  readyBy = 0,
) {
  const range = req.headers.get("range");
  const match = /^bytes=(\d+)-(\d*)$/.exec(range || "bytes=0-");
  if (!match) return new Response(null, { status: 416 });
  let cursor = Number(match[1]);
  const limit = match[2] ? Number(match[2]) : Infinity;
  if (
    !Number.isSafeInteger(cursor) ||
    cursor > limit ||
    (limit !== Infinity && !Number.isSafeInteger(limit))
  )
    return new Response(null, { status: 416 });
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, req.signal]);
  const get = () =>
    part(
      new Request(req.url, {
        headers: {
          range: "bytes=" + cursor + "-" + (limit === Infinity ? "" : limit),
        },
        signal,
        method: req.method,
      }),
      target,
    );
  let first = await get();
  // Some newly resolved URLs become readable a few seconds after metadata.
  // Wait once for the same source. Never retry a persistent access error.
  const remaining = readyBy - Date.now();
  if (first.status === 403 && remaining > 0) {
    await first.body?.cancel();
    await wait(remaining, undefined, { signal });
    first = await get();
  }
  if (first.status !== 206) return first;
  const describe = (res: Response) => {
    const parsed = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
      res.headers.get("content-range") || "",
    );
    if (
      res.status !== 206 ||
      !parsed ||
      +parsed[1] !== cursor ||
      +parsed[2] < cursor ||
      +parsed[2] > limit ||
      +parsed[2] >= +parsed[3] ||
      !Number.isSafeInteger(+parsed[3])
    )
      return null;
    return { end: +parsed[2], size: +parsed[3] };
  };
  const info = describe(first);
  if (!info) {
    await first.body?.cancel();
    return new Response(null, { status: 502 });
  }
  const end = Math.min(limit, info.size - 1);
  const headers = new Headers(first.headers);
  headers.set("accept-ranges", "bytes");
  headers.set("content-length", String(end - cursor + 1));
  if (range)
    headers.set(
      "content-range",
      "bytes " + cursor + "-" + end + "/" + info.size,
    );
  else headers.delete("content-range");
  let response: Response | undefined = first;
  const body =
    req.method === "HEAD"
      ? null
      : new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const res = response ?? (await get());
              response = undefined;
              const next = describe(res);
              if (!next || next.size !== info.size) {
                await res.body?.cancel();
                throw Error("Invalid source range.");
              }
              const bytes = new Uint8Array(await res.arrayBuffer());
              if (bytes.length !== next.end - cursor + 1)
                throw Error("Incomplete source range.");
              if (signal.aborted) {
                controller.close();
                return;
              }
              cursor += bytes.length;
              controller.enqueue(bytes);
              if (cursor > end) controller.close();
            } catch {
              abort.abort();
              controller.error(Error("Media transfer interrupted."));
            }
          },
          cancel() {
            abort.abort();
          },
        });
  return new Response(body, { headers, status: range ? 206 : 200 });
}
