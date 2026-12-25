# Project Improvements Tracker

This document tracks major feature implementations, architectural improvements, and the future roadmap. It serves as a central reference for comparing **Implementation Plans** vs **Actual Code**.

## ✅ Completed Improvements

### 1. Multi-Media Support (Media Extension Overhaul)
**Goal:** Extend FroYo to support TV Shows, Movies, and mixed media types while preserving Anime functionality.
-   **Core Plans:** [Media Extension Plan](archive/MEDIA_EXTENSION_PLAN.md), [TMDB Analysis](archive/TMDB_COMPATIBILITY_ANALYSIS.md)
-   **Status:** **Phases 1-4 Complete**.
-   **Key Implementations:**
    -   **(2026-12-24)** Movie cards now display existing title, artwork, synopsis and runtime immediately. Both layouts share one episode list. If a series request stalls, the panel uses known episode numbers or shows an unavailable message after eight seconds. Later results can still fill in metadata for the same title and season (`common/modals/details/episodeDetails.js:1–43`, `common/modals/details/DetailsModal.svelte:854,1008`). Regression tests live in `common/modals/details/__tests__/episodeDetails.test.mjs:1`.
    -   **Provider Abstraction:** Created unified `MediaProvider` interface and `common/modules/providers` registry to handle AniList, MAL, TMDB, and Trakt side-by-side.
    -   **TMDB Integration:** Implemented `fetchTMDB` in `sections.js` with "Recommended Option C" compatibility strategy (stubbing AniList fields) to prevent UI crashes.
    -   **Title Resolution:** Added `common/modules/resolver` with `AnimeParser`, `TVShowParser`, and `MovieParser` to intelligently route file searches based on naming patterns (e.g., "S01E05" vs "2024").
    -   **Unified Search & UI:** Consolidated redundant media type tabs into a single **Format Dropdown** (`searchByMediaType` refactor) and added Trailer support for TMDB items.

### 2. Robust HLS Playback & Smart Fallback
**Goal:** Prevent indefinite buffering/crashes on corrupted HEVC files.
-   **Plan:** Smart Fallback Implementation Plan
-   **Status:** **Fully Implemented**.
-   **Deviations:** Added active `stderr` monitoring in `transcoder.js` to detect "Error submitting packet to decoder" hangs and force-kill (`SIGKILL`) the process, triggering the `HandBrakeCLI` repair pipeline.

### 3. HLS Caching Architecture
**Goal:** Enable seeking, persistence, and efficient streaming.
-   **Plan:** [HLS Caching Plan](archive/HLS_CACHING_PLAN.md)
-   **Status:** **Implemented**.
-   **Implementation:**
    -   Transcode artifacts stored in `temp/froyo-transcode/{hash}`.
    -   Stateless serving of HLS playlists via `transcoder.js`.
    -   Persistent caching using content-based hashing (`filepath` + `mtime`).

### 4. Search & Performance Optimizations
**Goal:** Improve responsiveness and reduce API usage.
-   **Status:** **Implemented**.
-   **Features:**
    -   **TMDB Genre Caching:** `sections.js` caches genre lists per session, reducing API calls by ~99%.
    -   **Format Dropdown:** Refactored search routing to support single or multi-format queries efficiently.

### 5. Rebranding to FroYo
**Goal:** Transition from "Shiru" to "FroYo" for consistent branding.
-   **Status:** **Fully Implemented**.
-   **Key Implementations:**
    -   **Core Configs:** Updated `package.json`, `capacitor.config.js`, and electron configs.
    -   **Android Native:** Migrated `watch/shiru` directory structure to `watch/froyo`, updated `AndroidManifest.xml`, `strings.xml`, `build.gradle`, and `NativeBridge.java`.
    -   **Refactored Deep Links:** Converted all `shiru://` protocol handlers and links to `froyo://`.
    -   **UI Polish:** Updated all visible text, links, and the Update Modal to reflect the new brand.
    -   **Windows Icons:** Rebuilt the packaged app, window, and tray icons from the macOS app artwork in `electron/buildResources/icon.icns`. The unread tray icon uses the existing red badge. The crash dialog now uses the same icon as the main window.

---

## 🚧 Partial / In-Progress

