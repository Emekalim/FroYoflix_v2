import { IPC, ELECTRON } from '@/modules/bridge.js'
import MediaResolver from '@/modules/resolver/MediaResolver.js'
import { settings } from '@/modules/settings.js'
import { loadedTorrent, seedingTorrents, stagingTorrents, completedTorrents } from '@/modules/torrent.js'
import { isExtraVideo, resolveDumpVideo } from '@/modules/library/dumpResolver.js'
import { canImportTorrent } from '@/modules/library/downloads.js'
import { subRx, videoRx, subtitleExtensions, videoExtensions } from '@/modules/util.js'
import libraryRepository, { buildFileId, buildSubtitleId } from '@/modules/library/LibraryRepository.js'
import { buildCanonicalPaths, getCanonicalTitle } from '@/modules/library/pathSanitizer.js'
import MovieParser from '@/modules/resolver/parsers/MovieParser.js'

function getSeparator(...values) {
  return values.some(value => String(value || '').includes('\\')) ? '\\' : '/'
}

function joinPath(...segments) {
  const separator = getSeparator(...segments)
  const [first, ...rest] = segments
  const normalizedFirst = String(first || '').replace(/[\\/]+$/g, '')
  const normalizedRest = rest
    .map(value => String(value || '').replace(/^[\\/]+|[\\/]+$/g, ''))
    .filter(Boolean)
  return [normalizedFirst, ...normalizedRest].filter(Boolean).join(separator)
}

function basename(value) {
  return String(value || '').split(/[\\/]/).pop() || ''
}

function dirname(value) {
  const normalized = String(value || '').replace(/[\\/]+$/g, '')
  const parts = normalized.split(/[\\/]/)
  if (parts.length <= 1) return normalized
  parts.pop()
  if (parts.length === 1 && /^[A-Za-z]:$/.test(parts[0])) return `${parts[0]}${getSeparator(value)}`
  return parts.join(getSeparator(value)) || getSeparator(value)
}

function extname(value) {
  const base = basename(value)
  const index = base.lastIndexOf('.')
  return index >= 0 ? base.slice(index) : ''
}

function containsSegment(value, segment) {
  const normalized = `/${String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')}/`
  return normalized.includes(`/${segment}/`)
}

function normalizePath(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function getRootRelativePath(value, rootPath = getLibraryRoot()) {
  const normalizedValue = normalizePath(value)
  const normalizedRoot = normalizePath(rootPath)
  if (!normalizedValue || !normalizedRoot) return null
  if (normalizedValue === normalizedRoot) return ''
  if (!normalizedValue.startsWith(`${normalizedRoot}/`)) return null
  return normalizedValue.slice(normalizedRoot.length + 1)
}

const dumpResolverVersion = 2

function isDumpPath(path, rootPath) {
  return getRootRelativePath(path, rootPath)?.startsWith('Dump/')
}

function getManagedBucketName(value, rootPath = getLibraryRoot()) {
  const relative = getRootRelativePath(value, rootPath)
  const firstSegment = relative?.split('/').filter(Boolean)[0]
  return ['Movies', 'Shows', 'Anime'].includes(firstSegment) ? firstSegment : null
}

function isSubtitlePath(value) {
  return containsSegment(value, 'Subtitles')
}

function isManagedBucketPath(value, rootPath = getLibraryRoot()) {
  return !!getManagedBucketName(value, rootPath)
}

function isFroyoPath(value) {
  return containsSegment(value, '.froyo')
}

function getLibraryRoot() {
  return settings.value.torrentPathNew || ''
}

export function getIncomingRoot(rootPath = getLibraryRoot()) {
  return joinPath(rootPath, '.froyo', 'incoming')
}

export function getManagedIncomingPath(infoHash, rootPath = getLibraryRoot()) {
  return joinPath(getIncomingRoot(rootPath), infoHash || 'manual')
}

function stem(name) {
  const extension = extname(name)
  return basename(name || '').slice(0, extension ? -extension.length : undefined)
}

function makeStableKey(value) {
  const text = String(value || '')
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
  return `${partA}${partB}${partA}`
}

function normalizeStem(value) {
  return stem(value).toLowerCase().replace(/[\s._-]+/g, '')
}

function inferLanguage(name) {
  const lower = String(name || '').toLowerCase()
  if (/\benglish\b|^\(eng\)/.test(lower)) return 'eng'
  if (/\bspanish\b/.test(lower)) return 'spa'
  if (/\bfrench\b/.test(lower)) return 'fre'
  for (const code of ['eng', 'en', 'jpn', 'jp', 'spa', 'es', 'ger', 'de', 'ita', 'fr', 'fre', 'pt', 'por']) {
    if (lower.includes(`.${code}.`) || lower.endsWith(`.${code}`) || lower.includes(`[${code}]`)) return code
  }
  return null
}

function inferResolution(name) {
  const match = String(name || '').match(/\b(\d{3,4})p\b/i)
  return match ? Number(match[1]) : null
}

function inferReleaseGroup(name) {
  const match = String(name || '').match(/^\[([^\]]+)\]/)
  return match?.[1] || null
}

