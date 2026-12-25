<script>
  import { tick } from 'svelte'
  import { modal } from '@/modules/navigation.js'

  export let id
  export let showModal
  export let shouldRender = false
  export let close
  export let css = ''
  export let innerCss = ''
  export let ariaLabel = undefined
  export let ariaLabelledby = undefined

  let dialogEl
  let lastFocused = null
  let wasOpen = false

  $: if (showModal && !wasOpen) {
    wasOpen = true
    lastFocused = typeof document !== 'undefined' ? document.activeElement : null
    tick().then(() => {
      if (showModal && dialogEl && !dialogEl.contains(document.activeElement)) {
        dialogEl.focus({ preventScroll: true })
      }
    })
  } else if (!showModal && wasOpen) {
    wasOpen = false
    const target = lastFocused
    lastFocused = null
    if (target && target.isConnected && typeof target.focus === 'function') {
      tick().then(() => target.focus({ preventScroll: true }))
    }
  }

  function handleKeydown(event) {
    if (!showModal || event.key !== 'Escape' || !modal.focused || modal.focused !== id) return
    const target = event.target
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable) {
      target.blur()
      event.preventDefault()
    } else close()
  }
</script>

<svelte:window on:keydown={handleKeydown} />

<div class='modal-soft position-absolute d-flex align-items-center justify-content-center z-50 w-full h-full {css}' class:hide={!showModal} class:show={showModal} aria-hidden={!showModal} id={`${id}_modal`}>
  <div class='modal-soft-dialog d-flex align-items-center justify-content-center pt-40 {innerCss}' class:hide={!showModal} class:show={showModal} on:pointerdown|self={close}>
    <div
      bind:this={dialogEl}
      role='dialog'
      aria-modal='true'
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledby}
      tabindex='-1'
      class='modal-soft-content overflow-hidden d-flex flex-column overflow-y-scroll scroll-container {$$restProps.class}'
    >
      {#if showModal || shouldRender}
        <slot />
      {/if}
    </div>
  </div>
</div>

<style>
  .pt-40 {
    padding-top: 4rem;
  }
  .modal-soft {
    background-color: hsla(var(--black-color-hsl), 0.85);
    transition: opacity .2s ease-in-out, visibility .2s ease-in-out;
  }
  .modal-soft.show {
    visibility: visible;
    opacity: 1;
  }
  .modal-soft.hide {
    visibility: hidden;
    opacity: 0;
  }
  .modal-soft-dialog {
    width: 100%;
    height: 100%;
    transition: transform .2s ease-in-out;
    transform-origin: bottom center;
  }
  .modal-soft-dialog.show {
    transform: scale(1);
  }
  .modal-soft-dialog.hide {
    transform: scale(0.95);
  }
  .modal-soft-content:focus {
    outline: none;
  }
</style>