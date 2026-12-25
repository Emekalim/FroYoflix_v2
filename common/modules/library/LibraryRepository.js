import { cache, caches, mediaCache } from '@/modules/cache.js'
import { getFastHash } from '@/modules/library/fastHash.js'
import { writable } from 'simple-store-svelte'

const TYPE_PREFIX = {
  item: 'item:',
  file: 'file:',
  subtitle: 'subtitle:',
  watch: 'watch:',
  mediaIndex: 'index:media:',
  fileIndex: 'index:file:',
  scan: 'scan:'
}

function now() {
  return Date.now()
}

function unique(arr) {
  return Array.from(new Set((arr || []).filter(Boolean)))
}

function uniqueByKey(arr, key) {
  return Array.from(new Map((arr || []).filter(Boolean).map(item => [item?.[key], item])).values())
}

function ensureArray(value) {
  return Array.isArray(value) ? value : value ? [value] : []
}

function libraryRecentTime(item) {
  return Number(
    item?.preferredFile?.lastSeenAt ||
    item?.lastSeenAt ||
    item?.preferredFile?.importedAt ||
    item?.importedAt ||
    item?.preferredFile?.mtime ||
    item?.mtime ||
    item?.updatedAt ||
    0
  )
}

const LIBRARY_VERSION_DEBOUNCE_MS = 200
let libraryVersionBumpTimer = null
function bumpLibraryVersionSoon() {
  if (libraryVersionBumpTimer) return
  libraryVersionBumpTimer = setTimeout(() => {
    libraryVersionBumpTimer = null
    libraryVersion.set(Date.now())
  }, LIBRARY_VERSION_DEBOUNCE_MS)
  libraryVersionBumpTimer.unref?.()
}

export function normalizeLibraryMedia(media, item = null) {
  if (!media) return null

  const titleText = typeof media.title === 'string'
    ? media.title
    : media.title?.userPreferred || media.title?.english || media.title?.romaji || media.name || item?.canonicalTitle || ''

  const inferredType = item?.mediaType || media.mediaType
  const normalizedFormat = media.format || (inferredType === 'tv' ? 'TV' : inferredType === 'movie' ? 'MOVIE' : inferredType === 'anime' ? 'TV' : null)
  const normalizedSource = media.source || (item?.provider === 'tmdb' ? 'TMDB' : item?.provider === 'anilist' ? 'AniList' : null)
  const cover = media.coverImage
    ? (typeof media.coverImage === 'string'
        ? { extraLarge: media.coverImage, large: media.coverImage, medium: media.coverImage, color: null }
        : {
            extraLarge: media.coverImage.extraLarge || media.coverImage.large || media.coverImage.medium || media.posterImage || null,
            large: media.coverImage.large || media.coverImage.extraLarge || media.coverImage.medium || media.posterImage || null,
            medium: media.coverImage.medium || media.coverImage.large || media.coverImage.extraLarge || media.posterImage || null,
            color: media.coverImage.color || null
          })
    : {
        extraLarge: media.posterImage || media.poster || null,
        large: media.posterImage || media.poster || null,
        medium: media.posterImage || media.poster || null,
        color: null
      }

  const normalizedTmdbId = media.tmdbId || media.externalIds?.tmdb || null

  return {
    ...media,
    title: typeof media.title === 'object'
      ? {
          userPreferred: media.title.userPreferred || media.title.english || media.title.romaji || titleText,
          romaji: media.title.romaji || media.title.userPreferred || titleText,
          english: media.title.english || media.title.userPreferred || titleText,
          native: media.title.native || media.title.userPreferred || titleText
        }
      : {
          userPreferred: titleText,
          romaji: titleText,
          english: titleText,
          native: titleText
        },
    coverImage: cover,
    bannerImage: media.bannerImage || media.backdropImage || null,
    seasonYear: media.seasonYear || media.year || media.startDate?.year || Number(media.releaseDate?.slice(0, 4)) || null,
    format: normalizedFormat,
    type: media.type || normalizedFormat,
    source: normalizedSource,
    tmdbId: normalizedTmdbId,
    genres: ensureArray(media.genres),
    tags: ensureArray(media.tags),
    mediaListEntry: media.mediaListEntry || null,
    relations: media.relations || { edges: [] },
    recommendations: media.recommendations || { edges: [] },
    stats: media.stats || { scoreDistribution: [] },
    airingSchedule: media.airingSchedule || { nodes: [] },
    nextAiringEpisode: media.nextAiringEpisode || null
  }
}

