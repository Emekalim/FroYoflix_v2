<script>
  import { activeInfoHashes, incomingItems } from '@/modules/library/downloads.js'
  import { incomingMedia, resolveIncomingMedia } from '@/modules/library/incomingMedia.js'
  import { cache } from '@/modules/cache.js'
  import { getCanonicalTitle } from '@/modules/library/pathSanitizer.js'
  import { libraryRepository, libraryVersion } from '@/modules/library/LibraryRepository.js'
  import { loadedTorrent, seedingTorrents, stagingTorrents } from '@/modules/torrent.js'
  import { openLibraryItemDetails, playLibraryItem, playLibraryShowItem } from '@/modules/library/playback.js'
  import { getProvider } from '@/modules/providers/index.js'
  import GeneralMatcher from '@/modules/resolver/matchers/GeneralMatcher.js'
  import MovieParser from '@/modules/resolver/parsers/MovieParser.js'
  import LibraryCard from '@/routes/library/components/LibraryCard.svelte'
  import LibraryPosterItem from '@/routes/library/components/LibraryPosterItem.svelte'
  import { debounce } from '@/modules/util.js'
  import { FilterX, SearchX } from 'lucide-svelte'

  export let search
  export let key

  let results = []
  let visibleCount = 48
  let filters = search.value

  const posterCards = new Map()
  const hydratedMediaIds = new Set()
  const movieMatcher = new GeneralMatcher()

  function basename(value) {
    return String(value || '').split(/[\\/]/).pop() || ''
  }

  function dirname(value) {
    const normalized = String(value || '').replace(/[\\/]+$/g, '')
    const parts = normalized.split(/[\\/]/)
    if (parts.length <= 1) return normalized
    parts.pop()
    return parts.join('/') || '/'
  }

  function hasPoster(media) {
    return !!(media?.coverImage?.extraLarge || media?.coverImage?.large || media?.coverImage?.medium)
  }

  function isPlaceholderMedia(media) {
    return !!(media?.__libraryPlaceholder || media?.coverImage?.extraLarge === './404_cover.png')
  }

  function getRecoveryProvider(item) {
    if (item?.provider === 'anilist' || item?.mediaType === 'anime') return 'anilist'
    if (item?.provider === 'tmdb' || item?.mediaType === 'movie' || item?.mediaType === 'tv') return 'tmdb'
    return null
  }

  function getLookupSource(item) {
    const filePath = item?.preferredFile?.absolutePath || item?.preferredFile?.canonicalPath || item?.absolutePath || ''
    if (item?.mediaType === 'movie') {
      return basename(dirname(filePath)) || basename(filePath) || item?.canonicalTitle || ''
    }
    return basename(filePath) || item?.canonicalTitle || ''
  }

  function buildPlaceholderMedia(item, provider) {
    const title = item?.canonicalTitle || getCanonicalTitle(item?.media || item?.mediaSnapshot) || 'Unknown Title'
    const format = item?.mediaType === 'tv' ? 'TV' : item?.mediaType === 'anime' ? 'TV' : 'MOVIE'
    const year = item?.media?.year || item?.mediaSnapshot?.year || null
    return {
      id: item?.mediaId || `${provider || 'local'}:${item?.itemId}`,
      title: { userPreferred: title, romaji: title, english: title, native: title },
      mediaType: item?.mediaType,
      source: provider === 'tmdb' ? 'TMDB' : provider === 'anilist' ? 'AniList' : 'LOCAL',
      format,
      type: format,
      year,
      seasonYear: year,
      coverImage: { extraLarge: './404_cover.png', large: './404_cover.png', medium: './404_cover.png', color: null },
      bannerImage: './404_banner.png',
      genres: [],
      tags: [],
      mediaListEntry: null,
      relations: { edges: [] },
      recommendations: { edges: [] },
      stats: { scoreDistribution: [] },
      airingSchedule: { nodes: [] },
      nextAiringEpisode: null,
      __libraryPlaceholder: true
    }
  }

  async function recoverTmdbMedia(item) {
    const provider = getProvider('tmdb')
    if (item?.provider === 'tmdb' && item?.mediaId) {
      return provider.getById(item.mediaId, item?.mediaType === 'tv' ? 'tv' : 'movie')
    }
    if (item?.mediaType === 'movie') {
      const rawSource = getLookupSource(item)
      const parsed = new MovieParser(rawSource).parse() || new MovieParser(item?.canonicalTitle || rawSource).parse() || {
        mediaType: 'movie', title: item?.canonicalTitle || rawSource, year: item?.media?.year || null
      }
      const res = await provider.search(parsed.title, { type: 'movie', year: parsed.year || undefined, limit: 10 })
      if (!res?.length) return null
      let best = null; let bestScore = -1
      for (const r of res) {
        const score = movieMatcher.calculateScore(parsed, r)
        if (score > bestScore) { bestScore = score; best = r }
      }
      return bestScore >= 60 ? best : null
    }
    if (item?.mediaType === 'tv') {
      const res = await provider.search(item?.canonicalTitle || getLookupSource(item), { type: 'tv', limit: 10 })
      return res?.[0] || null
    }
    return null
  }

  async function recoverAniListMedia(item) {
    const provider = getProvider('anilist')
    if (item?.provider === 'anilist' && item?.mediaId) return provider.getById(item.mediaId)
    const res = await provider.search(item?.canonicalTitle || getLookupSource(item), { limit: 10 })
    return res?.[0] || null
  }

  async function ensurePosterMedia(item) {
    const media = item?.media || item?.mediaSnapshot
    const mediaId = media?.id || item?.mediaId || item?.itemId
    if (!mediaId || hydratedMediaIds.has(mediaId) || (hasPoster(media) && !isPlaceholderMedia(media))) return
    hydratedMediaIds.add(mediaId)
    if (media) await cache.updateMedia([media])
    try {
      const providerId = getRecoveryProvider(item)
      let fetched = null
      if (providerId === 'anilist') {
        fetched = item?.provider === 'anilist' && item?.mediaId && !isPlaceholderMedia(media)
          ? await cache.requestMedia(item.mediaId)
          : await recoverAniListMedia(item)
      } else if (providerId === 'tmdb') {
        fetched = await recoverTmdbMedia(item)
      }
      if (item.libraryShow) {
        // A grouped card has no durable item of its own. Keep its episodes
        // together and store the artwork on the lead episode.
        const episode = item.preferredEpisodeItem
        if (episode) await libraryRepository.saveMediaSnapshot(episode.itemId, fetched || buildPlaceholderMedia(item, providerId))
      } else if (fetched && item?.itemId) {
        await libraryRepository.resolveImportedItemMetadata(item.itemId, {
          provider: providerId,
          mediaId: fetched.id,
          mediaType: item?.mediaType,
          canonicalTitle: getCanonicalTitle(fetched),
          mediaSnapshot: fetched
        })
      } else if (item?.itemId && !isPlaceholderMedia(media)) {
        await libraryRepository.saveMediaSnapshot(item.itemId, buildPlaceholderMedia(item, providerId))
      }
    } catch (err) {
      console.warn('[Library] Failed to hydrate media for', item?.itemId, err)
    }
  }

  function usePosterCard(item) {
    const media = item?.media || item?.mediaSnapshot
    return item?.statusSummary === 'imported' &&
      !!media?.id &&
      hasPoster(media) &&
      !!(media?.title || media?.name)
  }

  function shouldShowLoadingCard(item) {
    return item?.statusSummary === 'imported' &&
      !!item?.itemId &&
      !!getRecoveryProvider(item) &&
      !isPlaceholderMedia(item?.media || item?.mediaSnapshot) &&
      !usePosterCard(item)
  }

  function getPosterCard(item) {
    const k = item?.itemId || item?.fileId || item?.infoHash
    const media = item?.media || item?.mediaSnapshot
    const marker = `${media?.id || ''}:${item?.updatedAt || ''}:${item?.statusSummary || ''}`
    const existing = posterCards.get(k)
    if (existing?.marker === marker) return existing.card
    const card = { type: 'small', data: Promise.resolve(media) }
    posterCards.set(k, { marker, card })
    return card
  }

  function openPosterItem(item) {
    if (item?.libraryShow || item?.mediaType === 'movie' || item?.mediaType === 'anime') {
      openLibraryItemDetails(item)
      return
    }
    playLibraryItem(item)
  }

  function matchesIncoming(item, query) {
    return !query || [item.canonicalTitle, item.releaseName].some(text => text?.toLowerCase().includes(query))
  }

  function refreshResults() {
    const query = String(filters.title || '').trim().toLowerCase()
    resolveIncomingMedia([$loadedTorrent, ...$stagingTorrents, ...$seedingTorrents])
    const incoming = incomingItems($loadedTorrent, $stagingTorrents, $seedingTorrents, $incomingMedia)
    if (filters.section === 'incoming' || ['incoming', 'streaming'].includes(filters.status)) {
      results = incoming
        .filter(item => matchesIncoming(item, query) &&
          (!filters.mediaType || item.mediaType === filters.mediaType) &&
          (!filters.status || filters.status === 'incoming' || (filters.status === 'streaming' && item.streaming)))
      return
    }
    // A download that resolves to a movie or show is listed with the library,
    // but its files stay protected until the torrent client releases them.
    const section = { movies: 'movie', shows: 'tv' }[filters.section]
    const downloads = filters.status || filters.subtitles === 'yes' || filters.watchState || filters.season || (filters.section && !section)
      ? []
      : incoming.filter(item => ['movie', 'tv'].includes(item.mediaType) && matchesIncoming(item, query) &&
        (!filters.mediaType || item.mediaType === filters.mediaType) && (!section || item.mediaType === section))
    const active = activeInfoHashes($loadedTorrent, $stagingTorrents, $seedingTorrents)
    results = downloads.concat(libraryRepository.listItems({
      section: filters.section || undefined,
      query: filters.title || '',
      mediaType: filters.mediaType || undefined,
      status: filters.status || undefined,
      subtitles: filters.subtitles === 'yes' ? true : false,
      watchState: filters.watchState || undefined,
      season: filters.season || undefined,
      sort: filters.sort || 'recent',
    }).filter(item => item.statusSummary !== 'unmatched' || !active.has(item.preferredFile?.torrentInfoHash?.toLowerCase())))
  }

  function syncFilters() {
    search.set({ ...filters })
  }

  const invalidate = debounce(() => {
    visibleCount = 48
    $key = {}
    syncFilters()
  }, 150)

  $: filters = $search
  $: {
    $libraryVersion
    filters
    refreshResults()
  }
  $: {
    $loadedTorrent
    $stagingTorrents
    $seedingTorrents
    $incomingMedia
    refreshResults()
  }
  function hasActiveFilters(f) {
    return !!(f?.title || f?.mediaType || f?.status || f?.watchState || f?.subtitles || f?.section || f?.season)
  }

  function clearFilters() {
    search.set({
      title: '',
      mediaType: '',
      status: '',
      watchState: '',
      subtitles: '',
      section: '',
      season: '',
      sort: 'recent'
    })
    visibleCount = 48
    $key = {}
  }

  $: activeFilters = hasActiveFilters(filters)
  $: visibleResults = results.slice(0, visibleCount)
  $: visibleResults
    .filter((item) => usePosterCard(item) || shouldShowLoadingCard(item))
    .forEach((item) => { ensurePosterMedia(item) })
