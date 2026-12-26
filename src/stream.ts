import { describe } from "./media";

// yt-dlp orders formats from least to most preferred. Preserve its language,
// quality tier and codec preferences instead of comparing unlike codecs by bitrate.
export function streams(raw: any, urls: Map<string, string>) {
  const entry = describe(raw);
  const tracks = raw.formats.filter(
    (f: any) =>
      f.protocol === "https" &&
      !f.has_drm &&
      f.url &&
      /^[0-9]+(?:-[a-zA-Z0-9]+)*$/.test(f.format_id),
  );
  const audio = tracks.findLast(
    (f: any) => f.vcodec === "none" && f.acodec !== "none",
  );
  function route(f: any) {
    const id = crypto.randomUUID();
    urls.set(id, f.url);
    return "/stream/" + id;
  }
  const source = audio ? route(audio) : null;
  const variants = tracks
    .filter((f: any) => f.vcodec !== "none" && (source || f.acodec !== "none"))
    .reverse()
    .map((f: any) => ({
      id: "format:" + f.format_id,
      height: f.height,
      video: route(f),
      audio: f.acodec === "none" ? source : null,
      ext: f.ext,
      codec: f.vcodec,
      label: [
        f.height + "p",
        f.fps ? f.fps + " fps" : "",
        f.vcodec.split(".")[0].toUpperCase(),
        f.ext,
        "#" + f.format_id,
      ]
        .filter(Boolean)
        .join(" · "),
    }));
  const sound = audio
    ? {
        id: "uhq",
        audio: source,
        video: null,
        label: [
          "UHQ audio",
          audio.acodec,
          audio.abr ? Math.round(audio.abr) + " kb/s" : "",
          audio.asr ? audio.asr / 1000 + " kHz" : "",
          audio.language,
        ]
          .filter(Boolean)
          .join(" · "),
      }
    : null;
  return { ...entry, variants, sound };
}
export async function proxy(req: Request, target: string) {
  const url = new URL(target);
  if (
    url.protocol !== "https:" ||
    !url.hostname.endsWith(".googlevideo.com") ||
    url.port ||
    url.username ||
    url.password
  )
    return new Response(null, { status: 403 });
  const range = req.headers.get("range");
  if (range && !/^bytes=\d+-\d*$/.test(range))
    return new Response(null, { status: 416 });
  let upstream: Response | undefined,
    targetUrl = url;
  const [start, end] = range
    ? range
        .slice(6)
        .split("-")
        .map((n) => (n === "" ? Infinity : Number(n)))
    : [0, 0];
  const cap = start + 1024 * 1024 - 1;
  const bounded = "bytes=" + start + "-" + Math.min(end, cap);
  for (let redirects = 0; redirects < 4; redirects++) {
    if (
      targetUrl.protocol !== "https:" ||
      !targetUrl.hostname.endsWith(".googlevideo.com") ||
      targetUrl.port ||
      targetUrl.username ||
      targetUrl.password
    )
      return new Response(null, { status: 403 });
    upstream = await fetch(targetUrl, {
      method: req.method,
      redirect: "manual",
      headers: range ? { range: bounded } : {},
      signal: req.signal,
    });
    if (
      !upstream.headers.get("location") ||
      upstream.status < 300 ||
      upstream.status >= 400
    )
      break;
    await upstream.body?.cancel();
    targetUrl = new URL(upstream.headers.get("location")!, targetUrl);
  }
  if (!upstream || (upstream.status >= 300 && upstream.status < 400))
    return new Response(null, { status: 502 });
  const headers = new Headers({
    "cache-control": "no-store",
    "cross-origin-resource-policy": "same-origin",
    "x-content-type-options": "nosniff",
  });
  for (const k of [
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
  ]) {
    const v = upstream.headers.get(k);
    if (v) headers.set(k, v);
  }
  if (!upstream.ok) {
    await upstream.body?.cancel();
    return new Response(null, { status: upstream.status });
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
