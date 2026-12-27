# tyt CLI quick reference

Run `tyt examples` for copyable examples or `tyt --help` for all flags. The commands below work from an ordinary terminal. Quote links containing `&` or `?`. You can put flags before or after the input.

## Find the right video

```sh
tyt search "design of experiments" -n 5
tyt -s "design of experiments" -n 5 --json
tyt "design of experiments" --list
tyt "design of experiments"
```

The first three commands list matches without downloading. The fourth lets you choose by number in a terminal. In a script it just lists the results. A typical result includes the title, channel, duration, views, video link, thumbnail URL and a description excerpt.

## Choose what to save

```sh
tyt "https://www.youtube.com/watch?v=5oULEuOoRd0"
tyt -q 720p "https://youtu.be/5oULEuOoRd0" -d ./clips
tyt "design of experiments" --first
tyt "design of experiments" -1 -a
tyt "design of experiments" --pick 1,3 -q 1080p
tyt get 5oULEuOoRd0 --subs en,es --thumbnail
```

A direct URL or video ID downloads immediately. `--first` saves the first search result without prompting. `--pick` saves multiple results in the requested order. Recent searches may be reused. Add `--fresh` to refresh the ranking. Reuse IDs to keep a previous selection stable.

## Inspect without downloading

```sh
tyt info "design of experiments" --first
tyt --info 5oULEuOoRd0 --json
tyt -F 5oULEuOoRd0
tyt --url "https://youtu.be/5oULEuOoRd0" --options
```

`-F` shows the source IDs, codecs, resolutions and estimated sizes. `-f 137` selects source 137 when offered. Silent video sources are paired with audio. Use `-a` to preserve the best original audio-only stream or `--mp3` for conversion. `-q 720p` limits the height to 720 pixels. The default is the best available video.

## Sessions

Public access is the default. No browser, session, extension or browser automation is required for public results. Bun can list ordinary YouTube videos directly. Ambiguous or incomplete pages use yt-dlp. Some videos, networks and accounts require sign-in even for videos that appear in search.

```sh
tyt hybrid on                       # Set up once for this user on this computer
tyt hybrid status --json            # Check the preference and profile location
tyt hybrid on firefox               # Choose a detected profile for all apps
tyt hybrid off                      # Public access only
tyt browsers                        # List potential sources without reading cookies
tyt info VIDEO_ID -b firefox        # Check one chosen session on a specific video
tyt play VIDEO_ID -b auto           # Allow supported profiles except Google Chrome
tyt config -b fallback:firefox      # Public first, remember one fallback for apps
tyt config --browser firefox        # Use this session from the start
tyt config --browser none           # Return to public access
```

**Set up once for apps on macOS, Windows or Linux.** Run `tyt hybrid on` to allow yt-dlp to read one profile’s cookies only when YouTube asks for sign-in. tyt keeps a previously selected profile or picks the only detected profile. With multiple choices, the terminal offers a numbered list. Headless callers can use `tyt hybrid on firefox` or `tyt hybrid on chrome:Default`. If the choice is ambiguous or missing, settings stay unchanged. No extension is needed. Setup checks profile locations without reading cookies.

All apps that omit `--browser` inherit the preference. Each new lookup starts publicly. tyt preserves the requested quality and can reuse the resolved stream for replays under that same preference. `--fresh` forces a new lookup. tyt never switches the saved fallback to a different browser on its own. To choose a custom profile use `tyt config --browser "fallback:chrome:Profile 1"`. Use `--browser fallback:firefox` for one command or `--browser none` to force public access.

A working session can avoid a failed public attempt. Reading a profile can also slow startup or trigger an OS permission prompt. Use `--browser NAME` for a single request. The installed browser never opens. Internet access and the ability to read a particular session are separate requirements. `tyt browsers --json` reports candidates, the automatic selection list, the current preference and detection time. It does not verify sign-in.

Explicit `auto` searches publicly first. For extraction it can try the last successful eligible profile, public access and other detected profiles after session errors. Google Chrome is excluded even if it was previously remembered. Select `--browser chrome:Default` explicitly to use that profile. Named profiles never switch accounts. Older saved `auto` settings need a fresh `tyt config -b auto` because earlier releases could save that setting when changing only the folder. Existing named settings remain in effect. Use `--browser none` to override any saved preference.

`tyt login` only prints guidance. When requested, yt-dlp reads the selected browser session and tyt can remember the profile name. Normal commands ignore native yt-dlp configuration. `tyt raw` honors it. Use only material you have permission to access and save.

