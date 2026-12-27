# Release history

## 1.10.0 · 2026-12-27

- Set up a single sign-in fallback with `tyt hybrid on [PROFILE]` on macOS, Windows and Linux. Check `tyt hybrid status --json` from an app or return to public mode with `tyt hybrid off`.
- Reuse the resolved source for a replay with the same fallback setting. Keep public requests and other profiles separate. Use `--fresh` for a new lookup.
- Exercise profile selection, missing profiles, cold extraction, cached playback and explicit refresh on all three platforms.

## 1.9.2 · 2026-12-27

- Add `--browser fallback:PROFILE`. Search, playback, audio pipes and downloads try public access first. Only a sign-in challenge allows yt-dlp to try the selected profile. Save the choice once with `tyt config` for apps that inherit preferences.
- Keep `none` as the default and as a per-request override. A failed speculative lookup cannot trigger a session when direct playback works.
- Treat a failure after streaming starts as a partial transfer. Never send a second stream or prompt the app to retry with another profile.

## 1.9.1 · 2026-12-27

- Share direct audio resolution between Quick Play, `play -a --stdout` and the Bun `stream` client. Keep public mode cookie-free and honor an explicitly selected existing connection.
- Validate ranges through the last byte and preserve the original audio container. Fall back to native bestaudio only before output begins.
- Keep diagnostics on stderr and return exit 2 with `SIGN_IN_REQUIRED` when the service requires a session.

## 1.9.0 · 2026-12-26

- Default to public access. Reconfirm legacy `auto` by setting it again. Explicit named session preferences are preserved. Google Chrome and its optional extension require explicit selection.
- List potential sessions with `tyt browsers`. Only location checks run. Availability does not imply a valid YouTube login.
- Install the native CLI first and fetch helpers only when needed. Read ordinary public search results directly in Bun. Fall back to yt-dlp for ambiguous pages. Let installed anonymous extraction start during playback lookup and stop without requesting a browser when sign-in is required.

## 1.8.0 · 2026-12-26

- Add an optional connection to an already running Chrome profile for native playback on macOS and Linux. Chrome makes a signed-in YouTube watch request. Bun checks the selected tracks. No cookie export or browser launch is needed.
- Let completed yt-dlp extraction proceed while a slower direct request is pending. The original quality and browser-specific fallback remain available.
- Add `tyt chrome setup`, `status` and `remove`. Report `chrome` or `chrome-miss` in playback timings. YouTube may supply only a preview link even when signed in. Both live samples still required yt-dlp and took several seconds.

## 1.7.0 · 2026-12-26

- Try native Bun resolution for public on-demand tracks. Verify opening ranges and reuse them in ffplay.
- Fall back to yt-dlp for incomplete, restricted or unreadable selections. Pinned profiles and exact formats continue through yt-dlp.
- Show the selected resolver in `--timings` and Bun playback events. A live YouTube request can still take multiple seconds.

## 1.6.0 · 2026-12-26

- Start first-result search and local yt-dlp session setup concurrently in auto mode. Stop the waiting extractor when search fails or playback data is already available.
- Skip the watch page on the native playback path for browser sessions. Keep full discovery for exact IDs, MP4 compatibility and missing tracks.
- Add `tyt play --timings` and optional `first` and `onStage` arguments to the Bun player. Playback confirmation requires an advancing ffplay clock.

## 1.5.0 · 2026-12-26

- Reduce first-play work for browser-backed native playback and fetch track starts while ffplay initializes. Run due update checks concurrently when the required helpers are already installed.
- Use a bounded public search for `tyt play "query" -1` in auto or public mode. Keep normal yt-dlp search for pinned profiles and ambiguous results.
- Keep partial playback responses out of metadata results and retain complete extraction for exact format IDs, MP4 compatibility and missing tracks.

## 1.4.0 · 2026-12-26

- Prepare playback with `tyt warm` and `tyt mini --preload --json`. Fetch audio and video starts in parallel and reuse them across play requests.
- Added a bounded short-lived RAM cache, `--fresh`, `tyt cache status`, `tyt cache clear` and `TYT_CACHE=0`.
- Reduced the metadata returned by yt-dlp, cached helper versions, shortened the delay on Mini controls and retained the stream fallback for formats without direct tracks.
- Updated the Bun client, examples, integration guide and optional skill.

## 1.3.0 · 2026-12-26

- Added `tyt mini` and `tyt play --mini` for controllable video and windowless audio. Use a terminal or open the optional visual controller.
- Share playback position, duration, volume, mute and transport controls between apps through an authenticated local HTTP API, server-sent events and typed Bun clients.
- Added seekable range delivery, `--start`, `--paused`, `--volume`, app integration examples and session tests. Plain `tyt play` continues to use direct streaming.

## 1.2.0 · 2026-12-26

- Play URLs and first search matches directly in ffplay. Quit the player to stop the transfer, including separate audio and video tracks.
- Choose a height, source ID, 2K, 4K, 8K, fullscreen or windowless original audio. Check ffplay availability with `tyt doctor`.
- Keep automation headless with `--json`, `--link`, `--headless` or `--stdout`. Direct playback now reports a missing ffplay installation instead of returning a link.
- Updated the CLI examples, Bun client, optional skill and install page.

## 1.1.1 · 2026-12-26

- Keep setup and update checks usable when the anonymous release API rate limit is exhausted. Validate publisher checksums and use a pinned FFmpeg build for first setup only.

## 1.1.0 · 2026-12-26

- Removed automatic browser launches from login, the local picker and Quick Play. These commands now print links. The server cannot launch a browser.
- Added no-display terminal audio with optional ffplay, direct binary streaming with --stdout, and headless automation.
- Added --first, --pick with search, --list, --url, --options, original audio shortcuts and source-format selection. Use tyt raw for native yt-dlp options.
- Updated the optional Codex skill, quick reference, built-in examples, help, and public install page.

## 1.0.0 · 2026-12-26

- Search, inspect and select multiple videos in a terminal or inspect individual videos in the local picker.
- Switch Quick Play between original audio, height caps and individual video streams.
- Keep original audio without a video transfer, or convert to MP3 explicitly.
- Choose a default or one-off save directory, optional captions and thumbnail.
- Native launchers, local standalone builds, automatic tool setup, Bun API, JSON commands and an optional Codex skill.
