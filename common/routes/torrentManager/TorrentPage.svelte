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

<div class='bg-dark h-full w-full root status-transition {$$restProps.class}' class:pt-safe-area={$$restProps.class && !$status.match(/offline/i)} style={miniplayerPadding}>
  <div class='w-full status-transition' class:pl-20={$$restProps.class} class:pt-28px={$$restProps.class && !$status.match(/offline/i)}>
    <div class='d-flex align-items-center justify-content-between flex-wrap mr-20 mb-10 gap-10'>
      <h4 class='font-weight-bold m-0 text-nowrap'>Jobs Dashboard</h4>
      {#if showRepairsTab && activeTab === 'repairs'}
        <div class='repair-cache-bar d-flex align-items-center flex-wrap gap-10'>
          <span class='text-muted text-nowrap'>Repair Cache Size: {($repairCacheSize / (1024 * 1024)).toFixed(2)} MB</span>
          <ConfirmButton
            click={handleClearCache}
            confirmText='Yes, Clear'
            confirmClass='btn btn-sm btn-primary'
            cancelText='Cancel'
            cancelClass='btn btn-sm btn-outline-secondary'
            actionClass='d-flex align-items-center gap-5'
            timeout={5000}
            disabled={clearingCache || $repairCacheSize === 0}
            class='btn btn-sm btn-outline-secondary d-flex align-items-center justify-content-center'
            title='Clear unused repaired files?'
          >
            <Trash2 size='1.4rem' class='mr-5' />
            Clear
          </ConfirmButton>
        </div>
      {/if}
    </div>

    {#if showRepairsTab}
      <div class='d-flex mb-20 border-bottom border-dark-light w-full'>
        <button
          type='button'
          class='btn btn-transparent font-weight-bold px-20 py-10 rounded-0 d-flex align-items-center job-tab'
          class:text-primary={activeTab === 'downloads'}
          class:active-tab={activeTab === 'downloads'}
          on:click={() => activeTab = 'downloads'}
        >
          Downloads
        </button>
        <button
          type='button'
          class='btn btn-transparent font-weight-bold px-20 py-10 rounded-0 d-flex align-items-center job-tab'
          class:text-primary={activeTab === 'repairs'}
          class:active-tab={activeTab === 'repairs'}
          on:click={() => activeTab = 'repairs'}
        >
          Repairs
          {#if repairCount > 0}
            <span class='badge bg-primary text-dark ml-5 px-5 py-0 d-inline-flex align-items-center justify-content-center repair-badge'>{repairCount}</span>
          {/if}
        </button>
      </div>
    {/if}

    {#if activeTab === 'downloads'}
      <div class='d-flex align-items-center'>
        <div class='input-group wm-600'>
          <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
          <input
            type='search'
            class='form-control bg-dark-very-light pl-40 rounded-1 h-40 text-truncate'
            autocomplete='off'
            spellcheck='false'
            data-option='search'
            placeholder='Filter torrents by text, or manually specify one by pasting a magnet link or torrent file' disabled={$rescanning} bind:value={searchText} />
        </div>
        <button type='button' use:click={() => { if (!disableRescan) { $rescanning = true; window.dispatchEvent(new Event('rescan')) } }} disabled={disableRescan || $rescanning} title={disableRescan ? 'Enable Persist Files or Increase Seeding Limit' : $rescanning ? 'Rescanning Cache...' : 'Rescan Cache'} class='btn btn-primary d-flex align-items-center justify-content-center ml-20 mr-20 font-scale-16 h-full flex-shrink-0' class:cursor-wait={$rescanning}><RefreshCw class='mr-10' size='1.8rem' strokeWidth='2.5'/><span>Rescan</span></button>
      </div>
    {/if}
  </div>
  <div class='d-none' class:d-inline-block={disableRescan && activeTab === 'downloads'}>
    <div class='alert bg-warning border-warning-dim text-warning-very-dim p-10 pl-15 mt-10 mb-5 d-flex {$$restProps.class ? `ml-20` : ``}'>
      <TriangleAlert class='flex-shrink-0' size='1.8rem' />
      <span class='ml-10'>You've reached your pre-download limit. To pre-download more torrents, stop seeding some, increase your seeding limit, or enable Persist Files in Client Settings.</span>
    </div>
  </div>
  <div class='d-flex flex-column w-full text-wrap text-break-word font-scale-16 mt-20'>
    {#if activeTab === 'downloads'}
      {#if hasVisibleTorrents || searchText?.length}
        <div class='d-flex flex-row mb-10 font-scale-18'>
          <div class='font-weight-bold p-5 ml-20 mw-150 flex-1 w-auto'>Name</div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block'><span class='d-none d-lg-block'>Size</span><Package class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150'><span class='d-none d-lg-block'>Progress</span><Percent class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150'><span class='d-none d-lg-block'>Status</span><Activity class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block'><span class='d-none d-lg-block'>Ratio</span><Scale class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block'><span class='d-none d-lg-block'>Down Speed</span><CloudDownload class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150 d-block d-md-none'><span class='d-none d-lg-block'>Speed</span><Gauge class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block'><span class='d-none d-lg-block'>Up Speed</span><CloudUpload class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150'><span class='d-none d-lg-block'>Seeders</span><Sprout class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-150 d-none d-md-block'><span class='d-none d-lg-block'>Leechers</span><Magnet class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-115 d-none d-md-block'><span class='d-none d-lg-block'>ETA</span><Timer class='d-lg-none' size='2rem'/></div>
          <div class='font-weight-bold p-5 w-40 mr-5 mr-md-20 flex-shrink-0'/>
        </div>
      {/if}
      {#if hasVisibleTorrents}
        {#if !searchText?.length || filteredLoaded}
          {#if $loadedTorrent?.infoHash}
            <TorrentCard bind:data={$loadedTorrent} current={true} state='current' {disableRescan} />
          {/if}
        {/if}
        {#each filteredStaging as torrent (torrent.infoHash)}
          <TorrentCard data={torrent} state='staging' {disableRescan}/>
        {/each}
        {#each filteredSeeding as torrent (torrent.infoHash)}
          <TorrentCard data={torrent} state='seeding' {disableRescan}/>
        {/each}
        {#each filteredCompleted as torrent (torrent.infoHash)}
          <TorrentCard data={torrent} state='completed' completed={true} {disableRescan}/>
        {/each}
      {:else if !hasAnyTorrents && !searchText?.length}
        <div class='empty-state px-20 text-center'>
          <div class='empty-title text-white font-weight-bold'>Ooops!</div>
          <div class='empty-subtitle text-muted'>Nothing To See Here!</div>
          <div class='empty-help text-muted'>Downloads will appear here once a torrent is playing, downloading, seeding, or completed.</div>
        </div>
      {:else}
        <ErrorCard promise={{ errors: [ { message: 'found no results' }]}}/>
      {/if}
    {:else if activeTab === 'repairs'}
      {#if hasRepairItems}
        <div class='d-flex flex-row mb-10 font-scale-18'>
          <div class='font-weight-bold p-5 ml-20 flex-shrink-0' style='width: 400px;'>Name</div>
          <div class='font-weight-bold p-5 d-none d-md-flex align-items-center justify-content-center flex-shrink-0' style='width: 80px;'>
            <span class='d-none d-lg-block'>Status</span><Activity class='d-lg-none' size='2rem'/>
          </div>
          <div class='font-weight-bold p-5 flex-1 px-20' style='margin-left: 30px;'>
            <span class='d-none d-lg-block'>Progress</span><Percent class='d-lg-none' size='2rem'/>
          </div>
          <div class='font-weight-bold d-none d-lg-flex align-items-center' style='width: 90px; padding: 0.5rem 0.75rem;'>Speed</div>
          <div class='font-weight-bold d-none d-lg-flex align-items-center mr-5 mr-md-20' style='width: 110px; padding: 0.5rem 0.75rem;'>ETA</div>
          <div class='font-weight-bold p-5 w-40 mr-5 mr-md-20 flex-shrink-0'/>
        </div>
        {#each $activeRepairs as repair (repair.id)}
          <RepairCard data={repair} />
        {/each}
        {#each $queuedRepairs as repair (repair.id)}
          <RepairCard data={repair} />
        {/each}
        {#if Object.keys($repairErrors).length > 0}
          <div class='alert bg-danger border-danger-dim text-danger-very-dim p-10 pl-15 mt-10 mb-5 mx-20 d-flex'>
            <span class='ml-10'>Some repairs failed. Please review and retry if needed.</span>
          </div>
          {#each Object.entries($repairErrors) as [hash, errorInfo] (hash)}
            <div class='alert bg-danger-dim border-danger-dim text-danger-very-dim p-10 pl-15 mt-5 mb-5 mx-20 d-flex'>
              <span class='ml-10'>{errorInfo.error}</span>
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
  .job-tab {
    border: none;
    border-bottom: 2px solid transparent;
  }
  .job-tab.active-tab {
    border-bottom-color: var(--primary-color);
  }
  .repair-badge {
    border-radius: 12px;
    height: 16px;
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
</style>
