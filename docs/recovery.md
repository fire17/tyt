# Recovery and failure cases

| Condition | Action | Override or recovery |
| --- | --- | --- |
| Unknown flag, host, quality or result index | Reject before saving | Use the original YouTube URL or a plain search phrase |
| No TTY or JSON mode | Never prompt or pick a search hit implicitly | Supply a video URL or pass explicit indices |
| Missing or broken tool | Probe the binary, stage a verified replacement in user storage | Set TYT_OFFLINE=1 to disable tool downloads |
| Old extractor | Check stable releases daily and refresh once after extractor failures | Run tyt update immediately |
| Locked browser or expired session | Default to public access. Only use browser sessions on request. Auto excludes Google Chrome | Set a specific profile, run tyt login, finish sign-in and retry |
| Private video or region limit | Report the service error | Use an account with legitimate access |
| Interrupted transfer or existing file | Resume partial work and protect completed files | Change the destination for a second copy |
| Corrupt preferences | Stop and show the file path | Move it aside and run tyt config |
| Another app uses yt-dlp | Keep normal tyt commands isolated from native config | Plain yt-dlp continues using its own preferences |
| No free space, blocked network or rate limit | Bound retries and keep installed working versions | Resolve the underlying issue before retrying |

The release installer manages its own executable. The explicit raw command uses native settings. A source checkout stays on the commit you selected.
The updater trusts the named upstream GitHub release accounts and the official Node distribution over HTTPS. Digests detect incomplete or mismatched assets. They do not protect against a compromised publisher.

When GitHub's anonymous API is rate-limited, tyt reads the public release tags and checksums for tyt and yt-dlp. Missing FFmpeg tools can bootstrap from a pinned release. Existing FFmpeg builds stay in place until regular checks resume. No GitHub credentials are required. On older releases, rerun the public installer to upgrade if the API is unavailable.
