<script>
  import { getContext, onMount } from 'svelte'
  import { TABS } from '@/components/tabs/Tabs.svelte'

  const tab = {}
  export let name = ''
  export let action = null
  export let sidebar = false
  export let substitute = false
  const { registerTab, selectTab, selectedTab, getPanelIdForTab, registryVersion } = getContext(TABS)

  let el
  registerTab(tab)

  $: isSelected = !action && $selectedTab === tab
  $: panelId = ($registryVersion, !action ? getPanelIdForTab(tab) : undefined)

  onMount(() => {
    const parent = el?.parentElement
    if (parent && !parent.hasAttribute('role')) {
      parent.setAttribute('role', 'tablist')
    }
  })

  function activate() {
    if (action) action()
    else selectTab(tab)
  }

  function getVisibleTabs() {
    const parent = el?.parentElement
    if (!parent) return []
    return Array.from(parent.querySelectorAll('[role="tab"]')).filter(node => node.offsetParent !== null)
  }

  function handleKeydown(event) {
    const { key } = event
    if (key === 'Enter' || key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      activate()
      return
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return

    const visibleTabs = getVisibleTabs()
    const currentIndex = visibleTabs.indexOf(el)
    if (currentIndex === -1 || visibleTabs.length < 2) return

    let nextIndex = currentIndex
    if (key === 'ArrowRight' || key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % visibleTabs.length
    } else if (key === 'ArrowLeft' || key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + visibleTabs.length) % visibleTabs.length
    } else if (key === 'Home') {
      nextIndex = 0
    } else if (key === 'End') {
      nextIndex = visibleTabs.length - 1
    }

    // Stop propagation so click.js's document-level arrow navigation does not hijack tab movement.
    event.preventDefault()
    event.stopPropagation()
    const nextTab = visibleTabs[nextIndex]
    if (!nextTab) return
    if (!nextTab.dataset.tabAction) nextTab.click()
    // Update tabindex before focusing so click.js's focusin guard does not blur it.
    nextTab.setAttribute('tabindex', '0')
    nextTab.focus()
  }
</script>

<div
  bind:this={el}
  id={tab.id}
  role='tab'
  aria-selected={isSelected}
  aria-controls={panelId}
  aria-label={name || undefined}
  data-tab-action={action ? 'true' : undefined}
  tabindex={$selectedTab === tab ? 0 : -1}
  class='tab-label pointer mx-auto pl-lg-20 w-lg-full {sidebar ? `d-none d-lg-block` : ``} {substitute ? `d-sm-h-block d-sm-none` : ``}'
  title={name}
  on:click={activate}
  on:keydown={handleKeydown}
>
  <span class='d-flex align-items-center rounded'>
    <slot active={$selectedTab === tab}/>
  </span>
</div>

<style>
  .tab-label > span {
    color: var(--highlight-color);
    border-radius: 0.3rem;
    transition: background .8s cubic-bezier(0.25, 0.8, 0.25, 1), color .8s cubic-bezier(0.25, 0.8, 0.25, 1);
  }
  .tab-label:active > span {
    background: var(--highlight-color);
    color: var(--dark-color);
  }
  @media (hover: hover) and (pointer: fine) {
    .tab-label:hover > span {
      background: var(--highlight-color);
      color: var(--dark-color);
    }
  }
  .tab-label:focus-visible > span {
    background: var(--highlight-color);
    color: var(--dark-color);
    box-shadow: 0 0 0 2px var(--highlight-color);
  }
  .tab-label:focus-visible {
    outline: none;
  }
  .tab-label {
    font-size: 1.4rem;
    padding: 0.75rem;
    height: 5.5rem;
    min-width: 0;
  }
</style>