async function scanPath(targetPath, recursive = true) {
  if (!ELECTRON) return []
  return IPC.invoke('library:scan', { path: targetPath, recursive, extensions: [...videoExtensions, ...subtitleExtensions, 'idx'] })
}

async function movePath(src, dest, rootPath) {
  if (!ELECTRON) throw new Error('Library moves are only implemented for Electron in v1')
  return IPC.invoke('library:move', { src, dest, rootPath })
}

async function exists(targetPath) {
  if (!ELECTRON) return false
  return IPC.invoke('library:exists', { path: targetPath })
}

async function readText(targetPath) {
  if (!ELECTRON) return null
  return IPC.invoke('library:readText', { path: targetPath })
}

async function writeText(targetPath, content) {
  if (!ELECTRON) throw new Error('Library metadata writes are only implemented for Electron in v1')
  return IPC.invoke('library:writeText', { path: targetPath, content })
}

function buildMetadataRecordPath(absolutePath, rootPath) {
  return joinPath(rootPath, '.froyo', 'library-metadata', 'by-path', `${makeStableKey(absolutePath)}.json`)
}

function buildMetadataRelPathRecordPath(relativePath, rootPath) {
  return joinPath(rootPath, '.froyo', 'library-metadata', 'by-relpath', `${makeStableKey(relativePath)}.json`)
}

function getMetadataRelativePath(absolutePath, rootPath) {
  const relative = getRootRelativePath(absolutePath, rootPath)
  if (relative == null) return null
  return normalizePath(relative)
}

function toStoredMetadata(identity) {
  return {
    provider: identity.provider,
    mediaId: identity.mediaId,
    mediaType: identity.mediaType,
    canonicalTitle: identity.canonicalTitle,
    season: identity.season ?? null,
    episode: identity.episode ?? null,
    episodeRange: identity.episodeRange || null,
    mediaSnapshot: identity.mediaSnapshot || null
  }
}

function fromStoredMetadata(stored) {
  if (!stored?.provider || stored?.provider === 'local' || !stored?.mediaId || !stored?.mediaType || !stored?.mediaSnapshot) return null
  return {
    media: stored.mediaSnapshot,
    episode: stored.mediaType === 'movie' ? null : (stored.episode ?? stored.episodeRange?.first ?? 1),
    season: stored.mediaType === 'movie' ? null : (stored.season ?? 1),
    parseObject: {
      media_title: stored.canonicalTitle || getCanonicalTitle(stored.mediaSnapshot),
      anime_title: stored.canonicalTitle || getCanonicalTitle(stored.mediaSnapshot),
      season_number: stored.season ?? null,
      anime_season: stored.season ?? null,
      episode_number: stored.episode ?? stored.episodeRange?.first ?? null,
      episodeRange: stored.episodeRange || null
    },
    mediaType: stored.mediaType,
    provider: stored.provider,
    failed: false
  }
}

async function readStoredMetadata(absolutePath, rootPath) {
  const recordPath = buildMetadataRecordPath(absolutePath, rootPath)
  const raw = await readText(recordPath)
  if (raw) {
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  }

  const relativePath = getMetadataRelativePath(absolutePath, rootPath)
  if (!relativePath) return null
  const relRecordPath = buildMetadataRelPathRecordPath(relativePath, rootPath)
  const relRaw = await readText(relRecordPath)
  if (!relRaw) return null
  try {
    return JSON.parse(relRaw)
  } catch {
    return null
  }
}

async function writeStoredMetadata(absolutePath, rootPath, identity) {
  const recordPath = buildMetadataRecordPath(absolutePath, rootPath)
  const relativePath = getMetadataRelativePath(absolutePath, rootPath)
  const payload = {
    version: 1,
    absolutePath,
    relativePath,
    ...toStoredMetadata(identity),
    savedAt: Date.now()
  }
  await writeText(recordPath, JSON.stringify(payload, null, 2))
  if (relativePath) {
    const relRecordPath = buildMetadataRelPathRecordPath(relativePath, rootPath)
    await writeText(relRecordPath, JSON.stringify(payload, null, 2))
  }
  return recordPath
}

function getManagedMediaType(filePath, rootPath = getLibraryRoot()) {
  const bucket = getManagedBucketName(filePath, rootPath)
  if (bucket === 'Movies') return 'movie'
  if (bucket === 'Shows') return 'tv'
  if (bucket === 'Anime') return 'anime'
  return null
}

function inferManagedMovieMedia(videoFile) {
  const folderName = basename(dirname(videoFile.path))
  const parsed = new MovieParser(folderName === 'Movies' ? videoFile.name : folderName || videoFile.name).parse() || new MovieParser(videoFile.name).parse()
  const title = parsed?.title || stem(videoFile.name)
  const year = parsed?.year || null
  return {
    id: `local:${makeStableKey(videoFile.path)}`,
    title: {
      userPreferred: title,
      romaji: title,
      english: title,
      native: title
    },
    mediaType: 'movie',
    source: 'LOCAL',
    format: 'MOVIE',
    type: 'MOVIE',
    year,
    seasonYear: year,
    coverImage: null,
    bannerImage: null,
    genres: [],
    tags: [],
    mediaListEntry: null,
    relations: { edges: [] },
    recommendations: { edges: [] },
    stats: { scoreDistribution: [] },
    airingSchedule: { nodes: [] },
    nextAiringEpisode: null
  }
}