function makeHash(data) {
  const text = String(data || '')
  let hashA = 0x811c9dc5
  let hashB = 0x01000193
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    hashA ^= code
    hashA = Math.imul(hashA, 0x01000193)
    hashB ^= code
    hashB = Math.imul(hashB, 0x27d4eb2d)
  }
  const partA = (hashA >>> 0).toString(16).padStart(8, '0')
  const partB = (hashB >>> 0).toString(16).padStart(8, '0')
  return `${partA}${partB}${partA}${partB}${partA}`
}

function mediaIdentityKey({ provider, mediaId, season, episode, episodeRange }) {
  const episodeToken = episodeRange?.first && episodeRange?.last
    ? `${episodeRange.first}-${episodeRange.last}`
    : (episode ?? 'none')
  return `${provider}:${mediaId}:${season ?? 'none'}:${episodeToken}`
}

function toLibraryItem(repository, item) {
  const preferred = repository.choosePreferredFile(item.itemId)
  const watch = repository.getWatch(item.itemId)
  const subtitles = repository.getSubtitlesForItem(item.itemId)
  const media = repository.resolveMediaSnapshot(item)
  return { ...item, preferredFile: preferred, watch, subtitles, media }
}

function toUnmatchedItem(file) {
  return {
    itemId: `unmatched:${file.fileId}`,
    fileId: file.fileId,
    canonicalTitle: file.absolutePath?.split(/[\\/]/).pop() || 'Unknown File',
    mediaType: 'unknown',
    statusSummary: 'unmatched',
    preferredFile: file,
    subtitles: [],
    watch: null,
    updatedAt: file.lastSeenAt || file.importedAt || 0
  }
}

export function buildItemId({ provider, mediaId, season, episode, episodeRange }) {
  return makeHash(mediaIdentityKey({ provider, mediaId, season, episode, episodeRange }))
}

export function buildFileId({ absolutePath, size, fastHash }) {
  return makeHash(`${absolutePath}:${size}:${fastHash || ''}`)
}

export function buildSubtitleId({ absolutePath, itemId }) {
  return makeHash(`${itemId}:${absolutePath}`)
}

function keyFor(prefix, id) {
  return `${prefix}${id}`
}

function comparePreferred(a, b) {
  const importedA = a.status === 'imported' ? 1 : 0
  const importedB = b.status === 'imported' ? 1 : 0
  if (importedA !== importedB) return importedB - importedA

  const completeA = a.status !== 'incoming' ? 1 : 0
  const completeB = b.status !== 'incoming' ? 1 : 0
  if (completeA !== completeB) return completeB - completeA

  const resolutionA = Number(a.resolution || 0)
  const resolutionB = Number(b.resolution || 0)
  if (resolutionA !== resolutionB) return resolutionB - resolutionA

  const sizeA = Number(a.size || 0)
  const sizeB = Number(b.size || 0)
  if (sizeA !== sizeB) return sizeB - sizeA

  return Number(b.importedAt || 0) - Number(a.importedAt || 0)
}

function preferredStatus(file) {
  return file?.status === 'alternate' ? 'imported' : file?.status || 'missing'
}

function compareEpisodes(a, b) {
  const seasonA = Number(a?.season || 1)
  const seasonB = Number(b?.season || 1)
  if (seasonA !== seasonB) return seasonA - seasonB

  const episodeA = Number(a?.episodeRange?.first || a?.episode || 0)
  const episodeB = Number(b?.episodeRange?.first || b?.episode || 0)
  if (episodeA !== episodeB) return episodeA - episodeB

  return Number(a?.updatedAt || 0) - Number(b?.updatedAt || 0)
}

function getEpisodeNumbers(item) {
  const first = Number(item?.episodeRange?.first || 0)
  const last = Number(item?.episodeRange?.last || 0)
  if (first > 0 && last >= first) {
    return Array.from({ length: last - first + 1 }, (_, index) => first + index)
  }
  const episode = Number(item?.episode || 0)
  return episode > 0 ? [episode] : []
}

function hasPoster(media) {
  return !!(media?.coverImage?.extraLarge || media?.coverImage?.large || media?.coverImage?.medium)
}

function isPlayableEpisodeItem(item) {
  return !!item?.preferredFile?.absolutePath && item?.statusSummary !== 'missing'
}

const EPISODIC_MEDIA_TYPES = ['tv', 'anime']

function isEpisodicMediaType(mediaType) {
  return EPISODIC_MEDIA_TYPES.includes(mediaType)
}

function isAnimeMovieItem(item) {
  if (item?.mediaType !== 'anime') return false
  const format = item?.media?.format || item?.mediaSnapshot?.format
  return format === 'MOVIE'
}

function isEpisodicItem(item) {
  return isEpisodicMediaType(item?.mediaType) && !isAnimeMovieItem(item)
}

