<script context='module'>
  export const TABS = {}
  let instanceCounter = 0
</script>

<script>
  import { setContext, onDestroy } from 'svelte'
  import { writable } from 'simple-store-svelte'

  const instanceId = ++instanceCounter
  let tabSeq = 0
  let panelSeq = 0
  const tabs = []
  const panels = []
  const selectedTab = writable(null)
  const selectedPanel = writable(null)
  const registryVersion = writable(0)

  setContext(TABS, {
    registerTab: tab => {
      tab.id = `froyo-tab-${instanceId}-${++tabSeq}`
      tabs.push(tab)
      selectedTab.update(current => current || tab)
      registryVersion.update(v => v + 1)

      onDestroy(() => {
        const i = tabs.indexOf(tab)
        if (i !== -1) tabs.splice(i, 1)
        selectedTab.update(current => (current === tab ? tabs[i] || tabs[tabs.length - 1] : current))
        registryVersion.update(v => v + 1)
      })
    },

    registerPanel: panel => {
      panel.id = `froyo-panel-${instanceId}-${++panelSeq}`
      panels.push(panel)
      selectedPanel.update(current => current || panel)
      registryVersion.update(v => v + 1)

      onDestroy(() => {
        const i = panels.indexOf(panel)
        if (i !== -1) panels.splice(i, 1)
        selectedPanel.update(current => (current === panel ? panels[i] || panels[panels.length - 1] : current))
        registryVersion.update(v => v + 1)
      })
    },

    selectTab: tab => {
      const i = tabs.indexOf(tab)
      selectedTab.set(tab)
      selectedPanel.set(panels[i])
    },

    getPanelIdForTab: tab => {
      const i = tabs.indexOf(tab)
      return i !== -1 ? panels[i]?.id : undefined
    },

    getTabIdForPanel: panel => {
      const i = panels.indexOf(panel)
      return i !== -1 ? tabs[i]?.id : undefined
    },

    selectedTab,
    selectedPanel,
    registryVersion
  })
</script>

<slot />
