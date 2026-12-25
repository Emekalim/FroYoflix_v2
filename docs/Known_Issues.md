# Known & Resolved Issues

> **Scope:** Development-time issues — bugs found during local development, test failures, and non-critical behavioral quirks.
> Add new issues here. For issues that only appear in production builds (packaged app), use `production_known_issues.md`.
>
> **Status tags:** `RESOLVED` · `IN PROGRESS` · `MONITORING` · `BLOCKED`
>
> **Adding an entry:** Include file paths and line numbers, the root cause, and any failed approaches tried.

This document tracks technical hurdles, their root causes, and implemented solutions.

## Development checks on 2026-12-24

- **BLOCKED** — Trakt returned HTTP 403 for search, trending, mapper and ID lookup in `common/modules/providers/__tests__/run-all.mjs:75–79`. Using `node --env-file=.env` resolved the missing configuration errors from plain Node. The four live requests still failed.

- **BLOCKED** — The AnimeTosho extension returned HTTP 429 on desktop startup across restarts (`common/modules/extensions/manager.js:361`). The local Library scan and player remained available.

## ✅ Resolved Issues

### ESLint 9 flat configuration (2026-12-24)

**RESOLVED** — Replaced the legacy `.eslintrc` config (which failed under ESLint 9 with a circular plugin schema error when loading `eslint-plugin-svelte` v3) with `eslint.config.mjs` and added `"lint": "eslint ."` to `package.json`. Filtered out `import/*` rules until `eslint-plugin-import` is upgraded for ESLint 9 context APIs. Full repo lint (`pnpm exec eslint .`) runs cleanly with 0 config/schema/parse errors.

### The Invite missing from Library while playing (2026-12-24)

**RESOLVED** — `GeneralMatcher.match` turned TMDB request failures into a `null` match, so ingest stored a matchable file as unmatched (`common/modules/resolver/matchers/GeneralMatcher.js:34–40,66–68`). The resolver now marks those failures retryable and ingest leaves the file for the next scan (`common/modules/resolver/index.js:77–89,116`, `common/modules/library/LibraryIngest.js:671`). Unchanged unmatched files outside Dump were never retried. They are now (`common/modules/library/LibraryIngest.js:722–724`). The resolver also searched TMDB three times per file, once per threshold. It now scores each parse once. A live run matched `The.Invite.2026.1080p.WEBRip…mp4` to TMDB 950028 with a score of 65.

**RESOLVED** — An active torrent appeared only as a release name under Incoming Downloads. Movies and Shows now include downloads whose names match one catalog title (`common/modules/library/incomingMedia.js`, `common/routes/library/LibraryPage.svelte:41`, `common/routes/library/LibrarySearch.svelte:211`). Unmatched records for torrents the client still holds are hidden from manual matching.

**RESOLVED** — `.froyo/incoming/683c8e8f…` holds a complete copy of The Invite, but the torrent client no longer tracks it and `.froyo/cache` has no metadata for it. `verifyOrphanDownload` now admits orphaned incoming folders only when `.froyo/cache/<hash>` is absent, every file is settled (`mtime` age >= 10 minutes), no large file is sparsely allocated, and zero-region sampling passes (`electron/src/main/libraryFiles.js:70`, `electron/src/main/app.js:395`, `common/modules/library/LibraryIngest.js:603,800,920`). Covered by unit test `common/modules/library/__tests__/indexing.test.mjs`.

### Kotonoha no Niwa details panel (2026-12-24)

**RESOLVED** — The movie header and recommendations loaded, but the right panel stayed blank. Waiting for every external episode lookup caused failed requests to reject the whole list. Polling for a nonempty mobile list could wait forever. The compiled component reproduced both failures with mocked providers. The loader now displays known movie details immediately, handles failed episode requests and ignores stale results when switching titles (`common/modals/details/components/EpisodeList.svelte:102,264–301`, `common/modals/details/episodeDetails.js:27`). Verified the 46-minute movie card in Electron after reloading the app.

### Dump sorting and library posters (2026-12-24)

**RESOLVED** — Comparing size and modification time alone skipped previously unmatched releases. Update Library now retries them when the Dump resolver changes (`common/modules/library/LibraryIngest.js:706`). The original filename-only match missed language tracks in Subs folders. Grouping tracks by release and tracking their origin also recovers late subtitles (`common/modules/library/LibraryIngest.js:609,688`).