function inferManagedSeriesTitle(videoFile, rootPath, bucketName) {
  const relative = getRootRelativePath(videoFile.path, rootPath)
  const parts = normalizePath(relative || '').split('/').filter(Boolean)
  if (parts[0] === bucketName && parts.length > 2) return parts[1]
  const title = stem(videoFile.name).split(/[ ._-]*(?:s\d{1,2}e|\b\d{1,2}x)\d+/i)[0]
  if (title) return title.replace(/[._]/g, ' ')
  return stem(videoFile.name)
}

function inferManagedSeriesMedia(videoFile, rootPath, mediaType) {
  const bucketName = mediaType === 'tv' ? 'Shows' : 'Anime'
  const title = inferManagedSeriesTitle(videoFile, rootPath, bucketName) || stem(videoFile.name)
  const idSource = `${bucketName}:${title}`
  return {
    id: `local:${mediaType}:${makeStableKey(idSource)}`,
    title: {
      userPreferred: title,
      romaji: title,
      english: title,
      native: title
    },
    mediaType,
    source: 'LOCAL',
    format: 'TV',
    type: 'TV',
    year: null,
    seasonYear: null,
    coverImage: null,
    bannerImage: null,
    genres: [],
    tags: [],
    mediaListEntry: null,
    relations: { edges: [] },
    recommendations: { edges: [] },
    stats: { scoreDistribution: [] },
    airingSchedule: { nodes: [] },
    nextAiringEpisode: null
  }
}

function inferManagedResolved(videoFile, rootPath) {
  const mediaType = getManagedMediaType(videoFile.path, rootPath)
  if (!mediaType) return null

  if (mediaType === 'movie') {
    return {
      media: inferManagedMovieMedia(videoFile),
      episode: null,
      season: null,
      parseObject: {
        file_name: basename(videoFile.path),
        media_title: stem(videoFile.name),
        anime_title: stem(videoFile.name)
      },
      mediaType,
      provider: 'local',
      failed: false
    }
  }

  const name = stem(videoFile.name)
  const pair = name.match(/S(\d{1,2})E(\d{1,3})(?:-?E(\d{1,3}))?/i) ||
    name.match(/\b(\d{1,2})x(\d{1,3})\b/i)
  const folderSeason = basename(dirname(videoFile.path)).match(/^Season[ ._-]*(\d+)$/i)
  const standalone = name.match(/^(?:E(?:pisode)?[ ._-]*)?(\d{1,3})(?:\b|_)/i)
  const season = Number(pair?.[1] ?? folderSeason?.[1] ?? 1)
  const episode = Number(pair?.[2] ?? standalone?.[1] ?? 1)
  const media = inferManagedSeriesMedia(videoFile, rootPath, mediaType)
  const title = inferManagedSeriesTitle(videoFile, rootPath, mediaType === 'tv' ? 'Shows' : 'Anime')
  return {
    media,
    episode,
    season,
    parseObject: {
      file_name: basename(videoFile.path),
      media_title: title,
      anime_title: title,
      season_number: season,
      anime_season: season,
      episode_number: episode,
      episodeRange: pair?.[3] ? { first: episode, last: Number(pair[3]) } : null
    },
    mediaType,
    provider: 'local',
    failed: false
  }
}

async function buildImportedVideoRecord({ itemId, sourcePath, videoPath, infoHash, sourceKind, name, size, mtime, fastHash, status = 'imported' }) {
  const fileId = buildFileId({ absolutePath: videoPath, size, fastHash })
  return {
    fileId,
    itemId,
    absolutePath: videoPath,
    canonicalPath: videoPath,
    sourcePath,
    sourceKind,
    torrentInfoHash: infoHash || null,
    status,
    size,
    mtime,
    fastHash,
    resolution: inferResolution(name),
    releaseGroup: inferReleaseGroup(name),
    importedAt: Date.now(),
    lastSeenAt: Date.now()
  }
}

async function buildImportedSubtitleRecord({ itemId, fileId, absolutePath, size, mtime, language }) {
  const subtitleId = buildSubtitleId({ absolutePath, itemId })
  return {
    subtitleId,
    itemId,
    fileId,
    absolutePath,
    language,
    format: extname(absolutePath).replace(/^\./, ''),
    size,
    mtime
  }
}