function buildShowGroupKey(item) {
  if (item?.provider && item?.mediaId) return `${item.provider}:${item.mediaId}`
  return `title:${String(item?.canonicalTitle || item?.preferredFile?.absolutePath || item?.itemId || '').toLowerCase()}`
}

function chooseShowLeadItem(items) {
  return [...items].sort((a, b) => {
    const posterA = hasPoster(a?.media || a?.mediaSnapshot) ? 1 : 0
    const posterB = hasPoster(b?.media || b?.mediaSnapshot) ? 1 : 0
    if (posterA !== posterB) return posterB - posterA

    const watchA = a?.watch && !a.watch.completed && (a.watch.percent || 0) > 0 ? 1 : 0
    const watchB = b?.watch && !b.watch.completed && (b.watch.percent || 0) > 0 ? 1 : 0
    if (watchA !== watchB) return watchB - watchA

    const fileOrder = comparePreferred(a?.preferredFile || {}, b?.preferredFile || {})
    if (fileOrder !== 0) return fileOrder

    return Number(b?.updatedAt || 0) - Number(a?.updatedAt || 0)
  })[0] || null
}

function chooseShowPlayableItem(items) {
  return [...items]
    .filter(isPlayableEpisodeItem)
    .sort((a, b) => {
      const inProgressA = a?.watch && !a.watch.completed && (a.watch.percent || 0) > 0 ? 1 : 0
      const inProgressB = b?.watch && !b.watch.completed && (b.watch.percent || 0) > 0 ? 1 : 0
      if (inProgressA !== inProgressB) return inProgressB - inProgressA

      const progressA = Number(a?.watch?.percent || 0)
      const progressB = Number(b?.watch?.percent || 0)
      if (progressA !== progressB) return progressB - progressA

      return compareEpisodes(a, b)
    })[0] || null
}

function chooseShowWatch(items) {
  return [...items]
    .filter(item => item?.watch)
    .sort((a, b) => {
      const activeA = !a.watch.completed && (a.watch.percent || 0) > 0 ? 1 : 0
      const activeB = !b.watch.completed && (b.watch.percent || 0) > 0 ? 1 : 0
      if (activeA !== activeB) return activeB - activeA
      return Number(b.watch?.lastPlayedAt || 0) - Number(a.watch?.lastPlayedAt || 0)
    })[0]?.watch || null
}

function toShowItem(repository, items) {
  const episodes = [...items].sort(compareEpisodes)
  const leadItem = chooseShowLeadItem(episodes) || episodes[0]
  if (!leadItem) return null

  const playableItem = chooseShowPlayableItem(episodes)
  const watch = chooseShowWatch(episodes)
  const subtitles = uniqueByKey(episodes.flatMap(item => ensureArray(item?.subtitles)), 'subtitleId')
  const media = leadItem?.media || leadItem?.mediaSnapshot || repository.resolveMediaSnapshot(leadItem)
  const seasons = {}
  let updatedAt = Number(leadItem?.updatedAt || 0)
  let hasAvailableEpisodes = false
  let hasMissingEpisodes = false

  for (const episodeItem of episodes) {
    updatedAt = Math.max(updatedAt, Number(episodeItem?.preferredFile?.importedAt || episodeItem?.updatedAt || 0))
    const season = Number(episodeItem?.season || 1)
    const entry = seasons[season] || {
      availableEpisodes: [],
      missingEpisodes: [],
      episodeItemIds: {}
    }

    const episodeNumbers = getEpisodeNumbers(episodeItem)
    const available = isPlayableEpisodeItem(episodeItem)
    for (const episode of episodeNumbers) {
      entry.episodeItemIds[episode] ||= episodeItem.itemId
      if (available) entry.availableEpisodes.push(episode)
      else entry.missingEpisodes.push(episode)
    }

    if (episodeNumbers.length > 0) {
      hasAvailableEpisodes ||= available
      hasMissingEpisodes ||= !available
    }

    seasons[season] = entry
  }

  for (const entry of Object.values(seasons)) {
    entry.availableEpisodes = unique(entry.availableEpisodes).sort((a, b) => a - b)
    entry.missingEpisodes = unique(entry.missingEpisodes).sort((a, b) => a - b)
  }

  const mediaType = isEpisodicMediaType(leadItem.mediaType) ? leadItem.mediaType : 'tv'

  return {
    itemId: `show:${buildShowGroupKey(leadItem)}`,
    provider: leadItem.provider,
    mediaId: leadItem.mediaId,
    mediaType,
    canonicalTitle: leadItem.canonicalTitle,
    statusSummary: hasAvailableEpisodes ? 'imported' : 'missing',
    preferredFile: playableItem?.preferredFile || null,
    preferredEpisodeItem: playableItem || null,
    subtitles,
    watch,
    updatedAt,
    mediaSnapshot: media || null,
    media,
    libraryShow: {
      showKey: buildShowGroupKey(leadItem),
      canonicalTitle: leadItem.canonicalTitle,
      provider: leadItem.provider,
      mediaId: leadItem.mediaId,
      mediaType,
      seasons,
      episodes,
      preferredEpisodeItemId: playableItem?.itemId || null,
      hasMissingEpisodes
    }
  }
}

