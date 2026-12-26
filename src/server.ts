import html from "./picker.html" with { type: "text" };
import { config, save, openUrl } from "./config";
import { streams, proxy } from "./stream";
import { download, inspect, search, isLink, SessionError } from "./media";
import icon from "../assets/favicon.svg" with { type: "text" };
const png = Buffer.from(
  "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",
  "base64",
);

export function serve(
  start?: { input: string; quality: string },
  browser?: string,
) {
  const urls = new Map<string, string>();
  const opt = { browser };
  let current: ReturnType<typeof streams> | undefined;
  async function load(input: string) {
    const data = await inspect(input, opt);
    urls.clear();
    current = streams(data, urls);
    return current;
  }
  const token = crypto.randomUUID();
  let busy = false,
    base = "";
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: 8192,
    async fetch(req, s) {
      s.timeout(req, 0);
      const url = new URL(req.url);
      const path = url.pathname;
      const forbidden = () => new Response("Forbidden", { status: 403 });
      if ("http://" + req.headers.get("host") !== base) return forbidden();
      if (path.startsWith("/stream/") && ["GET", "HEAD"].includes(req.method)) {
        const target = urls.get(path.slice(8));
        if (!target || req.headers.get("sec-fetch-site") === "cross-site")
          return forbidden();
        try {
          return await proxy(req, target);
        } catch {
          return new Response(null, { status: 502 });
        }
      }
      if (path === "/assets/favicon.svg")
        return new Response(icon, {
          headers: { "content-type": "image/svg+xml" },
        });
      if (path === "/assets/favicon.png") return new Response(png);
      if (req.method === "GET" && path === "/")
        return new Response(html, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "referrer-policy": "no-referrer",
            "cache-control": "no-store",
            "content-security-policy":
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; media-src 'self'; img-src 'self' https://*.ytimg.com; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
          },
        });
      if (
        req.method !== "POST" ||
        req.headers.get("origin") !== base ||
        req.headers.get("x-tyt") !== token
      )
        return forbidden();
      if (busy)
        return Response.json(
          { error: "A transfer is in progress." },
          { status: 409 },
        );
      busy = true;
      try {
        const { input, quality, dir, subs, thumbnail } =
          (await req.json()) as Record<string, string>;
        switch (path) {
          case "/start":
            return Response.json(start || null);
          case "/config":
            return Response.json(dir ? save({ dir }) : config());
          case "/login":
            openUrl("https://www.youtube.com/", config().browser);
            return Response.json({ ok: true });
          case "/search":
            return Response.json(
              isLink(input) ? [await load(input)] : await search(input, 9, opt),
            );
          case "/info":
            return Response.json(
              current?.id === input ? current : await load(input),
            );
          case "/get":
            return Response.json(
              await download(input, {
                ...opt,
                quality,
                dir,
                subs,
                thumbnail: !!thumbnail,
              }),
            );
          default:
            return forbidden();
        }
      } catch (e) {
        return Response.json(
          { error: (e as Error).message, login: e instanceof SessionError },
          { status: 400 },
        );
      } finally {
        busy = false;
      }
    },
  });
  base = "http://127.0.0.1:" + server.port;
  return base + "/#" + token;
}