**RESOLVED** — Newly imported cards could throw while reading `format` after restarting Electron. The shared cache had no entry for some local snapshots. Library posters now use their normalized stored metadata directly (`common/components/cards/SmallCard.svelte:27`, `common/routes/library/components/LibraryPosterItem.svelte:14`, `common/modules/library/LibraryRepository.js:87`).

### Library indexing and incomplete downloads (2026-12-24)

**RESOLVED** — A section cache still left each cold item lookup scanning cloned records. Keyed lookup and transactional writes now avoid those repeated traversals (`common/modules/library/LibraryRepository.js:353,740`, `common/modules/cache.js:604`). Checking only the Refresh button's skip list also missed full rebuilds and stopped partial torrents. The shared import guard now checks completion and active ownership before scanning or moving incoming files (`common/modules/library/LibraryIngest.js:588,774`).

**RESOLVED** — Selecting a newly imported movie repeatedly fetched recommendations. Recommendation cache writes cleared the active selection when its ID was absent, and an overlapping AniList ID could display another title. The details view now keeps the local snapshot and title lookup respects TMDB metadata (`common/modals/details/DetailsModal.svelte:116–131`, `common/modules/anilist.js:843–848`). Verified local playback after restarting the desktop build.

### Fresh builds failed after the Matroska dependencies were removed from npm

**RESOLVED** — Windows CI received `ERR_PNPM_FETCH_404` for `matroska-metadata@1.0.8`. Its pinned `ebml-iterator@1.0.5` dependency was also unavailable. `client/package.json:6` now directs frozen installs to copies of the original sources in `client/vendor/`. The npm and Yarn registry endpoints both returned 404 for the pinned releases.

### Windows native build could not find a supported Visual Studio

**RESOLVED** — The Node 22 toolchain could not build `@paymoapp/electron-shutdown-handler` on `windows-latest`, where the runner provided Visual Studio 2026. `.github/workflows/main.yml:19` uses the Windows Server 2022 image, which provides Visual Studio 2022.

### Electron packaging mirror returned 404

**RESOLVED** — The package mirror returned 404 for Electron 39.2.7 artifacts. `electron/package.json:24` keeps the pinned version, and electron-builder downloads its binaries from the official Electron releases.

### Last Watched Reused the Active Now Playing Toggle
> **Status**: **RESOLVED**
> **Resolution**: Split retained `Last Watched` clicks from active `Now Playing` clicks so history state always opens the details modal first.
> **Implementation**: `common/modules/nowPlayingNavigation.js:8-44`, `common/components/navigation/Sidebar.svelte:171-193`, `common/components/navigation/Navbar.svelte:18-27`

**Issue Description:**
After the Now Playing toggle behavior was corrected, the shared nav button still reused that same handler while the playback store was in retained-history mode (`display: true`). Clicking **Last Watched** could therefore behave like active playback navigation instead of opening the media description modal.

**Symptoms:**
- Clicking **Last Watched** could route into the full player flow instead of the description/details modal.
- The nav entry still carried player-page active state even when it represented retained history rather than an active playback session.

**Technical Root Cause:**
- `common/modules/nowPlayingNavigation.js:8-36` handled all nav clicks as active playback, without checking whether the media store was in retained-display mode.
- `common/components/navigation/Sidebar.svelte:173-187` and `common/components/navigation/Navbar.svelte:20-27` derived maximized-player state directly from the current page, even when the entry was really the retained **Last Watched** shortcut.
- `common/modals/details/DetailsModal.svelte:306-315` also treated retained `display: true` history state as if it were already-active playback, so replaying that same title could short-circuit straight back to the player without re-entering the normal Now Playing transition.

**Implemented Solution:**
1. `openNowPlaying(...)` now short-circuits to `openNowPlayingDetails(...)` whenever the retained playback state has `display: true`.
2. The sidebar and navbar now derive a dedicated `lastWatched` flag, suppress player-page active routing in that mode, and keep the History icon/text tied to the details-modal behavior.
3. `DetailsModal.svelte` now ignores retained `Last Watched` state when checking whether a title is already playing, so replaying the same title re-enters the normal play flow and restores the regular Now Playing icon/behavior.

**Lessons Learned:**
- The shared playback nav item represents two distinct states: active playback and retained history. Routing logic needs to branch on that state explicitly instead of assuming the button always targets the player.
- UI active-state helpers should key off semantic state, not just the current route, when a single control serves multiple modes.