function updateBucket(map, key, id, remove) {
  if (key == null) return
  if (remove) {
    const bucket = map.get(key)
    bucket?.delete(id)
    if (!bucket?.size) map.delete(key)
  } else {
    if (!map.has(key)) map.set(key, new Set())
    map.get(key).add(id)
  }
}

// Derived from the records themselves, including older imports with incomplete
// fileIds/subtitleIds arrays. No schema migration or per-item store scan.
class LibraryIndex {
  files = new Map()
  subtitles = new Map()
  paths = new Map()
  episodes = new Map()
  rows = null
  sections = new Map()

  constructor(store) {
    this.store = store
    for (const [key, value] of Object.entries(store.value)) this.update(key, value)
  }

  update(key, record, remove = false) {
    if (!record) return
    if (key.startsWith(TYPE_PREFIX.file)) {
      updateBucket(this.files, record.itemId, record.fileId, remove)
      for (const path of [record.absolutePath, record.canonicalPath]) {
        if (path) updateBucket(this.paths, path, record.fileId, remove)
      }
    } else if (key.startsWith(TYPE_PREFIX.subtitle)) {
      updateBucket(this.subtitles, record.itemId, record.subtitleId, remove)
    } else if (key.startsWith(TYPE_PREFIX.item)) {
      for (const episode of getEpisodeNumbers(record)) {
        const lookup = mediaIdentityKey({ ...record, episode, episodeRange: null })
        updateBucket(this.episodes, lookup, record.itemId, remove)
      }
    } else if (!key.startsWith(TYPE_PREFIX.watch)) return
    this.rows = null
    this.sections.clear()
  }
}

function matchesQuery(item, query) {
  return item.canonicalTitle?.toLowerCase().includes(query) ||
    item.preferredFile?.canonicalPath?.toLowerCase().includes(query) ||
    item.preferredFile?.absolutePath?.toLowerCase().includes(query)
}

function recentTime(item) {
  return Number(item.libraryShow ? item.updatedAt : item.preferredFile?.importedAt || item.updatedAt || 0)
}

class LibraryRepository {
  get index() {
    if (this._index?.store !== cache.library) this._index = new LibraryIndex(cache.library)
    return this._index
  }

  store() {
    return cache.library.value
  }

  getRaw(key) {
    return cache.getEntry(caches.LIBRARY, key) || null
  }

  async commit(entries, deletions = []) {
    const index = this.index
    const previous = await cache.commitLibrary(entries, deletions)
    for (const [key, value] of previous) index.update(key, value, true)
    for (const [key, value] of entries) index.update(key, value)
    if (!index.rows) bumpLibraryVersionSoon()
  }

  setRaw(key, value) {
    return this.commit([[key, value]])
  }

  deleteRaw(key) {
    return this.commit([], [key])
  }

  listPrefix(prefix) {
    const records = this.store()
    return Object.keys(records).filter(key => key.startsWith(prefix)).map(key => records[key])
  }

  getFileByPath(path) {
    const ids = this.index.paths.get(path)
    return ids ? this.getFile(ids.values().next().value) : null
  }

  async upsertItem(item) {
    const key = keyFor(TYPE_PREFIX.item, item.itemId)
    const existing = this.getRaw(key) || {}
    const merged = {
      fileIds: unique([...(existing.fileIds || []), ...(item.fileIds || [])]),
      subtitleIds: unique([...(existing.subtitleIds || []), ...(item.subtitleIds || [])]),
      createdAt: existing.createdAt || item.createdAt || now(),
      updatedAt: now(),
      statusSummary: item.statusSummary || existing.statusSummary || 'imported',
      ...existing,
      ...item
    }
    await this.setRaw(key, merged)
    return merged
  }

  async saveMediaSnapshot(itemId, media) {
    const item = this.getItem(itemId)
    if (!item || !media) return null
    const normalized = normalizeLibraryMedia(media, item)
    if (!normalized) return item
    await cache.updateMedia([normalized])
    await this.upsertItem({
      ...item,
      mediaSnapshot: normalized
    })
    return this.getItem(itemId)
  }

