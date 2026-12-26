// Local-only build. Download publisher assets into an isolated cache and
// embed the four exact binaries using Bun's native file loader.
import { join, resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
const dir = resolve("dist");
mkdirSync(dir, { recursive: true });
process.env.TYT_HOME = join(dir, "pack");
process.env.TYT_BUILD_PACK = "1";
const { prepare } = await import("./src/tools");
const t = await prepare(true, true);
if (t.warnings.length) throw Error(t.warnings.join("\n"));
const files = [t.yt, t.node, t.ffmpeg!, t.ffprobe!];
let src =
  "import {atomic,binary} from '../src/config'; import {existsSync} from 'node:fs';\nprocess.env.TYT_PACKED='1';\n";
for (const [i, item] of files.entries()) {
  const name = ["yt-dlp", "node", "ffmpeg", "ffprobe"][i];
  src +=
    "import tool" +
    i +
    " from " +
    JSON.stringify(item.path) +
    ' with {type:"file"};\n';
  src +=
    'if(!existsSync(binary("' +
    name +
    '")))atomic(binary("' +
    name +
    '"),new Uint8Array(await Bun.file(tool' +
    i +
    ").arrayBuffer()),0o755);\n";
}
src += "await import('../src/cli')\n";
writeFileSync(join(dir, "full.ts"), src);
const build = Bun.spawnSync(
  [
    process.execPath,
    "build",
    "--compile",
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    "dist/full.ts",
    "--outfile",
    "dist/tyt-full" + (process.platform === "win32" ? ".exe" : ""),
  ],
  { stdout: "inherit", stderr: "inherit" },
);
process.exitCode = build.exitCode;

if (build.success && process.platform === "darwin") {
  const signed = Bun.spawnSync(
    ["codesign", "--force", "--sign", "-", "dist/tyt-full"],
    { stderr: "inherit" },
  );
  if (!signed.success) throw Error("Ad-hoc signing failed");
}