### 1. Native Desktop Torrent Search Engine
**Goal:** Replace the hosted torrent-search dependency on desktop with a FroYo-native built-in search engine.
-   **Status:** **In Progress**.
-   **Plan:** [`docs/plans/2026-04-09-search-engine-v1.md`](/Users/nebulark/Documents/Workspace/PersonalProjects/FroYoflix_v2/docs/plans/2026-04-09-search-engine-v1.md)
-   **Tracker:** [`docs/plans/2026-04-09-search-engine-v1-tracker.md`](/Users/nebulark/Documents/Workspace/PersonalProjects/FroYoflix_v2/docs/plans/2026-04-09-search-engine-v1-tracker.md)
-   **Architecture Audit:** [`docs/plans/2026-04-09-provider-architecture-audit.md`](/Users/nebulark/Documents/Workspace/PersonalProjects/FroYoflix_v2/docs/plans/2026-04-09-provider-architecture-audit.md)
-   **Current Scope:**
    -   Electron-only rollout behind internal `useBuiltInSearchEngine` flag.
    -   `Nyaa` for anime, `YTS + Torrent Downloads` for movies, and `showRSS + Torrent Downloads` for TV.
    -   Fetching/parsing moved into Electron main-process IPC handlers.
    -   Existing torrent modal ranking, AniTomy parsing, dedupe, and peer scraping preserved after search.
    -   Anime query generation now uses a staged plan tuned to the old extension's behavior: preferred exact episode searches first, broader fallbacks later, and strict batch-only searches when batch mode is enabled.
    -   Torrent launch/queue now uses a dedicated `uri` field instead of overloading `link`, and the remaining episode/RSS/protocol callers have been aligned to that contract.

### 1. Managed Offline Library
**Goal:** Replace full download-folder scans with a managed filesystem + local index for offline browsing and playback.
-   **Status:** **In Progress**.
-   **Plan:** [`docs/plans/librarary_implementation.md`](/Users/nebulark/Documents/Workspace/PersonalProjects/FroYoflix_v2/docs/plans/librarary_implementation.md)
-   **Current State:**
    -   ✅ **(2026-12-24)** Provider outages no longer create unmatched records, and stale unmatched downloads are retried. Active downloads appear under Movies or Shows when their name has one catalog match, while their files stay protected (`common/modules/library/incomingMedia.js`, `common/modules/resolver/index.js:77`).
    -   ✅ **(2026-12-24)** Update Library sorts new Dump movies and episodes by title, release year and episode number. Ambiguous titles stay available for manual matching. Samples and trailers remain in place. A unique source folder can supply late subtitles (`common/modules/library/dumpResolver.js:50`, `common/modules/library/LibraryIngest.js:609,688`).
    -   ✅ **(2026-12-24)** Empty source folders are pruned after moves. Clean Dump uses the system Trash for folders containing only release extras, after confirmation. A second check protects new arrivals, links, videos, subtitles and unknown files (`electron/src/main/libraryFiles.js:91,124`, `common/routes/library/LibraryPage.svelte:53,156`).
    -   ✅ **(2026-12-24)** Indexed files and subtitles by item, files by absolute path, and episode ranges by individual episode in `common/modules/library/LibraryRepository.js:353`. Home and Search reuse a sorted catalog (`:799`). Related import records commit together through `common/modules/cache.js:604`. Search initially renders 48 results (`common/routes/library/LibrarySearch.svelte:19`).
    -   ✅ **(2026-12-24)** Update Library checks path, size and modification time, reconciles sidecars and missing media, and retains watch history (`common/modules/library/LibraryIngest.js:706,810`). Electron skips internal folders and symlinks, bounds file operations and preserves both copies on a name collision (`electron/src/main/libraryFiles.js:5,67`).
    -   ✅ **(2026-12-24)** Added live streaming and downloading labels and a Streaming search filter. The worker reports a selected streaming file and blocks removal while current (`client/core/webtorrent.js:116,772`). Incoming files require a released, complete torrent before import or manual matching (`common/modules/library/LibraryIngest.js:588,774`).
    -   ✅ Added IndexedDB `library` store support in `common/modules/cache.js` with DB version bump to `2`.
    -   ✅ Added Electron IPC handlers for `library:move`, `library:scan`, `library:exists`, and `library:hash` in `electron/src/main/app.js`.
    -   ✅ Added library repository / ingest / path sanitizer / search state modules under `common/modules/library/`.
    -   ✅ Redirected torrent cache storage to `.froyo/cache` and torrent payloads toward `.froyo/incoming/<infoHash>/`.
    -   ✅ Added Library navigation, Library Home, and Library Search routes with offline section/search UX.
    -   ✅ Added managed-library playback lookup and local watch-state updates in `MediaHandler.svelte` and `PlayerPage.svelte`.
    -   ✅ Added search-driven manual metadata matching for library files, including imported items with missing metadata and library card poster/menu actions for re-selecting metadata.
    -   ✅ Added grouped Library Show cards that open the existing show details/episode UI, with locally missing episodes rendered as disabled `Local version not available` entries.
    -   ✅ **(2026-04-10)** Added desktop embedded text-subtitle extraction for library playback — Electron now probes local media for text subtitle streams, extracts them into the canonical `Subtitles/` sidecar folder next to the managed file, and registers those files in the existing library subtitle store so normal sidecar subtitle playback can pick them up on the same session and future plays.
    -   ✅ **(2026-04-10)** Moved local-library subtitle extraction off the click-critical path and added a staged player startup overlay — opening a locally managed episode now navigates to the player immediately, shows a Netflix-style progress overlay while playback is being prepared, and lets extracted sidecar subtitles join the current session after the player is already open.
    -   ✅ **(2026-04-10)** Added a configurable built-in player startup buffer threshold — playback now waits for a default 30 seconds of prepared startup media before auto-starting, and the threshold is exposed in Player settings so it can be tuned or disabled (`0`) per user preference. For local HLS transcodes the startup loop now warms the transcoder during `/init` instead of waiting for the first playlist request to kick it off, reports explicit transcode phases through `/status`, treats the threshold as a minimum prepared-media requirement before attaching `hls.js`, and gives the player an explicit `startPosition` signal so brand-new playback starts at `0` while future resume logic can plug into the same path cleanly.
    -   ✅ **(2026-04-10)** Fixed the details-modal local play contract for library-backed TMDB movies — local-first playback lookup now uses the same normalized provider/media identity as library ingest (`tmdbId` for TMDB items) instead of relying on the display media object's transient `id`, which prevents first-click fallthrough into the torrent modal while metadata is still hydrating.
    -   ✅ **(2026-04-10)** Unified details-modal play routing so secondary `play-media` actions no longer bypass local availability — buttons that previously forced the torrent modal now flow through the same local-first `play(...)` decision path as `Watch Now`, keeping library-backed playback behavior consistent across controls.
    -   ✅ **(2026-04-10)** Updated the Windows GitHub release workflow to stage `ffprobe.exe` from the same FFmpeg archive as `ffmpeg.exe`, so packaged Windows builds have the explicit probe binary needed by subtitle extraction.
    -   ✅ **(2026-03-21)** Fixed season detection in `LibraryIngest.js` — added regex fallback (`SxxExx`) when the resolver doesn't return an explicit season number, preventing all TV episodes defaulting to season 1.
    -   ✅ **(2026-03-21)** Enhanced `LibrarySearch.svelte` with live poster hydration — unmatched/placeholder items auto-query the provider API (AniList or TMDB) using filename/folder heuristics so search results show real artwork instead of blank cards.
    -   ✅ **(2026-03-21)** Added `computeAllSections(limit)` to `LibraryRepository` — replaces 6 separate `listItems()` calls (6 × O(n) scans) with a single shared scan + version-keyed result cache (O(1) on re-navigation). Cache is invalidated atomically on every `setRaw` write.
    -   ✅ **(2026-03-21)** Added `LibraryLoading.svelte` full-screen overlay — shown immediately on page mount while `computeAllSections` runs in a deferred `setTimeout(0)`, eliminating the ~2 s blank freeze before first paint.
    -   ⚠️ Electron-first delivery: Android-side filesystem integration is still future work.
    -   ✅ Run `node common/modules/library/__tests__/indexing.test.mjs` from the repository root for temporary-folder scans, IndexedDB rollback, streaming guards, and a 10,000-item traversal check. The test uses fake IndexedDB and simulated torrent and provider events. Verified local playback before sorting and after a restart with a newly moved movie and a selectable subtitle track. A repeat update reported zero changed files in Electron. Same-session subtitle extraction and simultaneous playback of a growing torrent still need a live test.