async function indexResolvedVideo(videoFile, result, subtitleFiles, infoHash, rootPath, sourceKind = 'torrent', options = {}) {
  const { moveFiles = true, usedSubtitlePaths = new Set() } = options
  const canonical = buildCanonicalPaths({
    rootPath,
    media: result.media,
    mediaType: result.mediaType,
    season: result.season,
    episode: result.episode,
    episodeRange: result.parseObject?.episodeRange,
    extension: extname(videoFile.name).replace(/^\./, '')
  })

  if (moveFiles && !canMoveSource(videoFile.path, rootPath)) throw new Error('Download is in use or incomplete')
  const movedVideo = moveFiles
    ? await movePath(videoFile.path, canonical.videoPath, rootPath)
    : {
        path: videoFile.path,
        size: videoFile.size || 0,
        mtime: videoFile.mtime || Date.now()
      }
  const fastHash = await libraryRepository.autoAttachFastHash(movedVideo.path)

  // Determine season: prefer resolver result, then try filename SxxExx pattern, then default to 1
  let resolvedSeason = result.season ?? null
  if (result.mediaType !== 'movie' && !resolvedSeason) {
    const seasonMatch = String(videoFile.name || '').match(/[Ss](\d{1,2})[Ee]\d{1,2}/)
    if (seasonMatch) resolvedSeason = parseInt(seasonMatch[1], 10)
  }

  const identity = {
    provider: result.provider,
    mediaId: result.provider === 'tmdb'
      ? result.media.tmdbId || result.media.externalIds?.tmdb || result.media.id
      : result.media.id,
    mediaType: result.mediaType,
    canonicalTitle: getCanonicalTitle(result.media),
    season: resolvedSeason ?? (result.mediaType === 'movie' ? null : 1),
    episode: result.mediaType === 'movie' ? null : result.episode,
    episodeRange: result.parseObject?.episodeRange || null,
    mediaSnapshot: result.media
  }

  const candidateFile = await buildImportedVideoRecord({
    itemId: null,
    sourcePath: videoFile.path,
    videoPath: movedVideo.path,
    infoHash,
    sourceKind,
    name: videoFile.name,
    size: movedVideo.size || videoFile.size || 0,
    mtime: movedVideo.mtime || videoFile.mtime || Date.now(),
    fastHash
  })

  const previous = libraryRepository.getFileByPath(movedVideo.path)
  if (previous) {
    candidateFile.importedAt = previous.importedAt
    candidateFile.torrentInfoHash ||= previous.torrentInfoHash
    candidateFile.sourceKind = previous.sourceKind
    candidateFile.sourcePath = previous.sourcePath
  }
  const existingMatches = fastHash ? libraryRepository.getFilesByFastHash(fastHash) : []
  const otherMatches = existingMatches.filter(file =>
    !['unmatched', 'missing'].includes(file?.status) &&
    file?.fileId !== candidateFile.fileId &&
    file?.absolutePath !== candidateFile.absolutePath &&
    file?.canonicalPath !== candidateFile.canonicalPath &&
    file?.sourcePath !== candidateFile.sourcePath
  )
  const existingIdentityItems = libraryRepository.getItemsByIdentity(identity)
  const samePhysicalFileAlreadyAttached = existingIdentityItems.some(item =>
    (item?.fileIds || []).includes(candidateFile.fileId)
  )

  const hasOtherCopy = existingIdentityItems.some(item =>
    libraryRepository.getFilesForItem(item.itemId).some(file =>
      file.absolutePath !== candidateFile.absolutePath && !['missing', 'duplicate'].includes(file.status)))
  if (hasOtherCopy && otherMatches.some(file => Number(file.size || 0) === Number(candidateFile.size || 0))) {
    candidateFile.status = 'duplicate'
  } else if (hasOtherCopy && !samePhysicalFileAlreadyAttached) {
    candidateFile.status = 'alternate'
  }

  const matchedSubtitles = subtitleFiles
    .filter(subtitle => !usedSubtitlePaths.has(subtitle.path))
  const subtitleRecords = []
  for (const subtitle of matchedSubtitles) {
    try {
      const subtitleTarget = buildCanonicalPaths({
        rootPath,
        media: result.media,
        mediaType: result.mediaType,
        season: result.season,
        episode: result.episode,
        episodeRange: result.parseObject?.episodeRange,
        subtitleExtension: extname(subtitle.name).replace(/^\./, ''),
        language: inferLanguage(subtitle.name)
      })
      if (moveFiles && !canMoveSource(subtitle.path, rootPath)) break
      const movedSubtitle = moveFiles
        ? await movePath(subtitle.path, subtitleTarget.subtitlePath, rootPath)
        : {
            path: subtitle.path,
            size: subtitle.size || 0,
            mtime: subtitle.mtime || Date.now()
          }
      usedSubtitlePaths.add(subtitle.path)
      subtitleRecords.push(await buildImportedSubtitleRecord({
        itemId: null,
        fileId: candidateFile.fileId,
        absolutePath: movedSubtitle.path,
        size: movedSubtitle.size || subtitle.size || 0,
        mtime: movedSubtitle.mtime || subtitle.mtime || Date.now(),
        language: inferLanguage(subtitle.name)
      }))
    } catch (err) {
      console.warn('[Library] Subtitle move failed, skipping:', subtitle.path, err)
    }
  }

  const item = await libraryRepository.recordImportedMedia({
    identity,
    file: candidateFile,
    subtitles: subtitleRecords
  })

  if (previous && previous.fileId !== candidateFile.fileId) await libraryRepository.removeFileRecord(previous.fileId)
  if (identity.provider !== 'local') {
    await writeStoredMetadata(movedVideo.path, rootPath, identity)
  }

  return item
}