</script>

<div class='bg-dark h-full w-full overflow-y-scroll overflow-x-hidden'>
  <form class='container-fluid py-20 px-15 px-md-50 bg-dark pb-10 position-sticky top-0 search-container z-40' on:input={invalidate}>
    <div class='row'>
      <div class='col-12 col-lg p-10 d-flex flex-column justify-content-end'>
        <label for='lib-search-title' class='pb-10 mb-0 font-weight-semi-bold font-scale-24'>Title</label>
        <input id='lib-search-title' type='search' class='form-control bg-dark-light text-capitalize rounded-1 text-truncate' autocomplete='off' spellcheck='false' bind:value={filters.title} placeholder='Search your library' />
      </div>
      <div class='col-6 col-sm-4 col-lg p-10 d-flex flex-column justify-content-end'>
        <label for='lib-search-format' class='pb-10 mb-0 font-weight-semi-bold font-scale-24'>Format</label>
        <select id='lib-search-format' class='form-control bg-dark-light' bind:value={filters.mediaType}>
          <option value=''>All</option>
          <option value='movie'>Movies</option>
          <option value='tv'>Shows</option>
          <option value='anime'>Anime</option>
        </select>
      </div>
      <div class='col-6 col-sm-4 col-lg p-10 d-flex flex-column justify-content-end'>
        <label for='lib-search-status' class='pb-10 mb-0 font-weight-semi-bold font-scale-24'>Status</label>
        <select id='lib-search-status' class='form-control bg-dark-light' bind:value={filters.status}>
          <option value=''>All</option>
          <option value='imported'>Imported</option>
          <option value='incoming'>Incoming</option>
          <option value='streaming'>Streaming</option>
          <option value='missing'>Missing</option>
          <option value='unmatched'>Unmatched</option>
        </select>
      </div>
      <div class='col-6 col-sm-4 col-lg p-10 d-flex flex-column justify-content-end'>
        <label for='lib-search-watch' class='pb-10 mb-0 font-weight-semi-bold font-scale-24'>Watch</label>
        <select id='lib-search-watch' class='form-control bg-dark-light' bind:value={filters.watchState}>
          <option value=''>Any</option>
          <option value='continue'>Continue Watching</option>
          <option value='completed'>Completed</option>
        </select>
      </div>
      <div class='col-6 col-sm-4 col-lg p-10 d-flex flex-column justify-content-end'>
        <label for='lib-search-subtitles' class='pb-10 mb-0 font-weight-semi-bold font-scale-24'>Subtitles</label>
        <select id='lib-search-subtitles' class='form-control bg-dark-light' bind:value={filters.subtitles}>
          <option value=''>Any</option>
          <option value='yes'>Has Subtitles</option>
        </select>
      </div>
      <div class='col-6 col-sm-4 col-lg p-10 d-flex flex-column justify-content-end'>
        <label for='lib-search-sort' class='pb-10 mb-0 font-weight-semi-bold font-scale-24'>Sort</label>
        <select id='lib-search-sort' class='form-control bg-dark-light' bind:value={filters.sort}>
          <option value='recent'>Recently Added</option>
          <option value='watch'>Last Played</option>
          <option value='title'>Title</option>
        </select>
      </div>
      <div class='col-auto p-10 d-flex align-items-end'>
        <button type='button' class='btn btn-square bg-dark-light border-0 d-flex align-items-center justify-content-center' class:text-danger={activeFilters} disabled={!activeFilters} aria-label='Reset library filters' title='Reset Filters' on:click={clearFilters}>
          <FilterX size='1.7rem' />
        </button>
      </div>
    </div>
    {#if results.length}
      <div class='px-10 pt-5 text-muted font-scale-13' aria-live='polite'>
        Showing {visibleResults.length} of {results.length} {results.length === 1 ? 'item' : 'items'}
      </div>
    {/if}
  </form>

  <div class='px-15 px-md-20 py-20 results-grid' aria-live='polite'>
    {#key $key}
      {#if results.length}
        {#each visibleResults as item (item.itemId || item.fileId)}
          {#if usePosterCard(item)}
            <LibraryPosterItem
              {item}
              card={getPosterCard(item)}
              variables={{ section: true, fileEdit: () => openPosterItem(item), altFileEdit: () => {} }}
            />
          {:else if shouldShowLoadingCard(item)}
            <LibraryPosterItem
              {item}
              card={{ type: 'small', data: new Promise(() => {}) }}
              variables={{ section: true }}
            />
          {:else}
            <LibraryCard {item} />
          {/if}
        {/each}
        {#if visibleCount < results.length}
          <div class='w-full d-flex justify-content-center mt-10'>
            <button type='button' class='btn btn-secondary' on:click={() => visibleCount += 48}>Show more ({results.length - visibleCount} remaining)</button>
          </div>
        {/if}
      {:else}
        <div class='d-flex flex-column align-items-center justify-content-center text-center px-20 py-40 w-full text-muted empty-results'>
          <SearchX size='4rem' class='mb-15 opacity-75' />
          <div class='font-scale-20 font-weight-semi-bold text-white mb-5'>
            {activeFilters ? 'No matching library items' : 'No library items yet'}
          </div>
          <p class='m-0 mb-20 font-scale-14'>
            {activeFilters ? 'No library results match the current filters.' : 'Add media files or start a download to populate your library.'}
          </p>
          {#if activeFilters}
            <button type='button' class='btn btn-secondary' on:click={clearFilters}>Clear Filters</button>
          {/if}
        </div>
      {/if}
    {/key}
  </div>
</div>

<style>
  .results-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 1.2rem;
    align-content: start;
  }
  .empty-results {
    min-height: 24rem;
  }
  .results-grid :global(.library-poster-item) {
    flex-shrink: 0;
    margin-right: 0 !important;
    width: 19rem;
    max-width: 100%;
  }
  .results-grid :global(.library-poster-item) :global(.item.small-card) {
    width: 19rem !important;
    max-width: 100%;
  }
  .results-grid :global(.library-card) {
    width: min(100%, 34rem);
    flex-shrink: 0;
  }
  @media (max-width: 576px) {
    .results-grid {
      justify-content: center;
    }
    .results-grid :global(.library-poster-item),
    .results-grid :global(.library-poster-item) :global(.item.small-card) {
      width: calc(50% - 0.6rem) !important;
    }
  }
</style>