  async resolveImportedItemMetadata(itemId, identity = {}) {
    const item = this.getItem(itemId)
    if (!item) return null

    const normalized = normalizeLibraryMedia(identity.mediaSnapshot || item.mediaSnapshot || null, {
      ...item,
      ...identity
    })

    const previousIdentity = {
      provider: item.provider,
      mediaId: item.mediaId,
      season: item.season,
      episode: item.episode,
      episodeRange: item.episodeRange
    }

    await this.removeMediaIndex(previousIdentity, itemId)
    if (normalized) await cache.updateMedia([normalized])

    const updated = await this.upsertItem({
      ...item,
      provider: identity.provider || item.provider,
      mediaId: identity.mediaId || item.mediaId,
      mediaType: identity.mediaType || item.mediaType,
      canonicalTitle: identity.canonicalTitle || item.canonicalTitle,
      season: identity.season ?? item.season ?? null,
      episode: identity.episode ?? item.episode ?? null,
      episodeRange: identity.episodeRange ?? item.episodeRange ?? null,
      mediaSnapshot: normalized || item.mediaSnapshot || null
    })

    if (updated?.provider && updated?.mediaId) {
      await this.upsertMediaIndex(updated, itemId)
    }
    return this.getItem(itemId)
  }

  async upsertFile(file) {
    const key = keyFor(TYPE_PREFIX.file, file.fileId)
    const existing = this.getRaw(key) || {}
    const merged = {
      importedAt: existing.importedAt || file.importedAt || now(),
      lastSeenAt: now(),
      ...existing,
      ...file
    }
    await this.setRaw(key, merged)
    return merged
  }

  async upsertSubtitle(subtitle) {
    const key = keyFor(TYPE_PREFIX.subtitle, subtitle.subtitleId)
    const existing = this.getRaw(key) || {}
    const merged = {
      ...existing,
      ...subtitle
    }
    await this.setRaw(key, merged)
    return merged
  }

  async upsertWatch(itemId, watch) {
    return this.setRaw(keyFor(TYPE_PREFIX.watch, itemId), {
      itemId,
      playCount: 0,
      lastPlayedAt: now(),
      ...this.getWatch(itemId),
      ...watch
    })
  }

  getWatch(itemId) {
    return this.getRaw(keyFor(TYPE_PREFIX.watch, itemId)) || null
  }

  async upsertMediaIndex(identity, itemId) {
    const key = keyFor(TYPE_PREFIX.mediaIndex, mediaIdentityKey(identity))
    const existing = this.getRaw(key) || { itemIds: [] }
    return this.setRaw(key, { ...existing, itemIds: unique([...(existing.itemIds || []), itemId]) })
  }

  async removeMediaIndex(identity, itemId) {
    if (!identity?.provider || !identity?.mediaId) return null
    const key = keyFor(TYPE_PREFIX.mediaIndex, mediaIdentityKey(identity))
    const existing = this.getRaw(key)
    if (!existing) return null
    const itemIds = ensureArray(existing.itemIds).filter(id => id !== itemId)
    if (itemIds.length === 0) return this.deleteRaw(key)
    return this.setRaw(key, { ...existing, itemIds })
  }

  async upsertFileIndex(fastHash, fileId) {
    const key = keyFor(TYPE_PREFIX.fileIndex, fastHash)
    const existing = this.getRaw(key) || { fileIds: [] }
    return this.setRaw(key, { ...existing, fileIds: unique([...(existing.fileIds || []), fileId]) })
  }

  async removeFileIndex(fastHash, fileId) {
    if (!fastHash) return null
    const key = keyFor(TYPE_PREFIX.fileIndex, fastHash)
    const existing = this.getRaw(key)
    if (!existing) return null
    const fileIds = ensureArray(existing.fileIds).filter(id => id !== fileId)
    if (fileIds.length === 0) return this.deleteRaw(key)
    return this.setRaw(key, { ...existing, fileIds })
  }

  async setScanState(rootId, state) {
    return this.setRaw(keyFor(TYPE_PREFIX.scan, rootId), { ...this.getScanState(rootId), ...state })
  }

  getScanState(rootId) {
    return this.getRaw(keyFor(TYPE_PREFIX.scan, rootId)) || null
  }

  getItem(itemId) {
    return this.getRaw(keyFor(TYPE_PREFIX.item, itemId)) || null
  }

  getFile(fileId) {
    return this.getRaw(keyFor(TYPE_PREFIX.file, fileId)) || null
  }

  getSubtitle(subtitleId) {
    return this.getRaw(keyFor(TYPE_PREFIX.subtitle, subtitleId)) || null
  }

  getFilesForItem(itemId) {
    return Array.from(this.index.files.get(itemId) || [], id => this.getFile(id))
  }

  getSubtitlesForItem(itemId) {
    return Array.from(this.index.subtitles.get(itemId) || [], id => this.getSubtitle(id))
  }

