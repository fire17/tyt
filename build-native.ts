import { mkdirSync, writeFileSync } from "node:fs";
const target = process.argv[2];
if (!/^(linux|darwin|windows)-(x64|arm64)$/.test(target))
  throw Error("Specify OS and architecture.");
mkdirSync("dist", { recursive: true });
const win = target.startsWith("windows");
const dest =
  "dist/tyt-" + target.replace("windows", "win32") + (win ? ".exe" : "");
const result = Bun.spawnSync(
  [
    process.execPath,
    "build",
    "--compile",
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    "--target=bun-" +
      target +
      (target.endsWith("x64") && target !== "darwin-x64" ? "-baseline" : ""),
    "src/cli.ts",
    "--outfile",
    dest,
  ],
  { stdout: "inherit", stderr: "inherit" },
);
if (!result.success) process.exit(result.exitCode || 1);
if (target.startsWith("darwin") && process.platform === "darwin") {
  const signed = Bun.spawnSync(["codesign", "--force", "--sign", "-", dest], {
    stderr: "inherit",
  });
  if (!signed.success) throw Error("Ad-hoc signing failed");
}
writeFileSync(
  dest + ".sha256",
  new Bun.CryptoHasher("sha256")
    .update(await Bun.file(dest).arrayBuffer())
    .digest("hex") + "\n",
);