### 1. HEVC Playback & Transcoding Stalls
> **Status**: **RESOLVED**
> **Resolution**: Implemented Smart Fallback with HandBrake repair + Persistent Storage.
> **Implementation**: See [Improvements Tracker - Item 2 & 4](./Improvements_Tracker.md)

**Issue Description:**
Video playback buffers indefinitely or freezes at a specific timestamp (approx. 30:00) for certain HEVC (H.265) encoded files. Transcoding logs reveal critical decoder errors at this point.

**Symptoms:**
- **Playback**: Video plays normally until ~30 minutes, then buffers forever or freezes on a single frame.
- **Transcoder**: 
    - **Hardware Mode (`videotoolbox`)**: Fails with `Error submitting packet to decoder` and aborts.
    - **Software Mode (`libx264` + `hevc` decoder)**:
        - Without error flags: Freezes/loops on the last valid frame or outputs empty (1KB) segments.
        - With aggressive error flags (`+discardcorrupt`): Still crashes with `Invalid data found when processing input`.
- **Logs**:
    ```text
    [FFmpeg] [hevc @ 0x...] Error parsing NAL unit #0.
    [FFmpeg] [vist#0:0/hevc @ 0x...] Error submitting packet to decoder: Invalid data found when processing input
    ```

**Technical Root Cause:**
The source file contains **severe bitstream corruption (`Invalid NAL unit`)** around the 30-minute mark. 
- **FFmpeg's `hevc` decoder** is strict and considers this corruption fatal, causing the demuxer or decoder to abort the entire stream processing.
- **Hardware Decoders (VideoToolbox)** are even stricter and often crash or reset the hardware pipe when encountering invalid NAL units (as noted in FFmpeg regression tickets).

**Why VLC Plays It (Detailed Breakdown):**
VLC Media Player's resilience comes from its unique architecture around **libavcodec**:
1.  **Custom Packetizers**: VLC uses its own "packetizer" modules that sit *before* the decoder. These modules analyze the raw bitstream (NAL units in HEVC) and can fix timestamps, discard invalid data, or repackage frames *before* passing them to `libavcodec`. FFmpeg's `hevc` decoder often receives the raw stream directly from the file demuxer.
2.  **Error Concealment**: VLC enables specific `libavcodec` flags like `AV_CODEC_FLAG2_FAST` and internal error concealment strategies that prioritize *showing something* over showing *correct* data. Standard FFmpeg builds often default to strict correctness.
3.  **Frame Dropping**: When VLC detects a corrupted frame, it silently drops it and immediately renders the *previous* frame again until the next valid keyframe arrives. FFmpeg's transcoding pipeline tries to decode every frame to maintain sync, leading to the crashes/freezes we see.

**OS Isolation & Cross-Platform Analysis:**
-   **Partially**: The specific crash `Error submitting packet to decoder` was triggered by **VideoToolbox**, which is the hardware acceleration framework exclusive to **macOS**.
-   **Ideally**: On **Windows** (using `DXVA2`/`D3D11VA`) or **Linux** (`VAAPI`/`NVDEC`), the hardware driver *might* handle the corruption more gracefully (e.g., showing a green block instead of crashing), or it might crash just as hard.
-   **Software Reality**: However, since our *software* decoding attempt (`libx264` + standard `hevc` decoder) also failed with `Invalid data` on macOS, this indicates the **bitstream corruption is severe enough to crash the standard cross-platform FFmpeg decoder**. Therefore, this file would likely fail on Windows and Linux FFmpeg builds as well.

**Implemented Solution:**
**Smart Fallback** to `HandBrakeCLI` has been implemented in [transcoder.js](../electron/src/main/transcoder.js). It detects the decoder crash, kills the FFmpeg process, and triggers a repair.

**Update (2026-02-11): Repair Loop & Performance**
> **Status**: **RESOLVED**
> **Issue**: Repair would loop indefinitely because the repaired file was deleted with cache.
> **Fix**: Implemented `froyo-repair` persistent directory.
> **Optimization**: Repaired files are now **Stream Copied** (`-c copy`) for instant playback.

