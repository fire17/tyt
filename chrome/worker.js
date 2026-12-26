// Chrome owns the session. Only the selected video ID crosses into Chrome.
// Return a narrow, declarative track list, never the page or request headers.
const host = "io.akeyo.tyt";
let connection;

function rendition(item) {
  const {
    itag,
    mimeType,
    height,
    fps,
    bitrate,
    audioChannels,
    audioQuality,
    audioSampleRate,
    contentLength,
    qualityLabel,
    url,
  } = item;
  if (
    item.licenseInfos ||
    item.drmFamilies ||
    item.isPremium ||
    item.isDrc ||
    item.isDubbed ||
    item.isDescriptive
  )
    throw Error();
  const track = item.audioTrack;
  const result = {
    itag,
    mimeType,
    height,
    fps,
    bitrate,
    audioChannels,
    audioQuality,
    audioSampleRate,
    contentLength,
    qualityLabel,
    colorInfo: {
      transferCharacteristics: item.colorInfo?.transferCharacteristics,
    },
    audioTrack: track && { id: track.id, audioIsDefault: track.audioIsDefault },
  };
  if (!item.signatureCipher && !item.cipher && typeof url === "string") {
    const u = new URL(url);
    if (
      u.protocol === "https:" &&
      u.hostname.endsWith(".googlevideo.com") &&
      !u.username &&
      !u.password &&
      !u.port &&
      u.pathname === "/videoplayback"
    )
      result.url = url;
  }
  return result;
}

function selectFields(player, id) {
  const d = player?.videoDetails,
    s = player?.streamingData;
  if (
    player?.playabilityStatus?.status !== "OK" ||
    d?.videoId !== id ||
    d.isLive ||
    d.isLiveContent ||
    d.isUpcoming ||
    s?.licenseInfos ||
    !Array.isArray(s?.adaptiveFormats) ||
    s.adaptiveFormats.length > 512
  )
    return;
  const list = s.adaptiveFormats.map(rendition);
  if (!list.some((f) => f.url && f.mimeType?.startsWith("audio/"))) return;
  return {
    playabilityStatus: { status: "OK" },
    videoDetails: { videoId: id, lengthSeconds: d.lengthSeconds },
    streamingData: {
      formats: s.formats?.map((f) => ({ height: f.height })),
      adaptiveFormats: list,
    },
  };
}

async function lookup(id) {
  if (typeof id !== "string" || !/^[\w-]{11}$/.test(id)) return;
  const response = await fetch("https://www.youtube.com/watch?v=" + id, {
    credentials: "include",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(1400),
  });
  if (
    !response.ok ||
    !response.headers.get("content-type")?.startsWith("text/html")
  ) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body.getReader();
  const marker = "var ytInitialPlayerResponse = ";
  const decoder = new TextDecoder();
  let start = -1,
    html = "",
    bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || (bytes += value.byteLength) > 3145728) return;
      const offset = Math.max(0, html.length - marker.length - 12);
      html += decoder.decode(value, { stream: true });
      if (start < 0) start = html.indexOf(marker, offset);
      if (start >= 0) {
        const end = html.indexOf(";</script>", Math.max(start, offset));
        if (end >= 0)
          return selectFields(
            JSON.parse(html.slice(start + marker.length, end)),
            id,
          );
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function connect() {
  if (connection) return;
  const port = chrome.runtime.connectNative(host);
  connection = port;
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (connection === port) connection = undefined;
  });
  port.onMessage.addListener(async ({ id, request }) => {
    if (!Number.isSafeInteger(request)) return;
    const player = await lookup(id).catch(() => undefined);
    if (connection !== port) return;
    try {
      const payload = { request, player };
      port.postMessage(
        new TextEncoder().encode(JSON.stringify(payload)).length < 512 * 1024
          ? payload
          : { request },
      );
    } catch {
      /* The native host closed. */
    }
  });
}
chrome.runtime.onInstalled.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.action.onClicked.addListener(connect);