  getItemsByIdentity(identity) {
    const index = this.getRaw(keyFor(TYPE_PREFIX.mediaIndex, mediaIdentityKey(identity)))
    return ensureArray(index?.itemIds).map(itemId => this.getItem(itemId)).filter(Boolean)
  }

  getFilesByFastHash(fastHash) {
    const index = this.getRaw(keyFor(TYPE_PREFIX.fileIndex, fastHash))
    return ensureArray(index?.fileIds).map(fileId => this.getFile(fileId)).filter(Boolean)
  }

  choosePreferredFile(itemId) {
    const files = this.getFilesForItem(itemId)
      .filter(file => !['missing', 'duplicate'].includes(file.status))
      .sort(comparePreferred)
    return files[0] || null
  }

  async syncPreferredFile(itemId) {
    const item = this.getItem(itemId)
    if (!item) return null
    const preferred = this.choosePreferredFile(itemId)
    const statusSummary = preferredStatus(preferred)
    if (item.preferredFileId === (preferred?.fileId || null) && item.statusSummary === statusSummary) return item
    return this.upsertItem({
      ...item,
      preferredFileId: preferred?.fileId || null,
      statusSummary
    })
  }

  async repairItem(itemId) {
    const item = this.getItem(itemId)
    if (!item) return null

    if (!this.choosePreferredFile(itemId)) {
      const files = this.getFilesForItem(itemId).sort(comparePreferred)
      const duplicate = files.find(file => file.status === 'duplicate')
      if (duplicate) {
        const recovered = { ...duplicate, status: 'imported' }
        await this.upsertFile(recovered)
      }
    }

    await this.syncPreferredFile(itemId)
    return this.getItem(itemId)
  }

  async repairLibraryItems() {
    const items = this.listPrefix(TYPE_PREFIX.item)
    for (const item of items) {
      try {
        await this.repairItem(item.itemId)
      } catch (err) {
        console.warn('[Library] repairItem failed for', item.itemId, err)
      }
    }
    return items.length
  }

  async clearForRebuild() {
    const prefixes = [
      TYPE_PREFIX.item,
      TYPE_PREFIX.file,
      TYPE_PREFIX.subtitle,
      TYPE_PREFIX.mediaIndex,
      TYPE_PREFIX.fileIndex,
      TYPE_PREFIX.scan
    ]
    const keys = Object.keys(this.store()).filter(key => prefixes.some(prefix => key.startsWith(prefix)))
    await this.commit([], keys)
    return keys.length
  }

  async attachFileToItem(item, file) {
    await this.upsertFile(file)
    await this.upsertItem({
      ...item,
      fileIds: unique([...(item.fileIds || []), file.fileId])
    })
    await this.upsertMediaIndex(item, item.itemId)
    await this.syncPreferredFile(item.itemId)
  }

  async syncSubtitles(file, tracks) {
    const item = this.getItem(file.itemId)
    if (!item) return
    const existing = this.getSubtitlesForItem(file.itemId)
    const stale = new Set(existing.filter(t => t.fileId === file.fileId).map(t => t.subtitleId))
    const entries = []
    const ids = new Set(existing.map(t => t.subtitleId))
    for (const track of tracks) {
      const subtitleId = buildSubtitleId({ itemId: file.itemId, absolutePath: track.absolutePath })
      stale.delete(subtitleId)
      ids.add(subtitleId)
      const old = this.getSubtitle(subtitleId)
      if (old?.fileId === file.fileId && old.size === track.size && old.mtime === track.mtime) continue
      entries.push([keyFor(TYPE_PREFIX.subtitle, subtitleId), {
        ...track, subtitleId, fileId: file.fileId, itemId: file.itemId
      }])
    }
    if (!entries.length && !stale.size) return
    for (const id of stale) ids.delete(id)
    entries.push([keyFor(TYPE_PREFIX.item, file.itemId), { ...item, subtitleIds: [...ids] }])
    await this.commit(entries, Array.from(stale, id => keyFor(TYPE_PREFIX.subtitle, id)))
  }

  async attachSubtitleToItem(itemId, subtitle) {
    await this.upsertSubtitle(subtitle)
    const item = this.getItem(itemId)
    if (item) {
      await this.upsertItem({
        ...item,
        subtitleIds: unique([...(item.subtitleIds || []), subtitle.subtitleId])
      })
    }
  }