-   **Deviations From Original Draft:**
    -   Removed the separate `libraryPath` setting for v1 and anchored the managed library at `torrentPathNew` to reduce migration complexity.
    -   Avoided a transient `libraryManaged` flag by persisting the managed incoming path in torrent cache metadata instead.
    -   Update Library supersedes the destructive rebuild. It still discovers the whole root to recover an empty index. An unchanged video skips hashing and provider requests, so same-size edits with an unchanged modification time require a manual match or a timestamp change.
    -   Only the manual inbox bypasses torrent completion checks. Unknown torrent folders stay in place because a preallocated partial file can already have its final size.

### 2. Intelligent Bitrate Selection
**Goal:** Allow users to choose video quality (e.g., 720p) to save bandwidth/CPU.
-   **Status:** **Frontend Only**.
-   **Current State:**
    -   ✅ **Frontend:** `PlayerPage.svelte` includes the 1080p/720p/480p UI.
    -   ❌ **Backend:** `transcoder.js` currently ignores the `quality` parameter.

### 3. TV Schedule Integration
**Goal:** Show upcoming TV episodes in a calendar view.
-   **Status:** **Partial / Rolled Back**.
-   **Context:** Backend logic exists in `sections.js` (`fetchTVSchedule`), but frontend integration was rolled back due to debugging complications. Code remains available for future re-integration.

### 4. TMDB Recommendations Interaction
**Goal:** Make TMDB recommendation cards interactive (clickable) like AniList cards.
-   **Status:** **In Progress**.
-   **Current State:**
    -   ❌ **Static:** Recommendations are currently static images without click handlers.
    -   **Plan:** [Implementation Plan](archive/IMPLEMENTATION_PLAN.md)
    -   **Implementation:**
        -   Update `tmdb-api.js` to return formatted `Media` objects.
        -   Update `DetailsModal.svelte` to use `SmallCard` for TMDB items.

---

## Future Roadmap

See [ROADMAP.md](ROADMAP.md) for planned features and investigations.