function mapSelectedMedia(media) {
  const provider = media?.source === 'TMDB' ? 'tmdb' : 'anilist'
  const mediaType = media?.source === 'TMDB'
    ? (media?.format === 'MOVIE' ? 'movie' : 'tv')
    : 'anime'
  return { provider, mediaType }
}

async function recordUnmatchedVideo(videoFile, infoHash, sourceKind, rootPath) {
  const fastHash = await libraryRepository.autoAttachFastHash(videoFile.path)
  const fileId = buildFileId({ absolutePath: videoFile.path, size: videoFile.size || 0, fastHash })
  return libraryRepository.recordUnmatchedFile({
    fileId,
    itemId: null,
    absolutePath: videoFile.path,
    canonicalPath: videoFile.path,
    sourcePath: videoFile.path,
    sourceKind,
    torrentInfoHash: infoHash || null,
    status: 'unmatched',
    ...(isDumpPath(videoFile.path, rootPath) && { dumpResolverVersion }),
    size: videoFile.size || 0,
    mtime: videoFile.mtime || Date.now(),
    fastHash,
    resolution: inferResolution(videoFile.name),
    releaseGroup: inferReleaseGroup(videoFile.name),
    importedAt: Date.now(),
    lastSeenAt: Date.now()
  })
}

// A stopped download can have a full-size sparse file. Only the torrent
// client knows whether every piece is present and it has released the store.
function canMoveSource(path, rootPath) {
  const relative = getRootRelativePath(path, getIncomingRoot(rootPath))
  if (relative == null) return !isFroyoPath(path)
  const hash = relative.split('/')[0].toLowerCase()
  if (hash === 'manual') return true
  const matches = torrent => torrent?.infoHash?.toLowerCase() === hash
  if (matches(loadedTorrent.value) || stagingTorrents.value.some(matches) || seedingTorrents.value.some(matches)) return false
  const completed = completedTorrents.value.find(matches)
  return completed ? canImportTorrent(completed) : verifiedOrphans.has(hash)
}

// Folders the torrent client no longer knows about. Electron confirms that the
// client has no metadata for the hash and that every file is fully written.
// The approval only lasts for the ingest pass that requested it.
const verifiedOrphans = new Set()
async function verifyOrphan(infoHash, rootPath) {
  const hash = infoHash.toLowerCase()
  const matches = torrent => torrent?.infoHash?.toLowerCase() === hash
  if (hash === 'manual' || matches(loadedTorrent.value) || stagingTorrents.value.some(matches) ||
      seedingTorrents.value.some(matches) || completedTorrents.value.some(matches)) return false
  const verified = await IPC.invoke('library:verifyOrphan', { rootPath, infoHash: hash }).catch(() => false)
  if (verified === true) verifiedOrphans.add(hash)
  return verified === true
}

// Serialize writes from user scans, manual matches and completion events. A
// rejected scan must not prevent later work from running.
let pending = Promise.resolve()
function enqueue(operation) {
  const result = pending.then(operation)
  pending = result.catch(() => {})
  return result
}

