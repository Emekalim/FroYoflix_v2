<script>
  import { ImageOff } from 'lucide-svelte'

  export let images = []
  export let hidden = false
  export let color = null
  export let title = ''
  export let alt = ''
  export let loading = 'lazy'

  let index = 0
  let resolvedImages = []
  let failed = false
  let lastImagesRef = null
  let activeGeneration = 0

  $: filteredImages = (images || []).filter(Boolean)
  $: if (images !== lastImagesRef) {
    lastImagesRef = images
    activeGeneration += 1
    index = 0
    resolvedImages = []
    failed = filteredImages.length === 0
    if (!failed) resolveCandidate(0, filteredImages, activeGeneration)
  }

  function advanceCandidate(gen) {
    if (gen !== activeGeneration) return
    if (index < filteredImages.length - 1) {
      index += 1
      resolveCandidate(index, filteredImages, gen)
    } else {
      failed = true
    }
  }

  async function resolveCandidate(currentIndex, list, gen) {
    let image = list[currentIndex]
    if (!image) {
      advanceCandidate(gen)
      return
    }
    if (typeof image === 'string') {
      if (gen === activeGeneration) resolvedImages[currentIndex] = image
      return
    }
    try {
      if (typeof image === 'function') image = image()
      if (image && typeof image.then === 'function') image = await image
      if (gen !== activeGeneration) return
      if (Array.isArray(image)) {
        list.splice(currentIndex, 1, ...image.filter(Boolean))
        image = list[currentIndex]
      }
    } catch {
      advanceCandidate(gen)
      return
    }
    if (gen !== activeGeneration) return
    if (typeof image === 'string' && image.length) {
      resolvedImages[currentIndex] = image
    } else {
      advanceCandidate(gen)
    }
  }

  function handleError() {
    advanceCandidate(activeGeneration)
  }

  function validate(event) {
    const image = event.target
    if (/ytimg\.com|youtube\.com|youtube-nocookie\.com|youtu\.be/i.test(image.currentSrc || image.src) && image.naturalWidth === 120 && image.naturalHeight === 90) handleError()
  }

  $: currentSrc = resolvedImages[index] || ''
  $: cleanClass = $$restProps.class
    ? $$restProps.class.split(' ').filter(_class => (_class !== 'cover-rotated' && _class !== 'cr-380' && _class !== 'cr-400') || !currentSrc.includes('404')).join(' ')
    : ''
  $: fallbackClass = $$restProps.class
    ? $$restProps.class.split(' ').filter(_class => _class !== 'cover-rotated' && _class !== 'banner-rotated' && _class !== 'cr-380' && _class !== 'cr-400').join(' ')
    : ''
  $: resolvedAlt = alt || title || 'Media artwork'
</script>

{#if !hidden && failed}
  <div
    class='{fallbackClass} smart-image-fallback d-flex align-items-center justify-content-center text-muted'
    style={color ? `--color: ${color};` : ''}
    role='img'
    aria-label={resolvedAlt}
    {title}
  >
    <ImageOff size='2.8rem' class='opacity-50' aria-hidden='true' />
  </div>
{:else if !hidden && currentSrc}
  <img
    class={cleanClass}
    style={color ? `--color: ${color};` : ''}
    src={currentSrc}
    alt={resolvedAlt}
    {title}
    draggable='false'
    {loading}
    decoding='async'
    referrerpolicy='no-referrer'
    on:error={handleError}
    on:load={validate}
  />
{:else if !hidden}
  <div
    class='{fallbackClass} smart-image-placeholder'
    style={color ? `--color: ${color};` : ''}
    aria-hidden='true'
  />
{/if}

<style>
  .smart-image-fallback {
    background: var(--dark-color-light);
    min-height: 8rem;
  }
  .smart-image-placeholder {
    background: var(--color, var(--dark-color-light));
    opacity: 0.35;
  }
</style>