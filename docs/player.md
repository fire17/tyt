# Control tyt from another app

Run one tyt process per media item. Any number of local controllers can share its position, volume and play state. The controllers send commands to the same ffplay instance. There is no automatic browser launch.

## Direct playback from Bun

Use `play` for an ffplay session without the Mini controller. The first argument can be a URL or an ID. Set `first: true` to treat it as search text. Public mode can start search and installed extraction tools together. Set `browser: "none"` to prevent use of any saved session. Call `browsers()` to show possible sources before the user chooses one. No browser is launched. The optional extension requires `browser: "chrome"`.

```ts
import { play } from "./src/client"
const start = performance.now()
await play("design of experiments", {
  first: true,
  fresh: true,
  onStage(stage) {
    console.log(stage, Math.round(performance.now() - start), "ms")
  }
})
```

`onStage` can report `selected`, a resolver stage (`bun`, `chrome`, `yt-dlp` or `cached`), `resolved`, `buffered`, `fallback` and `playing`. The Bun resolver verifies opening bytes for public tracks and for tracks from the [optional Chrome connection](cli.md#optional-chrome-connection). A `chrome-miss` event indicates that the connection returned no usable selection. A browser-backed yt-dlp fallback may start concurrently in auto mode. Only `playing` confirms an advancing decoder clock. No media links or credentials appear in these events. For independent seeking, volume control and shared state, use Mini.

## Audio pipe for apps

Use this when the app owns its decoder. Pass each argument separately and close stdin. Connect stdout to the decoder and read stderr separately. This path never launches ffplay or a browser and writes no media file.

```sh
tyt play VIDEO_ID -a --stdout --headless --browser none | ffmpeg -nostdin -v error -xerror -i pipe:0 -map 0:a:0 -f null -
```

The example decodes to a null sink for verification. Check **both** process exit codes. Use `set -o pipefail` in Bash or Zsh to catch pipeline failures. For search, replace `VIDEO_ID` with `"search terms" -1`. The Bun API offers `stream(id, async bytes => { await consumer.write(bytes) }, { quality: "uhq", browser: "none" })`. For an audio search, pass the query and add `first: true`.

- Treat the bytes as the original source container. Let the decoder detect WebM, MP4 or another supported audio format. The pipe does not contain raw PCM.
- Direct audio uses the same resolver as Quick Play. An existing approved Chrome connection requires an explicit `--browser chrome` selection. Public mode skips all browser sessions. When the top track cannot be read directly, yt-dlp can select bestaudio before the pipe starts.
- To inherit the user's choice, omit `--browser` and the Bun `browser` option. Use `tyt hybrid status --json` for setup UI. The `enabled` flag indicates a saved fallback and `detected` reports a standard profile location. Neither verifies login. With `tyt hybrid on firefox`, tyt handles a sign-in challenge inside the same request using just that profile. Apps should neither select a browser on the user’s behalf nor assume a particular browser is installed. Use `--browser none` when session access is prohibited.
- Exit 0 means the stream finished. Exit 2 with `SIGN_IN_REQUIRED` on stderr means the service requires a working session. Show the message and offer a session choice only with the user’s consent. Never retry automatically with another account.
- If transfer fails after the first byte, discard the partial stream. tyt will not append a second container. Start a new request to retry.

## Try Mini

```sh
tyt mini "https://www.youtube.com/watch?v=5oULEuOoRd0" -q 720p
tyt mini "design of experiments" -1 -a --volume 35
tyt play 5oULEuOoRd0 --mini --start 90 --paused
```

Use the terminal or follow the private **Mini controls** link for the small visual controller. It has a timeline, elapsed and total time, ten-second skip buttons, play, pause, mute, volume and rewind. The link controls the existing local output. Opening it twice creates two synchronized controllers.

| Terminal key | Action |
| --- | --- |
| Space | Play or pause |
| ← / → or J / L | Jump back or ahead ten seconds |
| ↑ / ↓ or + / − | Change volume by five points |
| M | Mute or restore the previous level |
| 0–9 | Jump to 0–90% of the duration |
| Q or Ctrl+C | Close the player and session |

Use the terminal keys with the **terminal focused**. Closing just the native video window leaves the session available to resume. The visual controller's square button stops playback and rewinds. Close the session when finished.

## Prepare before the first click

Use `tyt mini VIDEO_ID --preload --json` when the user chooses a video. Wait for the single JSON line before enabling Play. This prepares the beginning of both tracks and leaves playback paused. Then send `{"action":"play"}`. No browser is launched. A seek beyond the prepared bytes can still take network time.

For an app that calls the CLI in separate processes, invoke `tyt warm "query" -1 -q 720p --json` on selection. Check for `ready: true` and pass its `id` to `tyt play ID -q 720p` with the same browser preference. Search entries expire after 90 seconds. Video entries and the opening bytes of each selected track (up to 192 KiB for direct playback or 384 KiB for Mini and `warm`) are held in a bounded local RAM cache for up to ten minutes. Use `--fresh` to refresh and `tyt cache clear` to discard shared data.

Bun apps can call `await warm(id, { quality: "720p" })` before `play` in the same process. The library uses its own in-process cache. Set `preload: true` and `paused: true` on `startSession` to prepare a session directly.

## Start a session from an app

```sh
tyt mini "design of experiments" -1 -q 1080p --json
```

Pass arguments individually. Read **one line** from stdout and keep the child running. Waiting for EOF will block until shutdown. The line contains `baseUrl`, `token`, `url` (the ready-made controller) and `state`. On setup failure it contains `error` and `code` and the process exits. Mini starts paused with `--json`, `--headless`, `TYT_HEADLESS=1` or `--paused`. An explicit `play` command starts ffplay. Use `-a` for no-display original audio.

The server listens only on IPv4 loopback, on an automatically allocated port. Use `Authorization: Bearer <token>` on all three routes. Send commands with `Content-Type: application/json`. Keep the token and controller URL private. Neither should be logged or sent to a remote server. A separate browser origin cannot connect directly. For a web app, keep the token in the local backend and forward only trusted controls. No sign-in cookies or signed source URLs are returned by the control API.

| Request | Response |
| --- | --- |
| `GET /v1/state` | Current snapshot |
| `POST /v1/control` | Updated snapshot after the action is accepted |
| `GET /v1/events` | Server-sent events with an initial snapshot, changes and progress about four times per second |

| JSON command | Meaning |
| --- | --- |
| `{"action":"play"}` | Start, resume or replay from the end |
| `{"action":"pause"}` | Save the current position and pause |
| `{"action":"toggle"}` | Toggle play and pause |
| `{"action":"seek","seconds":90.5}` | Seek to an absolute position in seconds |
| `{"action":"skip","seconds":-10}` | Jump relative to the current position |
| `{"action":"volume","value":35}` | Set an integer level from 0 to 100 and unmute |
| `{"action":"mute","value":true}` | Mute without losing the previous level. Use `false` to restore it |
| `{"action":"stop"}` | Stop and rewind while keeping the session available |
| `{"action":"close"}` | Stop ffplay, invalidate the token and exit |

The snapshot has `position` and `duration` in seconds, `volume` (default 70), `muted`, `status`, `error`, `id`, `title`, `channel`, `thumbnail`, `quality`, `formatId` and `audioOnly`. Seeking clamps to the duration. Paused seeks stay paused. At the end, play restarts from zero. Valid states are `paused`, `buffering`, `playing`, `ended`, `error` and `closed`. An accepted command can still be buffering. Watch for `playing` or `error`. Invalid commands return HTTP 400, invalid credentials or origins return 403, and non-JSON commands return 415.

## Example in Python

This example uses the standard library. Replace the two sample actions with handlers for your own controls.

```python
import json, subprocess, urllib.request

with subprocess.Popen(
    ["tyt", "mini", "5oULEuOoRd0", "--json", "-q", "720p"],
    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, text=True
) as player:
    session = json.loads(player.stdout.readline())
    if "error" in session:
        raise RuntimeError(session["error"])

    def request(command=None):
        path = "/v1/control" if command else "/v1/state"
        body = json.dumps(command).encode() if command else None
        req = urllib.request.Request(session["baseUrl"] + path, data=body,
            headers={"Authorization": "Bearer " + session["token"],
                     "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=5) as reply:
            return json.load(reply)

    try:
        request({"action": "seek", "seconds": 42})
        request({"action": "volume", "value": 35})
        print(request()["position"])
        # Call request({"action": "play"}) when the user presses Play.
    finally:
        try:
            request({"action": "close"})
        except OSError:
            player.terminate()
```

## Bun client

From a source checkout you can own a session directly. Pass `session.info` to a second trusted local process to let it use `connectPlayer`. It can also connect to the JSON descriptor printed by the CLI.

```ts
import { startSession, connectPlayer } from "./src/client"
const session = await startSession("5oULEuOoRd0", { paused: true, quality: "720p" })
const remote = connectPlayer(session.info)
const unsubscribe = session.subscribe(s => console.log(s.position, s.duration))
try {
  await remote.seek(42)
  await remote.volume(35)
  await remote.play()
  for await (const s of remote.events()) {
    if (["closed", "ended", "error"].includes(s.status)) break
    // Update your progress bar here.
  }
} finally {
  unsubscribe()
  session.close()
  await session.closed
}
```

The local session also offers synchronous `snapshot()` and `command({...})`. Remote methods include `state()`, `play()`, `pause()`, `seek(seconds)`, `skip(seconds)`, `volume(level)`, `mute(boolean)`, `stop()`, `close()` and `command({...})`. Use `events(signal)` with an AbortSignal to cancel the subscription.

## Playback details

- Mini requires a local ffplay with lavfi, movie and amovie support. Check `tyt doctor` or set `TYT_FFPLAY`. No package dependencies are added.
- Seekable playback uses on-demand media with known duration and direct tracks. Some formats, live streams and playlists are unavailable. If a source expires, create a fresh session using the last position as `--start`.
- Mini keeps source addresses in memory. It reads bounded ranges, aligns separate audio and video and reads the clock from ffplay. Pause releases the decoder and closes the video window. Resume, seek and active volume changes reopen it at the requested position, with a brief buffering delay. Send slider changes on release. Changes through ffplay’s own window shortcuts are outside the control API, so use Mini’s controls for synchronized state.
- Plain `tyt play`, `--link` and `--stdout` keep their existing behavior. Use Mini for shared controls.