  async createOrMergeItem(identity, extra = {}) {
    const existing = this.getItemsByIdentity(identity)[0]
    const itemId = existing?.itemId || buildItemId(identity)
    const item = {
      itemId,
      provider: identity.provider,
      mediaId: identity.mediaId,
      mediaType: identity.mediaType,
      canonicalTitle: identity.canonicalTitle,
      season: identity.season ?? null,
      episode: identity.episode ?? null,
      episodeRange: identity.episodeRange || null,
      createdAt: existing?.createdAt || now(),
      updatedAt: now(),
      fileIds: existing?.fileIds || [],
      subtitleIds: existing?.subtitleIds || [],
      statusSummary: existing?.statusSummary || extra.statusSummary || 'imported',
      mediaSnapshot: extra.mediaSnapshot || existing?.mediaSnapshot || null
    }
    return this.upsertItem({ ...existing, ...item, ...extra })
  }

  async recordImportedMedia({ identity, file, subtitles = [] }) {
    const existing = this.getItemsByIdentity(identity)[0]
    const itemId = existing?.itemId || buildItemId(identity)
    const attached = { status: 'imported', importedAt: now(), ...file, itemId }
    const candidates = this.getFilesForItem(itemId).filter(other => other.fileId !== file.fileId)
    candidates.push(attached)
    const preferred = candidates.filter(f => !['missing', 'duplicate'].includes(f.status)).sort(comparePreferred)[0]
    const tracks = subtitles.map(track => ({
      ...track, itemId, subtitleId: buildSubtitleId({ itemId, absolutePath: track.absolutePath })
    }))
    const item = {
      ...existing, ...identity, itemId,
      createdAt: existing?.createdAt || now(),
      updatedAt: now(),
      fileIds: candidates.map(f => f.fileId),
      subtitleIds: unique([...(existing?.subtitleIds || []), ...tracks.map(t => t.subtitleId)]),
      preferredFileId: preferred?.fileId || null,
      statusSummary: preferredStatus(preferred)
    }
    const mediaKey = keyFor(TYPE_PREFIX.mediaIndex, mediaIdentityKey(identity))
    const entries = [
      [keyFor(TYPE_PREFIX.item, itemId), item],
      [keyFor(TYPE_PREFIX.file, file.fileId), attached],
      [mediaKey, { itemIds: unique([...(this.getRaw(mediaKey)?.itemIds || []), itemId]) }],
      ...tracks.map(track => [keyFor(TYPE_PREFIX.subtitle, track.subtitleId), track])
    ]
    if (file.fastHash) {
      const hashKey = keyFor(TYPE_PREFIX.fileIndex, file.fastHash)
      entries.push([hashKey, { fileIds: unique([...(this.getRaw(hashKey)?.fileIds || []), file.fileId]) }])
    }
    await this.commit(entries)
    return item
  }

  async recordUnmatchedFile(file) {
    await this.upsertFile({ ...file, itemId: null, status: file.status || 'unmatched' })
    if (file.fastHash) await this.upsertFileIndex(file.fastHash, file.fileId)
    return this.getFile(file.fileId)
  }

  async removeFileRecord(fileId) {
    const file = this.getFile(fileId)
    if (!file) return null
    if (file.fastHash) await this.removeFileIndex(file.fastHash, file.fileId)
    if (file.itemId) await this.syncSubtitles(file, [])
    await this.deleteRaw(keyFor(TYPE_PREFIX.file, file.fileId))
    if (file.itemId) {
      const item = this.getItem(file.itemId)
      if (item) {
        await this.upsertItem({
          ...item,
          fileIds: ensureArray(item.fileIds).filter(id => id !== file.fileId)
        })
        await this.repairItem(file.itemId)
      }
    }
    return file
  }

