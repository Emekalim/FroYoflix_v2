<script>
  import { onMount } from 'svelte'
  import { click } from '@/modules/click.js'
  import { page, modal } from '@/modules/navigation.js'

  let _click = () => {}
  export { _click as click }
  export let rbClick = () => {}
  export let _page = null
  export let _modal = null
  export let css = ''
  export let text = ''
  export let icon = ''

  let hovering = false
  let supportsHover = false
  onMount(() => supportsHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches)

  function handleKeyDown(e) {
    if (e.key === ' ' && !e.repeat) {
      e.preventDefault()
      _click(e)
    }
  }

  $: isActive = _modal ? _modal === modal.focused : (_page != null && (!$modal || !modal.length) && $page === _page)
</script>

<div role='button' tabindex='0' class='navbar-link navbar-link-with-icon pointer overflow-hidden d-flex align-items-center justify-content-center {css}' title={text}
     aria-label={text || undefined}
     aria-current={!_modal && _page != null && isActive ? 'page' : undefined}
     on:mouseenter={() => { if (supportsHover) hovering = true }}
     on:mouseleave={() => { if (supportsHover) hovering = false }}
     on:focus={(e) => { if (e.relatedTarget != null) hovering = true }}
     on:blur={() => { hovering = false }}
     on:pointerdown={() => { if (!supportsHover) hovering = false }}
     on:keydown={handleKeyDown}
     use:click={_click}
     on:contextmenu|preventDefault={rbClick}>
  <span class='rounded d-flex align-items-center justify-content-center'>
    <slot active={isActive} {hovering}>{icon}</slot>
  </span>
</div>

<style>
  .navbar-link > span {
    color: var(--highlight-color);
    border-radius: 0.3rem;
  }

  .navbar-link > span {
    color: var(--highlight-color);
    transition: background .8s cubic-bezier(0.25, 0.8, 0.25, 1), color .8s cubic-bezier(0.25, 0.8, 0.25, 1);
  }

  .navbar-link:active > span {
    background: var(--highlight-color);
    color: var(--dark-color);
  }

  @media (hover: hover) and (pointer: fine) {
    .navbar-link:hover > span {
      background: var(--highlight-color);
      color: var(--dark-color);
    }
  }

  .navbar-link:focus-visible > span {
    background: var(--highlight-color);
    color: var(--dark-color);
  }

  .navbar-link:focus-visible {
    outline: .2rem solid var(--tertiary-color-light) !important;
    outline-offset: -.2rem;
    box-shadow: none !important;
  }

  .navbar-link {
    flex: 1 1 0;
    min-width: 0;
    font-size: 1.4rem;
    padding: 0.45rem;
    height: 5.2rem;
    min-height: 4.4rem;
  }
</style>