## Faster starts

```sh
tyt play "https://www.youtube.com/watch?v=5oULEuOoRd0"
tyt play "design of experiments" -1
tyt play "design of experiments" -1 -q 720p
tyt play 5oULEuOoRd0 -a
```

Run `play` directly. Bun checks YouTube’s public player response for the selected on-demand video. It tries the top matching video and original audio tracks, verifies their opening ranges in parallel and hands those bytes to ffplay. A missing top rendition, ambiguous audio selection or refused range sends playback to yt-dlp. A low-resolution preview cannot stand in for the requested tracks.

If yt-dlp and Node are installed, public extraction can start alongside Bun. Opting into auto mode can also start a browser-backed lookup. tyt cancels that lookup if the direct tracks work. Use `--browser none` for public access only. Pinned profiles, exact format IDs and MP4 compatibility use yt-dlp directly. Public page requests never carry browser cookies. Sign-in and source resolution can still take several seconds.

For `play "words" -1`, public, fallback and auto modes can read the first ordinary video from YouTube’s public results. An ambiguous page falls back to yt-dlp search. A pinned browser profile always uses yt-dlp. Rankings may vary by search method, region and time. Use a video ID to repeat a specific selection.

### Optional Chrome connection

On macOS and Linux, the native executable can use an already running Chrome profile for the watch request. The [extension](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) uses Chrome’s own session. tyt never starts Chrome. This is optional and requires one-time approval in Chrome.

1. Run `tyt chrome setup` to register the local host for your user and write the bundled extension files. Keep the executable at its installed path.
2. In the Chrome profile you want, visit `chrome://extensions`. Enable Developer mode, choose **Load unpacked**, and select the printed extension folder. Load it in only one profile.
3. Run `tyt chrome status` and check for `"connected": true`. Click the tyt extension to reconnect if necessary. Use `tyt play VIDEO_ID --browser chrome` to select the connection explicitly. Public mode and `auto` both skip it.

The extension requests native messaging and access to `https://www.youtube.com/*`. It has no cookie, tab or history permissions. Only the selected video ID and a request number go to Chrome. Chrome requests the watch page and passes limited track information to Bun over a private local connection. [Browser cookie settings](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies) can affect sign-in. The extension does not forward cookie values or page HTML. The separate yt-dlp fallback may still use the configured browser session.

When `--browser chrome` is selected, search uses yt-dlp. If Chrome is closed or the direct tracks are unavailable, yt-dlp can still try the selected Chrome session. Even signed-in pages may list high resolutions without direct media links. tyt keeps the requested quality. Use `--browser none` to skip both the Chrome connection and browser-backed extraction. To disconnect, run `tyt chrome remove` and remove the extension in Chrome. The extension folder remains on disk.

### Check startup time

```sh
tyt play 5oULEuOoRd0 --fresh --timings
tyt play "design of experiments" -1 --fresh --timings
```

`--fresh` skips stored search and playback results. `--timings` prints cumulative milliseconds on stderr from tyt startup. `selected` identifies the video. The next stage identifies the route. `chrome` indicates tracks verified through the optional connection. `chrome-miss` means Chrome could not provide the full selection. `bun` indicates verified public tracks, `yt-dlp` indicates extractor resolution and `cached` indicates existing extractor data. `resolved` means the sources are ready and `buffered` means opening bytes have arrived. `playing` requires two increasing ffplay clock readings. If the direct source fails, `fallback` marks the switch to the ordinary yt-dlp stream. The clock measures decoder progress. Actual display and speaker latency can vary.

### Optional preloading

Apps that know the next selection can optionally prepare it in advance.

```sh
tyt warm 5oULEuOoRd0 -q 1080p
tyt warm "design of experiments" -1 -a --json
tyt mini 5oULEuOoRd0 --preload --json
tyt cache status
tyt cache clear
```

`warm` resolves one item and checks that the opening bytes are available. It opens no window and saves no media file. Play the returned ID with the same quality and browser setting. Direct playback requests up to 192 KiB per track initially. Mini and `warm` request up to 384 KiB.

