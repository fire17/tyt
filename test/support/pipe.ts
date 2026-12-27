// Preloaded only by the isolated CLI test. No outbound HTTP.
import { appendFileSync } from "node:fs";
import { join } from "node:path";
const root = process.env.TYT_HOME!;
const mode = process.env.PIPE_CASE;
const id = "Abc_-012345";
const record = (name: string) =>
  appendFileSync(join(root, "events"), name + "\n");
const source = "https://example.googlevideo.com/videoplayback?itag=251";
const audio = {
  itag: 251,
  mimeType: 'audio/webm; codecs="opus"',
  audioQuality: "AUDIO_QUALITY_MEDIUM",
  bitrate: 148000,
  audioChannels: 2,
  audioSampleRate: "48000",
  url: source,
};
const player = {
  playabilityStatus: { status: "OK" },
  videoDetails: { videoId: id, lengthSeconds: "20" },
  streamingData: {
    adaptiveFormats: [
      {
        ...audio,
        itag: 250,
        bitrate: 72000,
        url: source.replace("251", "250"),
      },
      audio,
    ],
  },
};
const items = [{ videoRenderer: { videoId: id } }];
const results = {
  contents: {
    twoColumnSearchResultsRenderer: {
      primaryContents: {
        sectionListRenderer: {
          contents: [{ itemSectionRenderer: { contents: items } }],
        },
      },
    },
  },
};
const bytes = Buffer.alloc(1310723);
for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
const html = (key: string, value: unknown) =>
  new Response("var " + key + " = " + JSON.stringify(value) + ";</script>", {
    headers: { "content-type": "text/html" },
  });
const mock = async (
  input: RequestInfo | URL,
  init?: RequestInit & { unix?: string },
) => {
  const req = new Request(input, init);
  if (req.headers.has("cookie") || req.headers.has("authorization")) {
    record("unexpected headers");
    throw Error("unexpected headers");
  }
  if (init?.unix) {
    record("chrome");
    if (req.url !== "http://localhost/video/" + id)
      throw Error("unexpected ID");
    return Response.json(player);
  }
  const u = new URL(req.url);
  if (u.hostname === "www.youtube.com" && u.pathname === "/results") {
    record("search");
    return html("ytInitialData", results);
  }
  if (req.url === "https://www.youtube.com/watch?v=" + id) {
    record("public");
    return html(
      "ytInitialPlayerResponse",
      ["denied", "native", "failure", "expired", "partial"].includes(mode || "")
        ? { playabilityStatus: { status: "LOGIN_REQUIRED" } }
        : player,
    );
  }
  if (req.url === source) {
    const range = req.headers.get("range") || "";
    record(range);
    const match = /^bytes=(\d+)-(\d+)$/.exec(range)!;
    const start = Number(match[1]),
      end = Math.min(Number(match[2]), bytes.length - 1);
    if (mode === "truncated" && start > 0)
      return new Response(null, { status: 403 });
    return new Response(bytes.subarray(start, end + 1), {
      status: 206,
      headers: {
        "content-range": "bytes " + start + "-" + end + "/" + bytes.length,
      },
    });
  }
  record("unexpected");
  throw Error("unexpected URL");
};
globalThis.fetch = Object.assign(mock, {
  preconnect: fetch.preconnect,
}) as typeof fetch;
