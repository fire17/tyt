function dataFromScript(html: string, marker: string) {
  const start = html.indexOf(marker);
  if (start < 0) return;
  const end = html.indexOf(";</script>", start + marker.length);
  if (end < 0) return;
  try {
    return JSON.parse(html.slice(start + marker.length, end));
  } catch {
    return;
  }
}
const resultsMarker = "var ytInitialData = ";
export function firstVideo(html: string): string | undefined {
  return firstItem(dataFromScript(html, resultsMarker));
}
// Only accept a normal top-level video result. Never select a nested
// recommendation, sponsored card, playlist, short shelf or arbitrary link.
function firstItem(data: any): string | undefined {
  try {
    const items =
      data.contents.twoColumnSearchResultsRenderer.primaryContents
        .sectionListRenderer.contents[0].itemSectionRenderer.contents;
    if (!Array.isArray(items)) return;
    for (const row of items) {
      if (row?.adSlotRenderer || row?.promotedVideoRenderer) continue;
      const id = row?.videoRenderer?.videoId;
      if (typeof id === "string" && /^[\w-]{11}$/.test(id)) return id;
      return;
    }
  } catch {
    /* normal search handles consent screens and layout changes */
  }
}

async function results(query: string, signal?: AbortSignal) {
  const url = new URL("https://www.youtube.com/results");
  url.searchParams.set("search_query", query);
  return publicData(url, resultsMarker, signal, 1500);
}
export async function publicFirst(query: string, signal?: AbortSignal) {
  return firstItem(await results(query, signal));
}

function label(field: any): string {
  if (typeof field?.simpleText === "string") return field.simpleText;
  if (!Array.isArray(field?.runs)) return "";
  return field.runs
    .map((r: any) => (typeof r?.text === "string" ? r.text : ""))
    .join("");
}

// Restrict lists to ordinary, top-level on-demand videos. Never guess a
// selection when the page is incomplete, localized unexpectedly or ambiguous.
export async function publicList(
  query: string,
  limit: number,
  signal?: AbortSignal,
) {
  const data = await results(query, signal);
  if (!firstItem(data)) return;
  const rows =
    data.contents.twoColumnSearchResultsRenderer.primaryContents
      .sectionListRenderer.contents[0].itemSectionRenderer.contents;
  const seen = new Set<string>();
  const items = [];
  for (const row of rows) {
    if (
      row?.adSlotRenderer ||
      row?.promotedVideoRenderer ||
      row?.gridShelfViewModel ||
      ["LOCKUP_CONTENT_TYPE_COURSE", "LOCKUP_CONTENT_TYPE_PLAYLIST"].includes(
        row?.lockupViewModel?.contentType,
      )
    )
      continue;
    const v = row?.videoRenderer;
    const id = v?.videoId;
    if (
      typeof id !== "string" ||
      !/^[\w-]{11}$/.test(id) ||
      seen.has(id) ||
      v.upcomingEventData
    )
      return;
    const owner = v.ownerText ?? v.longBylineText;
    const channel = label(owner),
      title = label(v.title);
    const clock = label(v.lengthText);
    if (!channel || !title || !/^\d{1,4}(?::[0-5]\d){1,2}$/.test(clock)) return;
    const duration = clock.split(":").reduce((n, s) => n * 60 + Number(s), 0);
    const view = label(v.viewCountText).match(/^([\d,]+) views?$/);
    const channelId =
      owner?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId;
    const thumbs = v.thumbnail?.thumbnails;
    const cover = Array.isArray(thumbs) ? thumbs.at(-1)?.url : undefined;
    seen.add(id);
    items.push({
      id,
      title,
      channel,
      duration,
      description: label(
        v.detailedMetadataSnippets?.[0]?.snippetText ?? v.descriptionSnippet,
      ),
      channel_url:
        typeof channelId === "string" && /^UC[\w-]{22}$/.test(channelId)
          ? "https://www.youtube.com/channel/" + channelId
          : undefined,
      thumbnail:
        typeof cover === "string" && /^https:\/\/i\d?\.ytimg\.com\//.test(cover)
          ? cover
          : undefined,
      view_count: view ? Number(view[1].replaceAll(",", "")) : null,
    });
    if (items.length === limit) return items;
  }
}

// The page is data, never executable code. Only accept bounded first-party
// HTML and do not send profile state, even on a redirect.
export async function publicData(
  url: URL,
  marker: string,
  signal: AbortSignal | undefined,
  timeoutMs: number,
) {
  if (url.origin !== "https://www.youtube.com" || url.username || url.password)
    return;
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: "error",
      credentials: "omit",
      headers: { "accept-language": "en-US,en;q=0.8" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (
      !res.ok ||
      !res.body ||
      !res.headers.get("content-type")?.startsWith("text/html")
    ) {
      await res.body?.cancel();
      return;
    }
    let html = "",
      bytes = 0,
      start = -1;
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      bytes += chunk.byteLength;
      if (bytes > 3 * 1024 * 1024) return;
      const offset = Math.max(0, html.length - marker.length - 12);
      html += decoder.decode(chunk, { stream: true });
      if (start < 0) start = html.indexOf(marker, offset);
      if (
        start >= 0 &&
        html.indexOf(";</script>", Math.max(start, offset)) >= 0
      )
        return dataFromScript(html, marker);
    }
  } catch {
    signal?.throwIfAborted();
  }
}
