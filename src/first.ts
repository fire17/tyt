// Only accept a normal top-level video result. Never select a nested
// recommendation, sponsored card, playlist, short shelf or arbitrary link.
export function firstVideo(html: string): string | undefined {
  const start = html.indexOf("var ytInitialData = ");
  if (start === -1) return;
  const end = html.indexOf(";</script>", start);
  if (end === -1) return;
  try {
    const data = JSON.parse(
      html.slice(start + "var ytInitialData = ".length, end),
    );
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

// Search public results only. Never pass browser state to the page fetch.
export async function publicFirst(query: string, signal?: AbortSignal) {
  const url = new URL("https://www.youtube.com/results");
  url.searchParams.set("search_query", query);
  const timeout = AbortSignal.timeout(1500);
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
      const offset = Math.max(0, html.length - 32);
      html += decoder.decode(chunk, { stream: true });
      if (start < 0) start = html.indexOf("var ytInitialData = ", offset);
      if (
        start >= 0 &&
        html.indexOf(";</script>", Math.max(start, offset)) >= 0
      )
        return firstVideo(html);
    }
  } catch {
    signal?.throwIfAborted();
  }
}
