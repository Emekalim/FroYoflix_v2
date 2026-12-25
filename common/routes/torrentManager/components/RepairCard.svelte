<script>
  import { EllipsisVertical, Wrench, AlertCircle } from 'lucide-svelte'
  import { onMount } from 'svelte'
  import { click } from '@/modules/click.js'
  import { cancelRepair } from '@/modules/jobs.js'
  import { toast } from 'svelte-sonner'

  export let data

  let options
  let dropdownOpen = false
  let isCancelling = false

  $: hash = data?.id || ''
  $: progress = Number.isFinite(data?.progress) ? Math.min(100, Math.max(0, data.progress)) : 0
  $: isCancellable = data?.status === 'queued' || data?.status === 'starting' || data?.status === 'repairing'
  $: statusText = data?.status === 'queued'
    ? 'Queued'
    : data?.status === 'starting'
      ? 'Starting...'
      : data?.status === 'error'
        ? 'Error'
        : data?.status === 'complete'
          ? 'Complete'
          : 'Encoding'

  function closeDropdown() {
    const dropdown = options?.closest('.dropdown')
    if (!dropdown) return
    dropdownOpen = false
    options.classList.remove('active')
    dropdown.classList.remove('show')
  }

  function toggleDropdown() {
    const dropdown = options?.closest('.dropdown')
    if (!dropdown) return
    dropdownOpen = dropdown.classList.toggle('show')
    options.classList.toggle('active', dropdownOpen)
  }

  async function stopRepair() {
    if (isCancelling || !hash) return
    isCancelling = true
    closeDropdown()
    try {
      const result = await cancelRepair(hash)
      if (result.success) {
        toast.success('Repair cancelled', { description: 'The repair process has been stopped.' })
      } else {
        toast.error('Failed to cancel repair', { description: result.error })
      }
    } finally {
      isCancelling = false
    }
  }

  onMount(() => {
    const handleOutsideClick = (e) => {
      if (options && !options.closest('.dropdown')?.contains(e.target) && dropdownOpen) {
        closeDropdown()
      }
    }
    window.addEventListener('click', handleOutsideClick)
    return () => window.removeEventListener('click', handleOutsideClick)
  })
</script>

<div
  role='group'
  class='repair-row border-top py-15 text-wrap text-break-word d-flex align-items-center not-reactive'
  aria-label='Repair job: {data?.name || "Unknown"} ({statusText})'
>
  <div class='repair-row-main d-flex flex-row align-items-center w-full load-in mw-0'>
    <div class='p-5 name repair-col-name d-flex flex-column'>
      <div class='font-weight-bold overflow-hidden d-flex align-items-center'>
        <span class='mr-2 d-inline-flex align-items-center align-middle bg-primary-dim px-3 py-3 rounded flex-shrink-0' title='Repair'>
          <Wrench size='2rem' aria-hidden='true' />
        </span>
        <span class='ml-10 text-truncate' title={data?.name || 'Unknown'}>{data?.name || 'Unknown'}</span>
      </div>
      <div class='text-muted text-truncate repair-hash' title={hash}>
        {hash}
      </div>
    </div>

    <div class='p-5 d-none d-md-flex align-items-center justify-content-center font-size-12 repair-col-status' class:text-danger={data?.status === 'error'} class:text-muted={data?.status !== 'error'}>
      {statusText}
    </div>

    <div class='p-5 repair-col-progress d-flex flex-column justify-content-center'>
      <div class='d-flex justify-content-between align-items-center mb-5 font-size-12 text-muted'>
        <span class='d-md-none'>{statusText}</span>
        <span class='ml-auto'>{data?.status === 'queued' ? '—' : `${progress.toFixed(1)}%`}</span>
      </div>
      <div
        class='progress w-full h-10 bg-dark-light rounded overflow-hidden'
        role='progressbar'
        aria-label='Repair progress for {data?.name || "Unknown"}'
        aria-valuenow={Math.round(progress)}
        aria-valuemin='0'
        aria-valuemax='100'
      >
        <div class='progress-bar bg-primary h-full' style='width: {progress}%;' />
      </div>
    </div>

    <div class='p-5 d-none d-lg-flex align-items-center repair-col-speed'>
      {data?.status === 'queued' ? '—' : (data?.speed || '0 fps')}
    </div>

    <div class='p-5 d-none d-lg-flex align-items-center repair-col-eta'>
      {data?.status === 'queued' ? '—' : (data?.eta || '—')}
    </div>
  </div>

  <div
    role='none'
    class='dropdown with-arrow right-0 w-40 h-auto d-flex align-items-center flex-shrink-0'
    on:keydown={(e) => { if (e.key === 'Escape' && dropdownOpen) { e.stopPropagation(); closeDropdown(); options?.focus() } }}
  >
    <button
      type='button'
      bind:this={options}
      class='btn btn-square h-full bg-transparent shadow-none border-0 options d-flex align-items-center muted justify-content-center flex-shrink-0 w-40'
      aria-label='Repair job options'
      aria-haspopup='menu'
      aria-expanded={dropdownOpen}
      title='Options'
      use:click={toggleDropdown}
    >
      <EllipsisVertical size='2rem' aria-hidden='true' />
    </button>
    <div class='dropdown-menu dropdown-menu-right pt-5 pb-5 ml-10 text-capitalize w-auto text-nowrap'>
      {#if isCancellable}
        <button
          type='button'
          class='btn btn-link w-full d-flex align-items-center justify-content-center font-size-16 rounded option details py-5 px-10 text-danger border-0'
          disabled={isCancelling}
          aria-label='Stop Repair'
          title='Stop Repair'
          use:click={stopRepair}
        >
          {isCancelling ? 'Cancelling...' : 'Stop Repair'}
        </button>
      {/if}
      {#if data?.status === 'error'}
        <div class='d-flex align-items-center font-size-12 py-5 px-10 text-danger' role='alert'>
          <AlertCircle size='1rem' class='mr-5' aria-hidden='true' />
          {data?.error || 'Unknown error'}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .py-3 {
    padding-top: 0.3rem;
    padding-bottom: 0.3rem;
  }
  .px-3 {
    padding-left: 0.3rem;
    padding-right: 0.3rem;
  }
  .mr-2 {
    margin-right: 0.2rem;
  }
  .ml-10 {
    margin-left: 1rem;
  }
  .repair-row {
    gap: 1rem;
    padding-inline: 1.6rem;
    border: 0.1rem solid transparent;
    border-top-color: var(--border-color-sp);
  }
  .repair-row:hover {
    background-color: var(--dark-color-light);
  }
  .repair-row-main {
    gap: 1rem;
  }
  .repair-col-name {
    flex: 2 1 18rem;
    min-width: 0;
  }
  .repair-hash {
    margin-left: 3.5rem;
    font-size: 1.1rem;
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
  .details {
    border: 0.1rem solid transparent;
  }
  .option:hover {
    background-color: var(--dark-color-light);
    border: 0.1rem solid var(--highlight-color) !important;
  }
  .text-danger {
    color: var(--danger-color, #ff4d4d) !important;
  }
  .progress {
    background-color: var(--dark-color-very-light);
  }
  .progress-bar {
    transition: width 0.3s ease;
  }
  @media (max-width: 576px) {
    .repair-row {
      padding-inline: 0.8rem;
      gap: 0.6rem;
    }
    .repair-row-main {
      gap: 0.6rem;
    }
    .repair-col-name {
      flex: 1.5 1 0;
    }
    .repair-col-progress {
      flex: 1 1 8rem;
    }
    .repair-hash {
      margin-left: 3rem;
    }
  }
</style>
