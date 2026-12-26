import { expect, test } from "bun:test";
import { parse } from "../src/args";
const url = "https://youtu.be/Abc_-012345";
test("URL, options and aliases in either order", () => {
  for (const args of [
    [url, "-q", "720p"],
    ["-q", "720p", url],
    ["--url", url, "--quality=720p"],
  ]) {
    const req = parse(args);
    expect(req.rest[0]).toContain("Abc_-012345");
    expect(req.v.quality).toBe("720p");
  }
  expect(parse([url, "--options"]).cmd).toBe("formats");
  expect(parse(["-F", url]).cmd).toBe("formats");
  expect(parse(["--info", url, "--json"]).cmd).toBe("info");
  expect(parse(["-ap", url]).v.quality).toBe("uhq");
  expect(parse(["-ap", url]).cmd).toBe("play");
});
test("search stays read-only unless a selection is explicit", () => {
  expect(parse(["--search", "design of experiments"]).cmd).toBe("search");
  expect(parse(["-s", "elevenchars", "--first"]).cmd).toBe("get");
  expect(parse(["elevenchars", "--first"]).forceSearch).toBeTrue();
  expect(parse(["search", "query", "--pick", "1,3"]).v.pick).toBe("1,3");
  expect(parse(["--list", "query"]).cmd).toBe("list");
  expect(parse(["-1", "query"]).v.pick).toBe("1");
  expect(parse(["play", "-s", "example", "--first"]).cmd).toBe("play");
});
test("conflicting flags cannot trigger a download or corrupt binary output", () => {
  for (const args of [
    ["-a", "--mp3"],
    ["--first", "--pick", "2"],
    ["--list", "--first"],
    ["--list", "--download"],
    ["--stdout", "--json"],
    ["--stdout", "--link"],
    ["-p", "-i"],
    ["-F", "--download"],
  ])
    expect(() => parse([url, ...args])).toThrow();
});
test("login is text only and does not touch an installed browser", () => {
  const result = Bun.spawnSync([process.execPath, "src/cli.ts", "login"], {
    timeout: 5000,
  });
  expect(result.success).toBeTrue();
  expect(result.stdout.toString()).toContain("https://www.youtube.com/");
});
test("UI and player return loopback links and cannot open a browser through the old route", async () => {
  for (const args of [
    ["ui"],
    ["play", url, "--headless"],
    ["play", url, "-a", "--link"],
  ]) {
    const proc = Bun.spawn(
      [process.execPath, "src/cli.ts", ...args, "--json"],
      { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 12000 },
    );
    try {
      const line = await proc.stdout.getReader().read();
      const link = new URL(
        JSON.parse(new TextDecoder().decode(line.value)).url,
      );
      expect(link.hostname).toBe("127.0.0.1");
      const reply = await fetch(new URL("/login", link), {
        method: "POST",
        headers: { origin: link.origin, "x-tyt": link.hash.slice(1) },
        body: "{}",
      });
      expect(reply.status).toBe(403);
    } finally {
      proc.kill();
      await proc.exited;
    }
  }
}, 30000);