**Repair Performance & Limitations:**
-   **Speed**: The `HandBrakeCLI` repair process performs a full re-encode to ensure a clean file structure. On typical hardware, this occurs at ~25-30fps (approx. 0.5x - 1x realtime), meaning a 2-hour movie may take 1-2 hours to repair.
-   **No Concurrent Streaming**: Users *cannot* watch the video while it is being repaired. The repair process must complete fully before HLS segmentation can begin on the safe file.
-   **Future Work**:
    -   Optimizing HandBrake presets (e.g., `Super Fast` or `Ultrafast`).
    -   Enabling hardware acceleration for the repair step itself.


### 2. Untrack Deletes Files
> **Status**: **RESOLVED**
> **Resolution**: Separated "Untrack" (safe) and "Delete" (destructive) actions.
> **Implementation**: Updated backend to support `deleteData` flag; added explicit "Delete" button in UI.

**Issue Description:**
The "Untrack" option in the torrent modal previously removed the torrent from the client **and** deleted the downloaded files from the disk without warning.

**Technical Root Cause:**
The `untrack` function unconditionally sent a message to the torrent worker which called `remove` with `{ destroyStore: true }`. This was a legacy default behavior that equated "untracking" with "complete removal".

**Implemented Solution:**
1.  **Backend**: Updated `untrack(hash, deleteData)` to accept a boolean flag. The worker now uses this flag to determine whether to pass `destroyStore: true` (delete files) or `destroyStore: false` (keep files).
2.  **Frontend**:
    -   **Untrack**: Now calls `untrack(hash, false)`. It removes the torrent from the client list but **preserves** user data.
    -   **Delete**: New red button added. Calls `untrack(hash, true)` to explicitly delete the torrent and its data.


### 3. Torrent Modal Inaccurate Metadata
> **Status**: **RESOLVED**
> **Resolution**: Fixed string size parsing and normalized date handling in `handler.js`.
> **Implementation**: Updated `normalizeResult` to correctly parse string-based file sizes and invalid date formats.

**Issue Description:**
The Torrent Modal displayed search results with "0 B" size and incorrect dates because the application failed to parse specific metadata formats returned by extensions.

**Technical Root Cause:**
The `normalizeResult` function in `handler.js` failed to parse string-based size fields (e.g., "1.81 GiB") and non-standard date strings, causing them to default to zero or the current time.

**Implemented Solution:**
Updated the result normalization logic to:
1.  **Sizes**: Detect and parse string-based size fields into bytes.
2.  **Dates**: Parse various date string formats and handle edge cases (like year 2001 defaults) to ensure accurate upload dates are displayed.

### 4. Persistent Zombie FFmpeg Processes
> **Status**: **RESOLVED**
> **Resolution**: implemented Explicit Lifecycle Management.
> **Implementation**: 
> 1.  **Backend**: `transcoder.js` now includes a `safeCleanup()` method to kill zombie processes from previous runs/versions on startup. Added `DELETE /stop` endpoint.
> 2.  **Frontend**: `PlayerPage` now calls `/stop` when switching videos, but *allows* background transcoding when navigating away (removed `onDestroy` kill).
> 3.  **Resumption**: Added safety check to restart transcoding if a playlist exists but the process is dead (stalled state).

**Issue Description:**
`ffmpeg` processes spawned for HLS transcoding persist even after the user quits the app or previous versions left "zombie" processes (e.g., from legacy "Shiru" builds).

**Technical Root Cause:**
Lack of explicit process termination signals from the frontend and no startup cleanup logic to handle orphaned processes from crashed/force-quit sessions.

---

### 5. HandBrake Repair Triggered by Stop (False Positive)
> **Status**: **RESOLVED**
> **Resolution**: Implemented "Intentional Stop" State Tracking.
> **Implementation**: Updated `transcoder.js` to track explicit stop requests and ignore resulting `SIGKILL` errors.

**Issue Description:**
Stopping playback or closing the application inadvertently triggered the "Smart Fallback" `HandBrakeCLI` repair mechanism, causing high CPU usage on a healthy file.

**Symptoms:**
-   User navigating away from a video or closing the app caused a background `HandBrakeCLI` process to start.
-   Logs showed `ffmpeg was killed with signal SIGKILL` followed by `Critical failure detected. Initiating Smart Fallback repair...`.

**Technical Root Cause:**
The `error` event handler in `transcoder.js` was designed to catch *decoder crashes* which often manifest as the process killing itself (or being killed by the OS) with `SIGKILL`. The handler did not distinguish between an **unintentional crash** (which needs repair) and an **intentional stop** (triggered by `stop()` or the `/stop` endpoint) which also uses `SIGKILL` for immediate termination.

