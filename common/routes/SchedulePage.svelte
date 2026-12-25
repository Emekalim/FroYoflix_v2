<script context='module'>
  import SectionsManager from '@/modules/sections.js'
  import SearchPage from '@/routes/search/SearchPage.svelte'
  import { writable } from 'simple-store-svelte'
  import { anilistClient } from '@/modules/anilist.js'
  import { nextAiring } from '@/modules/anime/anime.js'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { cache, caches } from '@/modules/cache.js'
  import Helper from '@/modules/helper.js'

  const VALID_MEDIA_FORMATS = new Set(['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC'])

  function sanitiseScheduleFormats (formats) {
    if (!Array.isArray(formats)) return undefined
    const mapped = formats
      .map(format => (format === 'TV Shows' ? 'TV' : format === 'Movies' ? 'MOVIE' : format))
      .filter(format => VALID_MEDIA_FORMATS.has(format))
    return mapped.length ? [...new Set(mapped)] : undefined
  }

  function createInitialScheduleSearch () {
    const cached = cache.getEntry(caches.HISTORY, 'lastSchedule')
    const base = cached || { scheduleList: true, format: [], format_not: [], genre: [], genre_not: [], tag: [], tag_not: [], status: [], status_not: [] }
    return {
      ...base,
      scheduleList: true,
      format: Array.isArray(base.format) ? base.format.filter(format => format !== 'Anime') : [],
      format_not: Array.isArray(base.format_not) ? base.format_not.filter(format => format !== 'Anime') : []
    }
  }

  const key = writable({})
  const search = writable(createInitialScheduleSearch())
  search.subscribe(value => {
    const searched = { ...value }
    delete searched.load
    delete searched.preview
    cache.setEntry(caches.HISTORY, 'lastSchedule', searched)
  })

  async function fetchAllScheduleEntries (variables) {
    const results = { data: { Page: { media: [], pageInfo: { hasNextPage: false } } } }
    
    // Fetch anime TV schedule from AniList
    const airingLists = await (variables.hideSubs ? animeSchedule.dubAiringLists.value : animeSchedule.subAiringLists.value)
    let ids = airingLists.map(entry => {
        const media = variables.hideSubs ? entry.media?.media : entry
        return media?.id ? { id: media.id, idMal: media.idMal ?? null } : null
    }).filter(item => item != null)
    
    // Hide My Anime / Show My Anime
    if ((variables.hideMyAnime || variables.showMyAnime) && Helper.isAuthorized()) {
      const userIds = await Helper.userLists(variables).then(res => {
        if (!res?.data && res?.errors) throw res.errors[0]
        if (Helper.isAniAuth()) return Array.from(new Set(res.data.MediaListCollection.lists.filter(({ status }) => (variables.hideMyAnime ? variables.hideStatus : variables.showStatus).includes(status)).flatMap(list => list.entries.map(({ media }) => media.id))))
        else return res.data.MediaList.filter(({ node }) => (variables.hideMyAnime ? variables.hideStatus : variables.showStatus).includes(Helper.statusMap(node.my_list_status.status))).map(({ node }) => node.id)
      })
      ids = ids.filter(({ id, idMal }) => Helper.isAniAuth() ? variables.hideMyAnime ? !userIds.includes(id) : userIds.includes(id) : variables.hideMyAnime ? !userIds.includes(idMal) : userIds.includes(idMal))
    }
    
    // Query AniList for anime schedule (omit format when empty or 'Anime' since searchIDS already scopes to type: ANIME)
    const queryVariables = SectionsManager.sanitiseObject(variables)
    const rawFormats = Array.isArray(queryVariables.format) ? queryVariables.format : []
    if (!rawFormats.length || rawFormats.includes('Anime')) {
      delete queryVariables.format
    } else {
      const mappedFormats = sanitiseScheduleFormats(rawFormats)
      if (mappedFormats) queryVariables.format = mappedFormats
      else delete queryVariables.format
    }
    const mappedFormatNot = sanitiseScheduleFormats(queryVariables.format_not)
    if (mappedFormatNot) queryVariables.format_not = mappedFormatNot
    else delete queryVariables.format_not
    const res = await anilistClient.searchAllIDS({ id: ids.map(({ id }) => id).filter(Boolean), ...queryVariables, page: 1, perPage: 50 })
    if (!res?.data && res?.errors) throw res.errors[0]
    results.data.Page.media = results.data.Page.media.concat(res.data.Page.media)
    
    if (variables.hideSubs) {
      // Complex anime dub filtering
      const airingLists = await (variables.hideSubs ? animeSchedule.dubAiringLists.value : animeSchedule.subAiringLists.value)
      
      // filter out entries without airing schedule, duplicates [only allow first occurrence], and completed dubs, then sort entries from first airing to last airing.
      results.data.Page.media = results.data.Page.media.filter((media, index, self) => {
        const cachedItem = airingLists.find(entry => entry.media?.media?.id === media.id)
        if (!cachedItem) return false // Skip anime without dub info
        if (cachedItem?.delayedIndefinitely && cachedItem?.status?.toUpperCase()?.includes('FINISHED')) {
          return false
        }
        const numberOfEpisodes = cachedItem?.subtractedEpisodeNumber ? (cachedItem.episodeNumber - cachedItem.subtractedEpisodeNumber) : 1
        let predict = false
        if (cachedItem?.media?.media?.airingSchedule?.nodes?.length) {
            const now = new Date()
            const futureEpisodes = cachedItem.media.media.airingSchedule.nodes.filter(node => new Date(node.airingAt) > now)
            predict = futureEpisodes.length === 0
            if (predict && !((numberOfEpisodes > 4) && !cachedItem.unaired)) {
                const latestEpisode = Math.max(...cachedItem.media.media.airingSchedule.nodes.map(node => node.episode))
                const latestAiringAt = Math.max(...cachedItem.media.media.airingSchedule.nodes.map(node => new Date(node.airingAt).getTime()))
                cachedItem.media.media.airingSchedule.nodes.unshift({
                    episode: latestEpisode + 1,
                    airingAt: new Date(latestAiringAt + (cachedItem.delayedIndefinitely ? 6 * 365 * 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000)).toISOString().slice(0, -5) + 'Z'
                })
            }
        }
        return (!(cachedItem?.media?.media?.airingSchedule?.nodes[0]?.episode > media.episodes) || !media.episodes) && (!predict || !((numberOfEpisodes > 4) && !cachedItem.unaired)) && cachedItem?.media?.media?.airingSchedule?.nodes[0]?.airingAt && self.findIndex(m => m.id === media.id) === index
      }).sort((a, b) => {
          const airingLists = animeSchedule.dubAiringLists.value
          const aEntry = airingLists.find?.(entry => entry.media?.media?.id === a.id)
          const bEntry = airingLists.find?.(entry => entry.media?.media?.id === b.id)
          
          const aDelayed = aEntry?.delayedIndefinitely ? 1 : 0
          const bDelayed = bEntry?.delayedIndefinitely ? 1 : 0
          if (aDelayed !== bDelayed) return aDelayed - bDelayed
          return new Date(nextAiring(aEntry?.media?.media?.airingSchedule?.nodes, variables)?.airingAt).getTime() - new Date(nextAiring(bEntry?.media?.media?.airingSchedule?.nodes, variables)?.airingAt).getTime()
      })
    } else {
      // Simple sorting for anime subs
      results.data.Page.media = results.data.Page.media.filter((media, index, self) => {
        return nextAiring(media?.airingSchedule?.nodes)?.airingAt && self.findIndex(m => m?.id === media?.id) === index
      }).sort((a, b) => {
        const aAiring = nextAiring(a.airingSchedule?.nodes)?.airingAt
        const bAiring = nextAiring(b.airingSchedule?.nodes)?.airingAt
        return aAiring - bAiring
      })
    }
    
    return results
  }
</script>

<script>
  $search.load = (_, __, variables) => SectionsManager.wrapResponse(fetchAllScheduleEntries(variables), 150)
</script>

<SearchPage key={key} search={search}/>
