<script>
  import { onDestroy, tick } from 'svelte'
  import { startLibraryManualMatch } from '@/modules/library/manualMatch.js'
  import { EllipsisVertical, Search } from 'lucide-svelte'

  export let item
  export let overlay = false

  const menuId = `lib-menu-${Math.random().toString(36).slice(2, 9)}`
  let root
  let toggleBtn
  let firstItemBtn
  let open = false
  let globalListenersAttached = false

  function canModifyMetadata() {
    return !!(item?.preferredFile?.absolutePath || item?.absolutePath)
  }

  function actionLabel() {
    if (item?.statusSummary === 'unmatched') return 'Match File'
    return 'Select Metadata'
  }

  export async function openMenu() {
    if (!canModifyMetadata()) return
    open = true
    await tick()
    firstItemBtn?.focus()
  }

  export function closeMenu(returnFocus = false) {
    open = false
    if (returnFocus) toggleBtn?.focus()
  }

  async function toggleMenu(event) {
    event?.stopPropagation?.()
    if (!canModifyMetadata()) return
    if (open) closeMenu(true)
    else await openMenu()
  }

  function handleOutside(event) {
    if (open && root && !root.contains(event.target)) closeMenu(false)
  }

  function handleKeydown(event) {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeMenu(true)
    } else if (event.key === 'Tab') {
      closeMenu(false)
    }
  }

  function selectMetadata(event) {
    event?.stopPropagation?.()
    closeMenu(false)
    startLibraryManualMatch(item)
  }

  function attachGlobalListeners() {
    if (globalListenersAttached) return
    globalListenersAttached = true
    document.addEventListener('pointerdown', handleOutside, true)
    document.addEventListener('keydown', handleKeydown, true)
  }

  function detachGlobalListeners() {
    if (!globalListenersAttached) return
    globalListenersAttached = false
    document.removeEventListener('pointerdown', handleOutside, true)
    document.removeEventListener('keydown', handleKeydown, true)
  }

  $: if (open) attachGlobalListeners()
  else detachGlobalListeners()

  onDestroy(detachGlobalListeners)
</script>

{#if canModifyMetadata()}
  <div bind:this={root} class="dropdown library-item-menu" class:show={open} class:overlay>
    <button
      bind:this={toggleBtn}
      type="button"
      class="btn btn-square bg-dark-light shadow-none border-0 d-flex align-items-center justify-content-center menu-toggle"
      class:active={open}
      on:click|stopPropagation={toggleMenu}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={menuId}
      aria-label={actionLabel()}
      title={actionLabel()}
    >
      <EllipsisVertical size="1.8rem" aria-hidden="true" />
    </button>

    {#if open}
      <div id={menuId} role="menu" tabindex="-1" class="dropdown-menu dropdown-menu-right pt-5 pb-5 text-nowrap show" on:click|stopPropagation on:keydown|stopPropagation={handleKeydown}>
        <button
          bind:this={firstItemBtn}
          type="button"
          role="menuitem"
          class="pointer d-flex align-items-center font-size-16 rounded option details py-5 px-12 w-full border-0 bg-transparent text-left text-white"
          on:click|stopPropagation={selectMetadata}
        >
          <Search size="1.5rem" class="mr-8" aria-hidden="true" />
          {actionLabel()}
        </button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .library-item-menu {
    z-index: 45;
  }
  .library-item-menu.overlay {
    position: absolute;
    top: 0.8rem;
    right: 0.8rem;
  }
  .menu-toggle {
    width: 3.4rem;
    height: 3.4rem;
    border-radius: 999px;
    backdrop-filter: blur(1rem);
  }
  .menu-toggle:focus-visible,
  .option:focus-visible {
    outline: 2px solid var(--tertiary-color);
    outline-offset: 2px;
  }
  .overlay .menu-toggle {
    opacity: 0;
    transition: opacity 0.18s ease;
  }
  :global(.library-poster-item:hover) .overlay .menu-toggle,
  :global(.library-poster-item:focus-within) .overlay .menu-toggle,
  .overlay.show .menu-toggle {
    opacity: 1;
  }
  @media (hover: none) {
    .overlay .menu-toggle {
      opacity: 1;
    }
  }
  .dropdown-menu {
    min-width: 17rem;
  }
  .option:hover,
  .option:focus-visible {
    background: var(--dark-border-color);
  }
</style>