**Regression Root Cause (2026-06-09):**
The intentional-stop fix in [`electron/src/main/transcoder.js`](../electron/src/main/transcoder.js) was incomplete: `removeActiveTranscode()` cleared `intentionalStops` before the single-audio `error` handler and multi-audio `close` handler could inspect it. That ordering caused normal handoffs and shutdown kills to lose the stop marker and fall back into the HandBrake repair path even on healthy files.

**Implemented Solution:**
1.  **State Tracking**: Introduced `this.intentionalStops = new Set()` in the `Transcoder` class.
2.  **Flagging**: When `stop()` or `DELETE /stop` is called, the specific file hash is added to `intentionalStops` *before* sending the kill signal.
3.  **Conditional Handling**: The termination handlers now consume `intentionalStops` before evaluating repair eligibility, and `removeActiveTranscode()` no longer clears that state preemptively.
4.  **Repair Gating**: HandBrake repair now requires explicit decoder/corruption evidence (`Error submitting packet to decoder` or `Invalid data`) instead of treating every `SIGKILL` or non-zero exit as file corruption.

### 6. Genre Filter Mismatch (TMDB)
> **Status**: **RESOLVED**
> **Resolution**: Implemented Strict Filtering & Advanced Genre Mapping.
> **Implementation**: Updated [sections.js](../common/modules/sections.js) to map AniList genres to TMDB equivalents (e.g., Action -> Action & Adventure) and enforcing strict filtering on API and client side.

**Issue Description:**
Movies and TV Shows appeared in genre filters (e.g., "Sports", "Mecha", "Sci-Fi") but did not have that specific genre tag listed on their details page. This was due to:
1.  **Genre Mapping Gaps**: TMDB uses combined genres for TV (e.g., "Action & Adventure") while AniList uses separate ones.
2.  **Fallback Behavior**: When no matching genre ID was found (e.g., "Mecha"), the API request fell back to "Trending", returning irrelevant popular shows.

**Implemented Solution:**
1.  **Strict Filtering**: If a user selects a genre and no matching TMDB ID exists, the system now returns **0 results** instead of falling back to trending.
2.  **Smart Mapping**:
    -   Mapped `Action`, `Adventure` -> `Action & Adventure` (TV)
    -   Mapped `Sci-Fi`, `Fantasy` -> `Sci-Fi & Fantasy` (TV)
    -   Mapped `War` -> `War & Politics` (TV)
3.  **Client-Side Parity**: Updated client-side filtering to respect these mappings even when using the search endpoint.

## Known Issues
### 1. Player State Glitch on Error
> **Status**: **MONITORING**
> **Resolution**: Implemented robust cleanup in `PlayerPage.svelte` (try/finally, src removal).
> **Note**: Needs robust testing across various error scenarios before closing.

**Issue Description:**
If a video fails to play (e.g., transcoding error or network issue), the player may get "stuck" in a broken state. Subsequent attempts to play *any* video (even healthy ones) fail because the previous video's state is not fully cleared. This often manifests as the player unexpectedly opening the Torrent Modal instead of playing a local file.

**Symptoms:**
-   After a playback error, clicking another episode results in an infinite loading spinner or black screen.
-   The player debug logs might show it trying to attach to the *previous* HLS instance or video source.
-   **Specific Behavior**: The `<video>` element trigger an `ended` event immediately upon error/load failure. This event is bound to `tryPlayNext()`, which attempts to play the next episode. If the playlist state is invalid (due to the error), `playNext` falls back to `openTorrentModal()`, confusing the user.

**Technical Root Cause:**
1.  **Event Listener Race Condition**: The `<video>` tag has `on:ended={tryPlayNext}`. When `setCurrent` fails or the video source is invalid, the browser or HLS.js may fire `ended`.
2.  **Improper Cleanup**: `hls.destroy()` is called at the *start* of `setCurrent`, but if an error occurs *during* setup (transcoder failure), the old HLS instance might still be attached or ghost events might fire.
3.  **Persistent Src**: The `video.src` attribute is not forcibly cleared (`removeAttribute`) before starting a new HLS load, causing the player to potentially try reloading the broken URL.

**Implemented Fix:**
-   Wrapped `setCurrent` in `try...catch...finally`.
-   Explicitly destroying `hls` and removing `video.src` at start.
-   Preventing ghost state by nullifying variables on error.







