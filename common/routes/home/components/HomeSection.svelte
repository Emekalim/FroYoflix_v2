<script context='module'>
  const defaultLength = 15
  const overflowLength = 1
  const loadableLength = 50
  const fakecards = Array.from({ length: loadableLength }, () => ({ data: new Promise(() => {}) }))
</script>

<script>
  import Card from '@/components/cards/Card.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { page } from '@/modules/navigation.js'
  import { search } from '@/modules/sections.js'
  import { click, dragScroll } from '@/modules/click.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { onDestroy, afterUpdate } from 'svelte'
  import { ChevronLeft, ChevronRight } from 'lucide-svelte'

  export let lastEpisode = false
  export let opts

  let visibleLength = 0
  const preview = opts.preview
  function deferredLoad (element) {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        if (!opts.preview.value) opts.preview.value = opts.load(1, loadableLength, { ...opts.variables })
        observer.unobserve(element)
      }
    }, { threshold: 0 })
    observer.observe(element)
    return { destroy () { observer.unobserve(element) } }
  }

  function _click () {
    $search = { ...opts.variables, load: opts.load, title: opts.title, clearNext: true }
    page.navigateTo(page.SEARCH)
  }

  let activeScroll = false
  function scrolling(duration = 1000) {
    activeScroll = true
    setTimeout(() => activeScroll = false, duration)
  }

  let scrollContainer
  let previewLength = defaultLength
  function scrollCarousel(direction) {
    if (activeScroll) return
    if (direction === 'right' && (scrollContainer.scrollLeft + 2) >= (scrollContainer.scrollWidth - scrollContainer.clientWidth)) {
      scrolling()
      scrollContainer.scrollTo({ left: 0, behavior: 'smooth' })
    } else if (direction === 'left' && scrollContainer.scrollLeft <= 0) {
      visibleLength = loadableLength
      setTimeout(() => {
        scrolling()
        scrollContainer.scrollTo({left: (scrollContainer.scrollWidth - scrollContainer.clientWidth), behavior: 'smooth'})
      })
    } else {
      visibleLength = Math.min((visibleLength || previewLength) + previewLength, loadableLength)
      setTimeout(() => {
        scrolling(500)
        const scrollAmount = scrollContainer.offsetWidth
        scrollContainer.scrollBy({ left: direction === 'right' ? scrollAmount : -scrollAmount, behavior: 'smooth' })
      })
    }
  }

  function handleScroll() {
    if (scrollContainer && ((scrollContainer.scrollWidth - scrollContainer.clientWidth) - scrollContainer.scrollLeft < 100)) visibleLength = Math.min((visibleLength || previewLength) + overflowLength, loadableLength)
  }

  let timeout
  function handleUpdate() {
    clearTimeout(timeout)
    timeout = setTimeout(() => {
      if (!scrollContainer) return
      const cardItem = scrollContainer.querySelector('.small-card-ct, .full-card-ct, .episode-card')
      if (cardItem) previewLength = (Math.floor((scrollContainer.offsetWidth) / (cardItem.offsetWidth)) || defaultLength) + overflowLength
    }, 15)
  }

  let observer = null
  $: {
    if (scrollContainer && !observer) {
      observer = new ResizeObserver(handleUpdate)
      observer.observe(scrollContainer)
      window.addEventListener('resize', handleUpdate)
      scrollContainer.addEventListener('scroll', handleScroll)
    }
  }
  afterUpdate(handleUpdate)
  function retryLoad () {
    opts.preview.value = opts.load(1, loadableLength, { ...opts.variables })
  }

  onDestroy(() => {
    observer?.disconnect()
    observer = null
    window.removeEventListener('resize', handleUpdate)
    scrollContainer?.removeEventListener('scroll', handleScroll)
  })
</script>

<div class='d-flex px-15 px-md-20 align-items-center align-items-md-end text-decoration-none' class:mv-10={lastEpisode} use:deferredLoad>
  <h2 class='m-0 font-scale-24 font-weight-semi-bold'>
    <button type='button' class='section-title-btn bg-transparent border-0 p-0 glow text-muted pointer font-weight-semi-bold font-scale-24 text-left' aria-label={`View all ${opts.title}`} use:click={_click}>{opts.title}</button>
  </h2>
  {#if !SUPPORTS.isAndroid}
    <button type='button' class='ml-auto carousel-btn font-size-12 glow text-muted pointer btn d-flex align-items-center justify-content-center border-0' aria-label={`Scroll ${opts.title} left`} title='Scroll left' use:click={() => scrollCarousel('left')}><ChevronLeft strokeWidth='3' size='2rem' /></button>
    <button type='button' class='carousel-btn ml-10 font-size-12 glow text-muted pointer btn d-flex align-items-center justify-content-center border-0' aria-label={`Scroll ${opts.title} right`} title='Scroll right' use:click={() => scrollCarousel('right')}><ChevronRight strokeWidth='3' size='2rem' /></button>
  {/if}
</div>
<div class='position-relative' class:isRSS={opts.isRSS}>
  <div class='pb-10 w-full d-flex flex-row justify-content-start gallery' use:dragScroll bind:this={scrollContainer}>
    {#if $preview && $preview.length === 0}
      <div class='d-flex align-items-center justify-content-center w-full text-muted font-scale-14 px-20 py-30 empty-section'>
        No items in {opts.title} right now.
      </div>
    {:else}
      {#each ($preview || fakecards).slice(0, visibleLength || previewLength) as card}
        <Card {card} variables={{...opts.variables, section: true}} />
      {/each}
      {#if $preview?.length}
        <ErrorCard promise={$preview[0].data} compact={true} onRetry={retryLoad} />
      {/if}
    {/if}
  </div>
</div>

<style>
  .section-title-btn:focus-visible,
  .carousel-btn:focus-visible {
    outline: 2px solid var(--tertiary-color);
    outline-offset: 2px;
    color: var(--dm-link-text-color-hover) !important;
  }
  .carousel-btn {
    border-radius: 2rem;
    min-width: 3.6rem;
    min-height: 3.6rem;
    padding: 0 0.5rem;
  }
  .empty-section {
    min-height: 16rem;
  }
  .gallery :global(.small-card-ct:first-child) :global(.absolute-container) {
    left: -45% !important;
  }
  .gallery :global(.small-card-ct:last-child):not(:only-child) :global(.absolute-container) {
    right: -45% !important;
  }

  @media (max-width: 768px) {
    .gallery :global(.small-card-ct:first-child) :global(.absolute-container) {
      left: -35% !important;
    }
    .gallery :global(.small-card-ct:last-child:not(:only-child)) :global(.absolute-container) {
      right: -35% !important;
    }
  }
  @media (hover: hover) and (pointer: fine) {
    .glow:hover {
      color: var(--dm-link-text-color-hover) !important;
    }
  }
  .position-relative.isRSS .gallery::after {
    height: calc(100% - 15rem) !important;
    z-index: 1;
  }
  .gallery:after {
    content: '';
    position: absolute;
    right: 0;
    height: 100%;
    width: 8rem;
    z-index: 30;
    background: var(--section-end-gradient);
    pointer-events: none;
  }
  .gallery {
    overflow-x: scroll;
    flex-shrink: 0;
    min-height: 25rem;
    cursor: grab;
  }
  .mv-10 {
    margin-top: -15rem !important;
    z-index: 0 !important;
  }
  .gallery :global(.item.small-card) {
    width: 19rem !important;
  }
  .gallery::-webkit-scrollbar {
    display: none;
  }
</style>