Use `--fresh` to renew a search or selected source. The CLI starts a private, authenticated loopback helper on demand. It keeps up to 32 MiB of data in memory, including temporary media URLs, with separate lookups by browser preference. Search entries last up to 90 seconds, video details and track beginnings up to ten minutes. The helper exits after ten idle minutes. Its connection details live in the local tyt runtime directory. Run `tyt cache clear` after switching accounts in a browser profile or before sharing a machine. Set `TYT_CACHE=0` to disable this cache. Tool version checks are stored separately and repeated when the executable changes or after a day.

## Mini player and shared controls

```sh
tyt mini 5oULEuOoRd0 --start 90 --volume 35
tyt mini "design of experiments" -1 -a
tyt play 5oULEuOoRd0 --mini -q 720p
tyt mini 5oULEuOoRd0 --json
```

Control playback from the terminal or follow the private Mini controls link for a compact visual controller. Space plays or pauses, left and right jump ten seconds, up and down change volume, M mutes, 0–9 jump by percentage and Q closes the session. No browser opens automatically.

Apps can read one line from `tyt mini VIDEO_ID --json` and keep the process running. It starts paused. Use `GET /v1/state`, `POST /v1/control` and `GET /v1/events` with the returned bearer token. The [player API guide](player.md) includes Python and Bun examples. A seek or volume change during playback briefly restarts ffplay. Pausing releases the video window until you resume.

## Play or stream

```sh
tyt play "https://www.youtube.com/watch?v=5oULEuOoRd0"
tyt play "design of experiments" -1 -q 720p
tyt play 5oULEuOoRd0 -q 4k --fullscreen
tyt play 5oULEuOoRd0 -a
tyt formats 5oULEuOoRd0
tyt play 5oULEuOoRd0 -f 137
```

`tyt play` streams to `ffplay` as soon as the first bytes arrive. YouTube lookup and buffering take time. No browser opens and no media file is saved. Press **Space** to pause or resume, **F** for fullscreen and **Q** to quit. For windowless audio (`-a`), press Ctrl+C to stop.

The default is the best available quality. `-q 720p` sets a maximum height. `2k`, `4k` and `8k` mean 1440p, 2160p and 4320p. `-q mp4` prefers H.264 with AAC. Use `-f` for an exact source ID from `tyt formats`. Silent video tracks get audio automatically. Add `-1` to play the top search match, or `--pick 2` for the second.

Direct playback requires an FFmpeg installation that includes `ffplay`. Check `tyt doctor` or set `TYT_FFPLAY` to the executable path. The managed FFmpeg tools handle merging and conversion. They do not include the graphical player.

Use `tyt play ID --link` or `tyt ui` for an optional private URL. Open it yourself and stop its server with Ctrl+C. The web player supports seeking. Seeking in piped playback is limited.

Use `--stdout` for binary media streams. Pipe into a consumer that understands the source container. `--json` and `--stdout` are mutually exclusive. Do not print media bytes into your terminal. Start `tyt play ID --json` for a private player link instead.

`tyt play URL -a --stdout --headless` sends the highest-ranked original audio to a pipe. Search also works with `tyt play "spoken tutorial" -1 -a --stdout --headless`. Close stdin and capture stderr separately. If the service requires a session, tyt emits `SIGN_IN_REQUIRED` on stderr and exits 2. See [Audio pipe for apps](player.md#audio-pipe-for-apps).

## Settings and automation

| Command | Effect |
| --- | --- |
| `tyt config` | Show current settings |
| `tyt config --dir ~/Videos` | Remember a new default folder |
| `tyt get 5oULEuOoRd0 -d ./clips` | Override the folder once |
| `tyt info 5oULEuOoRd0 -b none` | Use no browser cookies on this request |
| `tyt config -b none` | Restore public access |
| `tyt config -b auto` | Opt into automatic session selection without Google Chrome |
| `tyt login` | Print sign-in instructions |
| `tyt doctor --fix` | Recheck tools and repair missing ones |
| `tyt update` | Check for new releases |
| `tyt skill install` | Install or refresh the Codex skill |
| `tyt raw --help` | List native yt-dlp options |
| `tyt raw --list-formats "https://youtu.be/5oULEuOoRd0"` | Forward native options directly |

Use `--headless` or set `TYT_HEADLESS=1` to suppress interactive choices and local players. `--json` is also noninteractive. Session access can still require an operating system prompt. Choose `-b none` when all browser access must be avoided.

`tyt raw` uses native yt-dlp flags and configuration. Use it only with options you trust. Normal tyt commands ignore native configuration and use tyt settings. For repeatable scripts, pass the video ID as a separate argument and check the exit code. Only save content you have permission to download.
