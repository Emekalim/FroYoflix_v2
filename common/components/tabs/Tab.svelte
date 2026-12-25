<script>
  import { getContext } from 'svelte'
  import { TABS } from '@/components/tabs/Tabs.svelte'

  const panel = {}
  const { registerPanel, selectedPanel, getTabIdForPanel, registryVersion } = getContext(TABS)

  registerPanel(panel)
  $: tabId = ($registryVersion, getTabIdForPanel(panel))
</script>

{#if $selectedPanel === panel}
  <div role='tabpanel' id={panel.id} aria-labelledby={tabId} class='h-full w-full'>
    <slot />
  </div>
{/if}
