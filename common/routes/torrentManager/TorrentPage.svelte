<script context='module'>
  import { writable } from 'simple-store-svelte'
  import { click } from '@/modules/click.js'
  import WPC from '@/modules/wpc.js'
  import { matchPhrase } from '@/modules/util.js'
  import { settings } from '@/modules/settings.js'
  import { status } from '@/modules/networking.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents } from '@/modules/torrent.js'
  import {
    activeRepairs,
    queuedRepairs,
    repairErrors,
    repairCacheSize,
    clearRepairCache,
    refreshRepairCacheSize,
    initializeJobsStore,
    stopJobsStore
  } from '@/modules/jobs.js'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import ConfirmButton from '@/components/inputs/ConfirmButton.svelte'
  import TorrentCard from '@/routes/torrentManager/components/TorrentCard.svelte'
  import RepairCard from '@/routes/torrentManager/components/RepairCard.svelte'
  import { Search, RefreshCw, TriangleAlert, Package, Percent, Activity, Scale, Gauge, CloudDownload, CloudUpload, Sprout, Magnet, Timer, Trash2 } from 'lucide-svelte'
  const rescanning = writable(true)
  WPC.listen('rescan_done', () => rescanning.value = false)
</script>
<script>
  import { onMount, onDestroy } from 'svelte'
  import { toast } from 'svelte-sonner'

  export let miniplayerPadding = ''

  let searchText = ''
  let filteredLoaded = false
  let filteredStaging = []
  let filteredSeeding = []
  let filteredCompleted = []
  let disableRescan = false
  let hasAnyTorrents = false
  let hasVisibleTorrents = false
  let activeTab = 'downloads'
  let clearingCache = false
  let cacheInterval = null

  const showRepairsTab = !SUPPORTS.isAndroid && typeof window !== 'undefined' && Boolean(window.electron)

  onMount(() => {
    if (!showRepairsTab) return
    initializeJobsStore()
    cacheInterval = setInterval(refreshRepairCacheSize, 5000)
  })

  onDestroy(() => {
    if (cacheInterval) clearInterval(cacheInterval)
    stopJobsStore()
  })

  async function handleClearCache() {
    clearingCache = true
    try {
      const res = await clearRepairCache()
      if (res.success) {
        toast.success('Cache Cleared', {
          description: `Successfully cleared ${res.count} repaired file(s).`
        })
      } else {
        toast.error('Failed to clear cache', { description: res.error })
      }
    } finally {
      clearingCache = false
    }
  }

  function filterResults(results, searchText) {
    const dedupe = results.filter((torrent, index, arr) => arr.findIndex(_torrent => _torrent.infoHash === torrent.infoHash) === index)
    if (!searchText?.length) return dedupe
    return dedupe.filter(({ name }) => matchPhrase(searchText, name, 0.4, false, true)) || []
  }

  function handleTabKeydown(event) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      event.stopPropagation()
      const tabs = ['downloads', 'repairs']
      const currentIdx = tabs.indexOf(activeTab)
      let nextIdx = currentIdx
      if (event.key === 'ArrowRight') nextIdx = (currentIdx + 1) % tabs.length
      else if (event.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + tabs.length) % tabs.length
      else if (event.key === 'Home') nextIdx = 0
      else if (event.key === 'End') nextIdx = tabs.length - 1
      activeTab = tabs[nextIdx]
      const target = document.getElementById(`jobs-tab-${activeTab}`)
      // Update tabindex before focusing so click.js's focusin capture guard does not blur it.
      target?.setAttribute('tabindex', '0')
      target?.focus()
    }
  }

  $: {
    filteredLoaded = matchPhrase(searchText, $loadedTorrent?.name, 0.4, false, true)
    filteredStaging = filterResults($stagingTorrents, searchText) || []
    filteredSeeding = filterResults($seedingTorrents, searchText) || []
    filteredCompleted = filterResults($completedTorrents, searchText) || []
  }

  $: disableRescan = ($seedingTorrents?.length + $stagingTorrents?.length + 1) >= settings.value.seedingLimit && !settings.value.torrentPersist

  $: hasAnyTorrents = !!($loadedTorrent?.infoHash || $stagingTorrents?.length || $seedingTorrents?.length || $completedTorrents?.length)
  $: hasVisibleTorrents = !!(
    ((!searchText?.length || filteredLoaded) && $loadedTorrent?.infoHash) ||
    filteredStaging.length ||
    filteredSeeding.length ||
    filteredCompleted.length
  )
  $: repairCount = ($activeRepairs?.length || 0) + ($queuedRepairs?.length || 0)
  $: hasRepairItems = repairCount > 0 || Object.keys($repairErrors || {}).length > 0