// Match sidecars within their folder by the longest shared filename stem.
// A season folder can contain thousands of videos and several tracks each.
function groupSubtitles(files, rootPath, previousSources = []) {
  const videos = new Map()
  const singleVideo = new Map()
  const groups = new Map()
  const indexes = new Set()
  for (const file of files) {
    if (file.type !== 'file') continue
    if (/\.idx$/i.test(file.name)) indexes.add(file.path.slice(0, -4).toLowerCase())
    if (!videoRx.test(file.name) || isSubtitlePath(file.path) || file.name.startsWith('._')) continue
    if (isDumpPath(file.path, rootPath) && isExtraVideo(file)) continue
    const folder = dirname(file.path)
    videos.set(joinPath(folder, normalizeStem(file.name)), file.path)
    singleVideo.set(folder, singleVideo.has(folder) ? null : file.path)
  }
  for (const file of previousSources) {
    const folder = dirname(file.sourcePath)
    singleVideo.set(folder, singleVideo.has(folder) ? null : file.absolutePath)
  }
  for (const file of files) {
    if (file.type !== 'file' || !subRx.test(file.name) || file.name.startsWith('._')) continue
    if (isDumpPath(file.path, rootPath) && /\.txt$/i.test(file.name)) continue
    // VobSub needs both files. Leave the pair together until we can import both.
    if (/\.sub$/i.test(file.name) && indexes.has(file.path.slice(0, -4).toLowerCase())) continue
    const parent = dirname(file.path)
    const folder = /^sub(?:title)?s$/i.test(basename(parent)) ? dirname(parent) : parent
    const name = normalizeStem(file.name)
    let video
    for (let end = name.length; end > 0; end--) {
      if (/\d/.test(name[end - 1]) && /\d/.test(name[end])) continue
      video = videos.get(joinPath(folder, name.slice(0, end)))
      if (video) break
    }
    const single = singleVideo.get(folder)
    if (!video && single && /^(?:english|eng|en|(?:castilian|latinamerican)?spanish|spa|es|french|fre|fr)(?:sdh|forced)?$/i.test(name)) {
      video = single
    }
    if (!video && single && isDumpPath(file.path, rootPath)) {
      const title = normalizeStem(single).split(/[(\[]?(?:19|20)\d{2}/)[0]
      if (title.length >= 4 && name.replace(/^\(eng\)/, '').startsWith(title)) video = single
    }
    if (!video) continue
    if (!groups.has(video)) groups.set(video, [])
    groups.get(video).push(file)
  }
  return groups
}

async function resolveVideo(file, rootPath) {
  if (isDumpPath(file.path, rootPath)) {
    const { getProvider } = await import('@/modules/providers/index.js')
    return resolveDumpVideo(file, getProvider('tmdb'))
  }
  const expectedType = getManagedMediaType(file.path, rootPath)
  if (expectedType) {
    const restored = fromStoredMetadata(await readStoredMetadata(file.path, rootPath))
    if (restored?.mediaType === expectedType) {
      const season = file.name.match(/S(\d{1,2})E\d+/i)
      if (season && expectedType !== 'movie') restored.season = Number(season[1])
      return restored
    }
  }
  if (!expectedType) {
    // Downloads use the same unique-title match as Dump. The generic
    // resolver cannot score TV episodes above its threshold from search
    // results alone, so it is only a fallback (for example, anime on AniList).
    const { getProvider } = await import('@/modules/providers/index.js')
    let tmdb = null
    try {
      tmdb = getProvider('tmdb')
    } catch (error) {
      console.warn('[Library] TMDB is unavailable for download matching', error)
    }
    const strict = tmdb && await resolveDumpVideo(file, tmdb)
    if (strict) return strict
  }
  const [result] = await MediaResolver.resolveFileMedia([file.name])
  if (result?.retryable) throw new Error(`Metadata lookup unavailable for ${file.name}`)
  if (!result?.failed && result?.media && result.provider && result.mediaType &&
      (!expectedType || result.mediaType === expectedType)) {
    if (result.mediaType === 'tv') {
      const pair = file.name.match(/S(\d{1,2})E(\d{1,3})(?:-?E(\d{1,3}))?/i)
      if (pair) {
        result.season = Number(pair[1])
        result.episode = Number(pair[2])
        if (pair[3]) result.parseObject = { ...result.parseObject, episodeRange: { first: result.episode, last: Number(pair[3]) } }
      }
    }
    return result
  }
  return expectedType ? inferManagedResolved(file, rootPath) : null
}

// A sidecar can arrive after the original movie was filed. Only reconnect it
// when one indexed destination still exists for that release folder.
async function recoverDumpSubtitles(previousSources, subtitles, rootPath) {
  for (const { absolutePath } of previousSources) {
    const tracks = subtitles.get(absolutePath) || []
    for (const track of tracks) {
      if (!isDumpPath(track.path, rootPath)) continue
      const language = inferLanguage(track.name)
      const name = stem(absolutePath) + (language ? '.' + language : '') + extname(track.name)
      try {
        const moved = await movePath(track.path, joinPath(dirname(absolutePath), 'Subtitles', name), rootPath)
        Object.assign(track, moved, { name: basename(moved.path) })
      } catch (error) {
        console.warn('[Library] Could not move late subtitle', error)
      }
    }
    if (tracks.length) subtitles.set(absolutePath, tracks.filter(track => !isDumpPath(track.path, rootPath)))
  }
}

async function processScannedFiles(files, { rootPath, infoHash = null, sourceKind = 'manual', previousSources = [] }) {
  const subtitles = groupSubtitles(files, rootPath, previousSources)
  await recoverDumpSubtitles(previousSources, subtitles, rootPath)
  const usedSubtitlePaths = new Set()
  const changed = []
  const imported = []
  for (const video of files) {
    if (video.type !== 'file' || !videoRx.test(video.name) || video.name.startsWith('._') || isSubtitlePath(video.path)) continue
    const dump = isDumpPath(video.path, rootPath)
    const existing = libraryRepository.getFileByPath(video.path)
    if (dump && isExtraVideo(video)) {
      if (existing?.status === 'unmatched') await libraryRepository.removeFileRecord(existing.fileId)
      continue
    }
    const tracks = subtitles.get(video.path) || []
    // Outside Dump, an unmatched file may only have hit a provider outage. Dump
    // files are retried when dumpResolverVersion changes instead.
    const retryMatch = !dump && existing?.status === 'unmatched'
    if (existing && !retryMatch && (!dump || existing.dumpResolverVersion === dumpResolverVersion) && existing.status !== 'missing' && existing.size === video.size && existing.mtime === video.mtime &&
        (!existing.itemId || libraryRepository.getItem(existing.itemId))) {
      if (existing.itemId && (tracks.length || libraryRepository.getSubtitlesForItem(existing.itemId).length)) {
        await libraryRepository.syncSubtitles(existing, tracks.map(track => ({
          absolutePath: track.path, size: track.size, mtime: track.mtime,
          language: inferLanguage(track.name), format: extname(track.name).slice(1)
        })))
      }
      continue
    }
    changed.push({ video, tracks, existing })
  }

  // Bound provider work and keep commits ordered for alternate files and sidecars.
  for (let start = 0; start < changed.length; start += 4) {
    const batch = changed.slice(start, start + 4)
    const results = await Promise.allSettled(batch.map(({ video }) => resolveVideo(video, rootPath)))
    for (const [index, { video, tracks, existing }] of batch.entries()) {
      if (!canMoveSource(video.path, rootPath)) continue
      const resolution = results[index]
      if (resolution.status === 'rejected') {
        console.warn('[Library] Could not resolve video, will retry', resolution.reason)
        continue
      }
      if (!resolution.value) {
        if (existing?.itemId && isDumpPath(video.path, rootPath)) continue
        const unmatched = await recordUnmatchedVideo(video, infoHash, sourceKind, rootPath)
        if (existing && existing.fileId !== unmatched.fileId) await libraryRepository.removeFileRecord(existing.fileId)
        imported.push(unmatched)
        continue
      }
      const item = await indexResolvedVideo(video, resolution.value, tracks, infoHash, rootPath, sourceKind, {
        moveFiles: !isManagedBucketPath(video.path, rootPath), usedSubtitlePaths
      })
      if (existing && !item.fileIds.includes(existing.fileId)) await libraryRepository.removeFileRecord(existing.fileId)
      imported.push(item)
    }
  }
  return imported
}

async function ingestIncoming({ infoHash, incomingPath, sourceKind = 'torrent' }, rootPath) {
  if (!ELECTRON || !rootPath || !incomingPath || !infoHash) return []
  if (!/^[a-z0-9]+$/i.test(infoHash)) return []
  if (normalizePath(incomingPath) !== normalizePath(getManagedIncomingPath(infoHash, rootPath))) return []
  if (!(await exists(incomingPath))) return []
  if (!canMoveSource(incomingPath, rootPath) && !(await verifyOrphan(infoHash, rootPath))) return []
  try {
    return await processScannedFiles(await scanPath(incomingPath), { rootPath, infoHash, sourceKind })
  } finally {
    verifiedOrphans.delete(infoHash.toLowerCase())
  }
}

export function ingestDirectory(options) {
  return enqueue(() => ingestIncoming(options, getLibraryRoot()))
}

export async function ingestTorrentCompletion(detail) {
  if (!canImportTorrent(detail)) return []
  return ingestDirectory({
    infoHash: detail.infoHash,
    incomingPath: detail.incomingPath || getManagedIncomingPath(detail.infoHash)
  })
}

async function scanIncoming(rootPath, skipInfoHashes = []) {
  const incomingRoot = getIncomingRoot(rootPath)
  const items = []
  const summary = { scanned: 0, ingested: 0, imported: 0, unmatched: 0 }
  if (!ELECTRON || !rootPath || !(await exists(incomingRoot))) return { items, summary }
  const skip = new Set(skipInfoHashes.filter(Boolean).map(hash => hash.toLowerCase()))
  for (const entry of await scanPath(incomingRoot, false)) {
    if (entry.type !== 'directory') continue
    summary.scanned++
    const infoHash = basename(entry.path)
    if (skip.has(infoHash.toLowerCase())) continue
    const result = await ingestIncoming({
      infoHash, incomingPath: entry.path, sourceKind: infoHash === 'manual' ? 'manual' : 'torrent'
    }, rootPath)
    if (result.length) summary.ingested++
    for (const item of result) {
      items.push(item)
      if (item.status === 'unmatched') summary.unmatched++
      else summary.imported++
    }
  }
  return { items, summary }
}

export function refreshIncoming({ skipInfoHashes = [] } = {}) {
  return enqueue(async () => (await scanIncoming(getLibraryRoot(), skipInfoHashes)).summary)
}

async function updateLibrary() {
  const rootPath = getLibraryRoot()
  if (!rootPath || !ELECTRON) return []
  try {
    // Finish discovery before reconciling missing paths. Unreadable roots must
    // never invalidate an otherwise usable offline index.
    const files = await scanPath(rootPath)
    const seen = new Set(files.map(file => file.path))
    const previous = libraryRepository.listPrefix('file:').filter(file =>
      file.absolutePath && !isFroyoPath(file.absolutePath) && getRootRelativePath(file.absolutePath, rootPath) != null)
    const previousSources = previous.filter(file => isDumpPath(file.sourcePath, rootPath) &&
      isManagedBucketPath(file.absolutePath, rootPath) && file.itemId && seen.has(file.absolutePath))
    const imported = await processScannedFiles(files, { rootPath, previousSources })
    for (const file of previous) {
      if (file.status !== 'missing' && !seen.has(file.absolutePath)) await libraryRepository.markMissing(file.absolutePath)
    }
    const incoming = await scanIncoming(rootPath)
    await IPC.invoke('library:cleanDump', { rootPath, extras: false })
      .catch(error => console.warn('[Library] Empty folder cleanup failed', error))
    const time = Date.now()
    await libraryRepository.setScanState(rootPath, {
      lastScanAt: time, lastFullScanAt: time, scannerVersion: 2, status: 'idle', error: null
    })
    return imported.concat(incoming.items)
  } catch (error) {
    await libraryRepository.setScanState(rootPath, { status: 'error', error: error.message })
    throw error
  }
}

export function cleanDumpFolders() {
  const rootPath = getLibraryRoot()
  return enqueue(() => IPC.invoke('library:cleanDump', { rootPath, extras: true }))
}

export function rebuildLibrary() {
  return enqueue(updateLibrary)
}

export function sweepOrphanedFiles() {
  return enqueue(async () => {
    const rootPath = getLibraryRoot()
    if (!ELECTRON || !rootPath || !(await exists(rootPath))) return { checked: 0, missing: 0 }
    const paths = libraryRepository.listPrefix('file:')
      .filter(file => ['imported', 'alternate'].includes(file.status) && file.absolutePath &&
        getRootRelativePath(file.absolutePath, rootPath) != null && !isFroyoPath(file.absolutePath))
      .map(file => file.absolutePath)
    let missing = 0
    for (let offset = 0; offset < paths.length; offset += 512) {
      const absent = await IPC.invoke('library:missing', paths.slice(offset, offset + 512))
      for (const path of absent) await libraryRepository.markMissing(path)
      missing += absent.length
    }
    return { checked: paths.length, missing }
  })
}

export async function importManualIncoming() {
  return ingestDirectory({
    infoHash: 'manual',
    incomingPath: joinPath(getIncomingRoot(), 'manual'),
    sourceKind: 'manual'
  })
}

export function applyManualMatch(fileOrItem, media) {
  return enqueue(async () => {
    const candidate = fileOrItem?.preferredFile || fileOrItem
    const path = typeof candidate === 'string' ? libraryRepository.getFile(candidate)?.absolutePath : candidate?.absolutePath
    const rootPath = getLibraryRoot()
    const relative = path && rootPath ? getRootRelativePath(path, getIncomingRoot(rootPath)) : null
    const hash = relative?.split('/')[0]
    if (hash && !canMoveSource(path, rootPath)) await verifyOrphan(hash, rootPath)
    try {
      return await matchFile(fileOrItem, media)
    } finally {
      if (hash) verifiedOrphans.delete(hash.toLowerCase())
    }
  })
}

async function matchFile(fileOrItem, media) {
  if (!ELECTRON) throw new Error('Manual library matching is only implemented for Electron in v1')
  const candidate = fileOrItem?.preferredFile || fileOrItem
  const file = typeof candidate === 'string' ? libraryRepository.getFile(candidate) : candidate
  if (!file?.absolutePath) throw new Error('No unmatched file available to match')
  if (!canMoveSource(file.absolutePath, getLibraryRoot())) throw new Error('Download is in use or incomplete')
  if (!media?.id) throw new Error('No media selection was provided')

  const resolved = (await MediaResolver.resolveFileMedia([basename(file.absolutePath)]))?.[0] || {}
  const { provider, mediaType } = mapSelectedMedia(media)
  const season = mediaType === 'movie' ? null : (resolved?.season || resolved?.parseObject?.season || 1)
  const episode = mediaType === 'movie' ? 1 : (resolved?.episode || resolved?.parseObject?.episode || resolved?.parseObject?.episode_number || 1)
  const rootPath = getLibraryRoot()
  const siblings = await scanPath(dirname(file.absolutePath), false)
  const subtitles = groupSubtitles(siblings, rootPath).get(file.absolutePath) || []

  const result = {
    media,
    episode,
    season,
    parseObject: {
      ...(resolved?.parseObject || {}),
      file_name: basename(file.absolutePath),
      anime_title: resolved?.parseObject?.anime_title || resolved?.parseObject?.title || media?.title?.userPreferred || media?.title?.english || media?.name,
      media_title: resolved?.parseObject?.media_title || resolved?.parseObject?.title || media?.title?.userPreferred || media?.title?.english || media?.name,
      anime_season: season,
      episode_number: episode
    },
    mediaType,
    provider,
    failed: false
  }

  const item = await indexResolvedVideo({
    ...file,
    name: basename(file.absolutePath),
    path: file.absolutePath
  }, result, subtitles, file.torrentInfoHash, rootPath, file.sourceKind || 'manual')

  if (!item.fileIds.includes(file.fileId)) await libraryRepository.removeFileRecord(file.fileId)
  return libraryRepository.repairItem(item.itemId)
}
