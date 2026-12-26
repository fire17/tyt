# Release history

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
