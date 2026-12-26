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

export async function publicFirst(query: string, signal?: AbortSignal) {
  const url = new URL("https://www.youtube.com/results");
  url.searchParams.set("search_query", query);
  return firstItem(await publicData(url, resultsMarker, signal, 1500));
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
