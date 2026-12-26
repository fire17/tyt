// Public, on-demand media only. Consume complete URLs supplied in the
// player response. Never execute HTML or modify a media URL.
import { publicData } from "./first";

const audioTiers = [
  "AUDIO_QUALITY_LOW",
  "AUDIO_QUALITY_MEDIUM",
  "AUDIO_QUALITY_HIGH",
];
const codecs = ["avc1", "vp8", "hev1", "hvc1", "vp9", "vp09", "av01"];

export function publicQuality(quality = "best") {
  return (
    ["best", "audio", "uhq"].includes(quality) || /^\d{2,4}p?$/.test(quality)
  );
}

function source(f: any) {
  if (
    !Number.isSafeInteger(f?.itag) ||
    f.itag <= 0 ||
    f.drmFamilies ||
    f.licenseInfos ||
    f.signatureCipher ||
    f.cipher ||
    typeof f.url !== "string"
  )
    return;
  const u = URL.parse(f.url);
  if (
    !u ||
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    !u.hostname.endsWith(".googlevideo.com") ||
    u.pathname !== "/videoplayback" ||
    (u.searchParams.has("itag") &&
      u.searchParams.get("itag") !== String(f.itag))
  )
    return;
  const m = /^(audio|video)\/(mp4|webm);\s*codecs="([\w.-]+)"$/.exec(
    f.mimeType,
  );
  if (!m || !Number.isFinite(f.bitrate) || f.bitrate <= 0) return;
  const audio = m[1] === "audio";
  const codec = m[3];
  const rate = Number(f.audioSampleRate);
  const common = {
    format_id: String(f.itag),
    protocol: "https",
    url: f.url,
    ext: audio && m[2] === "mp4" ? "m4a" : m[2],
    acodec: audio ? codec : "none",
    vcodec: audio ? "none" : codec,
    filesize: Number(f.contentLength) || undefined,
  };
  if (audio) {
    const tier = audioTiers.indexOf(f.audioQuality);
    if (
      tier === -1 ||
      !Number.isSafeInteger(rate) ||
      rate < 1 ||
      !Number.isSafeInteger(f.audioChannels) ||
      f.audioChannels < 1 ||
      !/^(?:opus|mp4a\.[\d.]+)$/.test(codec)
    )
      return;
    return {
      ...common,
      asr: rate,
      audio_channels: f.audioChannels,
      abr: f.bitrate / 1000,
      quality: tier,
    };
  }
  if (
    !Number.isSafeInteger(f.height) ||
    f.height <= 0 ||
    !Number.isFinite(f.fps) ||
    f.fps <= 0 ||
    !codecs.includes(codec.split(".")[0])
  )
    return;
  return { ...common, height: f.height, fps: f.fps };
}

// Rank the entire advertised set before checking URLs. An unavailable winner
// must send the request to yt-dlp, never to a lower rendition.
export function publicTracks(player: any, id: string, quality = "best") {
  const details = player?.videoDetails,
    streams = player?.streamingData;
  const duration = Number(details?.lengthSeconds);
  if (
    !publicQuality(quality) ||
    !/^[\w-]{11}$/.test(id) ||
    player?.playabilityStatus?.status !== "OK" ||
    details?.videoId !== id ||
    details?.isLive ||
    details?.isLiveContent ||
    details?.isUpcoming ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    streams?.licenseInfos ||
    !Array.isArray(streams?.adaptiveFormats) ||
    streams.adaptiveFormats.length > 512
  )
    return;
  const audioOnly = quality === "audio" || quality === "uhq";
  const audio = [],
    video = [];
  const languages = new Set<string>();
  for (const f of streams.adaptiveFormats) {
    if (typeof f?.mimeType !== "string") return;
    if (f.mimeType.startsWith("audio/")) {
      if (
        !audioTiers.includes(f.audioQuality) ||
        !Number.isFinite(f.bitrate) ||
        !Number.isSafeInteger(f.audioChannels) ||
        f.audioTrack?.audioIsDefault === false ||
        f.isDrc ||
        f.isDubbed ||
        f.isDescriptive
      )
        return;
      languages.add(f.audioTrack?.id || "");
      audio.push(f);
    } else if (!audioOnly) {
      if (
        !f.mimeType.startsWith("video/") ||
        !Number.isSafeInteger(f.height) ||
        !Number.isFinite(f.fps) ||
        !Number.isFinite(f.bitrate)
      )
        return;
      // Premium and HDR variants need extractor metadata.
      if (
        f.isPremium ||
        f.qualityLabel?.includes?.("HDR") ||
        f.colorInfo?.transferCharacteristics?.match?.(/2084|HLG|B67/)
      )
        return;
      video.push(f);
    }
  }
  if (!audio.length || languages.size !== 1) return;
  audio.sort(
    (a, b) =>
      audioTiers.indexOf(b.audioQuality) - audioTiers.indexOf(a.audioQuality) ||
      b.audioChannels - a.audioChannels ||
      Number(b.mimeType.includes("opus")) -
        Number(a.mimeType.includes("opus")) ||
      b.bitrate - a.bitrate,
  );
  const sound = source(audio[0]);
  if (!sound) return;
  const formats = [sound];
  if (!audioOnly) {
    if (!video.length) return;
    const rank = (f: any) =>
      codecs.indexOf(f.mimeType.split('"')[1]?.split(".")[0]);
    if (video.some((f) => rank(f) < 0)) return;
    video.sort(
      (a, b) =>
        b.height - a.height ||
        b.fps - a.fps ||
        rank(b) - rank(a) ||
        b.bitrate - a.bitrate,
    );
    const selected =
      quality === "best"
        ? video[0]
        : video.find((f) => f.height === parseInt(quality));
    if (!selected) return;
    if (
      quality === "best" &&
      streams.formats?.some?.((f: any) => f.height > selected.height)
    )
      return;
    const picture = source(selected);
    if (!picture) return;
    formats.push(picture);
  }
  return { id, title: details.title || id, duration, formats };
}

export async function publicVideo(
  id: string,
  quality: string,
  signal?: AbortSignal,
) {
  if (!/^[\w-]{11}$/.test(id) || !publicQuality(quality)) return;
  const page = new URL("https://www.youtube.com/watch");
  page.searchParams.set("v", id);
  const player = await publicData(
    page,
    "var ytInitialPlayerResponse = ",
    signal,
    1250,
  );
  return publicTracks(player, id, quality);
}