  catalog() {
    const index = this.index
    if (index.rows) return index.rows
    const groups = new Map()
    const rows = []
    for (const [key, record] of Object.entries(this.store())) {
      if (key.startsWith(TYPE_PREFIX.file) && record.status === 'unmatched') {
        rows.push(toUnmatchedItem(record))
      }
      if (!key.startsWith(TYPE_PREFIX.item)) continue
      const item = toLibraryItem(this, record)
      if (!item.preferredFile && (item.statusSummary !== 'missing' || !this.index.files.has(item.itemId))) continue
      if (!isEpisodicItem(item)) {
        rows.push(item)
        continue
      }
      const group = buildShowGroupKey(item)
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group).push(item)
    }
    for (const episodes of groups.values()) rows.push(toShowItem(this, episodes))
    index.rows = rows.sort((a, b) => recentTime(b) - recentTime(a))
    return index.rows
  }

  listShows(options = {}) {
    return this.listItems({ ...options, mediaType: 'tv' })
  }

  listItems({ section, query = '', mediaType, status, subtitles, watchState, season, sort = 'recent' } = {}) {
    const text = query.trim().toLowerCase()
    const items = this.catalog().filter(item => {
      if (mediaType && item.mediaType !== mediaType) return false
      if (section === 'movies' && item.mediaType !== 'movie') return false
      if (section === 'shows' && item.mediaType !== 'tv') return false
      if (section === 'anime' && item.mediaType !== 'anime') return false
      if (section === 'recent' && item.statusSummary !== 'imported') return false
      if (section === 'incoming' && item.statusSummary !== 'incoming') return false
      if (section === 'unmatched' && item.statusSummary !== 'unmatched') return false
      if (status && item.statusSummary !== status && !(status === 'missing' && item.libraryShow?.hasMissingEpisodes)) return false
      if (subtitles && !item.subtitles.length) return false
      if (section === 'continue' || watchState === 'continue') {
        if (!item.preferredFile || item.watch?.completed || !(item.watch?.percent > 0)) return false
      }
      if (watchState === 'completed' && !item.watch?.completed) return false
      if (season != null && season !== '') {
        if (item.libraryShow ? !item.libraryShow.seasons[Number(season)] : Number(item.season || 1) !== Number(season)) return false
      }
      return !text || matchesQuery(item, text) || item.libraryShow?.episodes.some(ep => matchesQuery(ep, text))
    })
    if (sort === 'title') items.sort((a, b) => String(a.canonicalTitle || '').localeCompare(String(b.canonicalTitle || '')))
    if (sort === 'watch') items.sort((a, b) => Number(b.watch?.lastPlayedAt || 0) - Number(a.watch?.lastPlayedAt || 0))
    return items
  }

  listSection(section, limit = 20) {
    return this.listItems({ section }).slice(0, limit)
  }

  computeAllSections(limit = 20) {
    const { sections } = this.index
    if (sections.has(limit)) return sections.get(limit)
    const data = [
      ['Continue Watching', 'continue'], ['Recently Added', 'recent'],
      ['Movies', 'movies'], ['Shows', 'shows'], ['Anime', 'anime'], ['Unmatched Files', 'unmatched']
    ].map(([title, section]) => ({ title, section, items: this.listSection(section, limit) }))
      .filter(section => section.items.length)
    sections.set(limit, data)
    return data
  }

  async findPreferredFile({ provider, mediaId, season, episode }) {
    const identity = { provider, mediaId, season, episode }
    const items = this.getItemsByIdentity(identity)
    if (episode != null) {
      const matches = this.index.episodes.get(mediaIdentityKey(identity)) || []
      for (const id of matches) items.push(this.getItem(id))
      if (season == null) items.push(...this.getItemsByIdentity({ provider, mediaId }))
    }
    for (const item of uniqueByKey(items, 'itemId')) {
      const file = this.choosePreferredFile(item.itemId)
      if (file) return { item, file, subtitles: this.getSubtitlesForItem(item.itemId), watch: this.getWatch(item.itemId) }
    }
    return null
  }

  findByTorrentInfoHash(infoHash) {
    if (!infoHash) return null
    const files = this.listPrefix(TYPE_PREFIX.file)
      .filter(file => file.torrentInfoHash === infoHash && file.absolutePath && !['missing', 'duplicate'].includes(file.status))
      .sort((a, b) => libraryRecentTime(b) - libraryRecentTime(a))
    const file = files[0]
    if (!file?.itemId) return null
    const item = this.getItem(file.itemId)
    if (!item) return null
    return {
      item,
      file,
      subtitles: this.getSubtitlesForItem(item.itemId),
      watch: this.getWatch(item.itemId)
    }
  }

  async updateWatch({ itemId, positionSec, durationSec, completed = false }) {
    if (!itemId) return null
    const percent = durationSec > 0 ? Math.max(0, Math.min(100, Math.round((positionSec / durationSec) * 100))) : 0
    const existing = this.getWatch(itemId) || {}
    return this.upsertWatch(itemId, {
      itemId,
      lastPlayedAt: now(),
      positionSec,
      durationSec,
      percent,
      completed,
      playCount: Number(existing.playCount || 0) + (completed ? 1 : 0)
    })
  }

  async markMissing(absolutePath) {
    const file = this.getFileByPath(absolutePath)
    if (!file) return null
    await this.upsertFile({ ...file, status: 'missing' })
    if (file.itemId) await this.repairItem(file.itemId)
    return this.getFile(file.fileId)
  }

  async autoAttachFastHash(filePath) {
    return getFastHash(filePath)
  }

  resolveMediaSnapshot(item) {
    const cached = mediaCache.value[item?.mediaId]
    // TMDB movie and TV identifiers can also coincide with AniList ids.
    const compatible = cached && (!item?.mediaSnapshot ||
      (cached.source === item.mediaSnapshot.source && cached.format === item.mediaSnapshot.format))
    return normalizeLibraryMedia(compatible ? cached : item?.mediaSnapshot || null, item)
  }
}

export const libraryVersion = writable(Date.now())
export const libraryRepository = new LibraryRepository()
export default libraryRepository