</script>

<div class='bg-dark h-full w-full root status-transition {$$restProps.class || ''}' class:pt-safe-area={$$restProps.class && !$status.match(/offline/i)} style={miniplayerPadding}>
  <div class='w-full status-transition' class:pl-20={$$restProps.class} class:pt-28px={$$restProps.class && !$status.match(/offline/i)}>
    <div class='d-flex align-items-center justify-content-between flex-wrap mr-20 mb-10 gap-10'>
      <h4 class='font-weight-bold m-0 text-nowrap'>Jobs Dashboard</h4>
      {#if showRepairsTab && activeTab === 'repairs'}
        <div class='repair-cache-bar d-flex align-items-center flex-wrap gap-10'>
          <span class='text-muted text-nowrap'>Repair Cache Size: {($repairCacheSize / (1024 * 1024)).toFixed(2)} MB</span>
          <ConfirmButton
            click={handleClearCache}
            confirmText='Yes, Clear'
            confirmClass='btn btn-sm btn-danger'
            cancelText='Cancel'
            cancelClass='btn btn-sm btn-secondary'
            actionClass='d-flex align-items-center gap-5'
            timeout={5000}
            disabled={clearingCache || $repairCacheSize === 0}
            class='btn btn-sm clear-cache-btn d-flex align-items-center justify-content-center'
            title='Clear unused repaired files?'
          >
            <Trash2 size='1.4rem' class='mr-5' aria-hidden='true' />
            {clearingCache ? 'Clearing...' : 'Clear'}
          </ConfirmButton>
        </div>
      {/if}
    </div>

    {#if showRepairsTab}
      <div class='d-flex mb-20 jobs-tablist w-full' role='tablist' aria-label='Job categories'>
        <button
          type='button'
          role='tab'
          id='jobs-tab-downloads'
          aria-selected={activeTab === 'downloads'}
          aria-controls='jobs-panel-downloads'
          tabindex={activeTab === 'downloads' ? 0 : -1}
          class='bg-transparent font-weight-bold px-20 py-10 rounded-0 d-flex align-items-center job-tab pointer'
          class:active-tab={activeTab === 'downloads'}
          on:click={() => activeTab = 'downloads'}
          on:keydown={handleTabKeydown}
        >
          Downloads
        </button>
        <button
          type='button'
          role='tab'
          id='jobs-tab-repairs'
          aria-selected={activeTab === 'repairs'}
          aria-controls='jobs-panel-repairs'
          tabindex={activeTab === 'repairs' ? 0 : -1}
          class='bg-transparent font-weight-bold px-20 py-10 rounded-0 d-flex align-items-center job-tab pointer'
          class:active-tab={activeTab === 'repairs'}
          on:click={() => activeTab = 'repairs'}
          on:keydown={handleTabKeydown}
        >
          Repairs
          {#if repairCount > 0}
            <span class='badge bg-primary text-dark ml-5 px-5 py-0 d-inline-flex align-items-center justify-content-center repair-badge' aria-label='{repairCount} active or queued repairs'>{repairCount}</span>
          {/if}
        </button>
      </div>
    {/if}

    {#if activeTab === 'downloads'}
      <div class='d-flex align-items-center gap-10 flex-wrap flex-sm-nowrap pr-20'>
        <div class='input-group wm-600 flex-1 mw-0'>
          <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' aria-hidden='true' />
          <input
            type='search'
            class='form-control bg-dark-very-light pl-40 rounded-1 h-40 text-truncate'
            autocomplete='off'
            spellcheck='false'
            aria-label='Filter torrents or paste magnet link'
            data-option='search'
            placeholder='Filter torrents by text, or manually specify one by pasting a magnet link or torrent file' disabled={$rescanning} bind:value={searchText} />
        </div>
        <button type='button' use:click={() => { if (!disableRescan) { $rescanning = true; window.dispatchEvent(new Event('rescan')) } }} disabled={disableRescan || $rescanning} title={disableRescan ? 'Enable Persist Files or Increase Seeding Limit' : $rescanning ? 'Rescanning Cache...' : 'Rescan Cache'} aria-busy={$rescanning} class='btn btn-primary d-flex align-items-center justify-content-center font-scale-16 h-40 flex-shrink-0' class:cursor-wait={$rescanning}><RefreshCw class='mr-10' size='1.8rem' strokeWidth='2.5' aria-hidden='true' /><span>{$rescanning ? 'Rescanning...' : 'Rescan'}</span></button>
      </div>
    {/if}
  </div>
  <div class='d-none' class:d-inline-block={disableRescan && activeTab === 'downloads'}>
    <div class='alert bg-warning border-warning-dim text-warning-very-dim p-10 pl-15 mt-10 mb-5 d-flex {$$restProps.class ? `ml-20` : ``}' role='status'>
      <TriangleAlert class='flex-shrink-0' size='1.8rem' aria-hidden='true' />
      <span class='ml-10'>You've reached your pre-download limit. To pre-download more torrents, stop seeding some, increase your seeding limit, or enable Persist Files in Client Settings.</span>
    </div>
  </div>
  <div
    class='d-flex flex-column w-full text-wrap text-break-word font-scale-16 mt-20'
    role={showRepairsTab ? 'tabpanel' : undefined}
    id={showRepairsTab ? `jobs-panel-${activeTab}` : undefined}
    aria-labelledby={showRepairsTab ? `jobs-tab-${activeTab}` : undefined}
  >
    {#if activeTab === 'downloads'}
      {#if hasVisibleTorrents || searchText?.length}
        <div class='d-flex flex-row mb-10 font-scale-18'>
          <div class='font-weight-bold p-5 ml-20 mw-150 flex-1 w-auto'>Name</div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block' title='Size'><span class='d-none d-lg-block'>Size</span><Package class='d-lg-none' size='2rem' aria-label='Size' /></div>
          <div class='font-weight-bold p-5 w-150' title='Progress'><span class='d-none d-lg-block'>Progress</span><Percent class='d-lg-none' size='2rem' aria-label='Progress' /></div>
          <div class='font-weight-bold p-5 w-150' title='Status'><span class='d-none d-lg-block'>Status</span><Activity class='d-lg-none' size='2rem' aria-label='Status' /></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block' title='Ratio'><span class='d-none d-lg-block'>Ratio</span><Scale class='d-lg-none' size='2rem' aria-label='Ratio' /></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block' title='Download Speed'><span class='d-none d-lg-block'>Down Speed</span><CloudDownload class='d-lg-none' size='2rem' aria-label='Down Speed' /></div>
          <div class='font-weight-bold p-5 w-150 d-block d-md-none' title='Speed'><span class='d-none d-lg-block'>Speed</span><Gauge class='d-lg-none' size='2rem' aria-label='Speed' /></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block' title='Upload Speed'><span class='d-none d-lg-block'>Up Speed</span><CloudUpload class='d-lg-none' size='2rem' aria-label='Up Speed' /></div>
          <div class='font-weight-bold p-5 w-150' title='Seeders'><span class='d-none d-lg-block'>Seeders</span><Sprout class='d-lg-none' size='2rem' aria-label='Seeders' /></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block' title='Leechers'><span class='d-none d-lg-block'>Leechers</span><Magnet class='d-lg-none' size='2rem' aria-label='Leechers' /></div>
          <div class='font-weight-bold p-5 w-115 d-none d-md-block' title='Estimated Time Remaining'><span class='d-none d-lg-block'>ETA</span><Timer class='d-lg-none' size='2rem' aria-label='ETA' /></div>
          <div class='font-weight-bold p-5 w-40 mr-5 mr-md-20 flex-shrink-0' aria-hidden='true' />
        </div>
      {/if}
      {#if hasVisibleTorrents}
        {#if !searchText?.length || filteredLoaded}
          {#if $loadedTorrent?.infoHash}
            <TorrentCard bind:data={$loadedTorrent} current={true} state='current' {disableRescan} />
          {/if}
        {/if}
        {#each filteredStaging as torrent (torrent.infoHash)}
          <TorrentCard data={torrent} state='staging' {disableRescan} />
        {/each}
        {#each filteredSeeding as torrent (torrent.infoHash)}
          <TorrentCard data={torrent} state='seeding' {disableRescan} />
        {/each}
        {#each filteredCompleted as torrent (torrent.infoHash)}
          <TorrentCard data={torrent} state='completed' completed={true} {disableRescan} />
        {/each}
      {:else if !hasAnyTorrents && !searchText?.length}
        <div class='empty-state px-20 text-center'>
          <div class='empty-title text-white font-weight-bold'>Ooops!</div>
          <div class='empty-subtitle text-muted'>Nothing To See Here!</div>
          <div class='empty-help text-muted'>Downloads will appear here once a torrent is playing, downloading, seeding, or completed.</div>
        </div>
      {:else}
        <ErrorCard promise={{ errors: [ { message: 'found no results' }] }} />
      {/if}
    {:else if activeTab === 'repairs'}
      {#if hasRepairItems}
        <div class='repairs-header d-flex flex-row align-items-center mb-10 font-scale-18'>
          <div class='font-weight-bold p-5 repair-col-name'>Name</div>
          <div class='font-weight-bold p-5 d-none d-md-flex align-items-center justify-content-center repair-col-status' title='Status'>
            <span class='d-none d-lg-block'>Status</span><Activity class='d-lg-none' size='2rem' aria-label='Status' />
          </div>
          <div class='font-weight-bold p-5 repair-col-progress' title='Progress'>
            <span class='d-none d-lg-block'>Progress</span><Percent class='d-lg-none' size='2rem' aria-label='Progress' />
          </div>
          <div class='font-weight-bold p-5 d-none d-lg-flex align-items-center repair-col-speed'>Speed</div>
          <div class='font-weight-bold p-5 d-none d-lg-flex align-items-center repair-col-eta'>ETA</div>
          <div class='font-weight-bold p-5 w-40 flex-shrink-0' aria-hidden='true' />
        </div>
        {#each $activeRepairs as repair (repair.id)}
          <RepairCard data={repair} />
        {/each}
        {#each $queuedRepairs as repair (repair.id)}
          <RepairCard data={repair} />
        {/each}
        {#if Object.keys($repairErrors).length > 0}
          <div class='repair-error-banner p-10 pl-15 mt-10 mb-5 mx-20 d-flex align-items-center' role='alert'>
            <TriangleAlert class='flex-shrink-0' size='1.8rem' aria-hidden='true' />
            <span class='ml-10 font-weight-semi-bold'>Some repairs failed. Please review and retry if needed.</span>
          </div>
          {#each Object.entries($repairErrors) as [hash, errorInfo] (hash)}
            <div class='repair-error-detail p-10 pl-15 mt-5 mb-5 mx-20 d-flex' role='alert'>
              <span class='ml-10 text-break-word'>{errorInfo.error}</span>
            </div>
          {/each}
        {/if}
      {:else}
        <div class='empty-state px-20 text-center'>
          <div class='empty-title text-white font-weight-bold'>All Clear</div>
          <div class='empty-subtitle text-muted'>No Active Repair Jobs</div>
          <div class='empty-help text-muted'>Background video repairs will appear here if a corrupted file needs transcoding recovery.</div>
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  .jobs-tablist {
    border-bottom: 1px solid var(--border-color-sp);
    gap: 0.4rem;
  }
  .job-tab {
    border: none;
    border-bottom: 2px solid transparent;
    color: var(--dm-muted-text-color);
    font-size: 1.5rem;
    margin-bottom: -1px;
    transition: color 0.15s ease, border-color 0.15s ease;
  }
  .job-tab:hover {
    color: var(--dm-base-text-color);
  }
  .job-tab.active-tab {
    color: var(--primary-color-light);
    border-bottom-color: var(--primary-color);
  }
  .clear-cache-btn {
    border: 1px solid var(--border-color-sp);
    background: var(--dark-color-light);
    color: var(--dm-base-text-color);
    padding: 0.4rem 1rem;
  }
  .clear-cache-btn:hover:not(:disabled) {
    background: var(--dark-color-very-light);
  }
  .repairs-header {
    gap: 1rem;
    padding-inline: 1.6rem;
  }
  .repair-col-name {
    flex: 2 1 18rem;
    min-width: 0;
  }
  .repair-col-status {
    flex: 0 0 9rem;
  }
  .repair-col-progress {
    flex: 1.5 1 12rem;
    min-width: 0;
  }
  .repair-col-speed {
    flex: 0 0 9rem;
  }
  .repair-col-eta {
    flex: 0 0 10rem;
  }
  .repair-error-banner {
    background: var(--error-color);
    border-left: 0.4rem solid var(--danger-color);
    border-radius: 0.4rem;
    color: var(--dm-base-text-color);
  }
  .repair-error-detail {
    background: var(--dark-color-light);
    border-left: 0.4rem solid var(--error-color-very-light);
    border-radius: 0.4rem;
    color: var(--dm-base-text-color);
  }
  .repair-badge {
    border-radius: 12px;
    min-width: 1.8rem;
    height: 1.8rem;
    font-size: 1.1rem;
    font-weight: 700;
  }
  .empty-state {
    min-height: 45vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
  }
  .empty-title {
    font-size: clamp(3.2rem, 5vw, 5.2rem);
    letter-spacing: -0.04em;
    line-height: 1;
  }
  .empty-subtitle {
    margin-top: 1.6rem;
    font-size: clamp(1.8rem, 2.4vw, 2.6rem);
  }
  .empty-help {
    margin-top: 0.8rem;
    max-width: 58rem;
    font-size: 1.5rem;
  }
  @media (max-width: 576px) {
    .repair-col-name {
      flex: 1.5 1 0;
    }
    .repair-col-progress {
      flex: 1 1 8rem;
    }
    .repairs-header {
      padding-inline: 0.8rem;
      gap: 0.6rem;
    }
  }
</style>
