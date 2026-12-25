import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mkdir, mkdtemp, readFile, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, after } from 'node:test'
import 'fake-indexeddb/auto'
import { resolveDumpVideo } from '../dumpResolver.js'
import { activeInfoHashes, downloadLabel, incomingItems, canImportTorrent } from '../downloads.js'
import { cleanDump, scanLibraryFiles, moveLibraryFile, missingLibraryFiles, verifyOrphanDownload } from '../../../../electron/src/main/libraryFiles.js'

await mkdir(join(process.cwd(), '.context/tmp'), { recursive: true })
const root = await mkdtemp(join(process.cwd(), '.context/tmp/library-test-'))
const calls = []
let resolveName = () => ({ failed: true })
const state = {
  loadedTorrent: { value: {} }, stagingTorrents: { value: [] }, seedingTorrents: { value: [] }, completedTorrents: { value: [] },
  settings: { value: { torrentPathNew: root } },
  resolver: { resolveFileMedia: async names => names.map(name => {
    calls.push('resolve')
    return resolveName(name)
  }) },
  IPC: {
    async invoke(type, options) {
      calls.push(type)
      switch (type) {
        case 'library:cleanDump': return cleanDump(options.rootPath)
        case 'library:scan': return scanLibraryFiles(options)
        case 'library:move': return moveLibraryFile(options)
        case 'library:verifyOrphan': return verifyOrphanDownload(options)
        case 'library:missing': return missingLibraryFiles(options)
        case 'library:hash': return readFile(options.path, 'utf8')
        case 'library:exists': return import('node:fs').then(fs => fs.existsSync(options.path))
        case 'library:readText': return readFile(options.path, 'utf8').catch(() => null)
        case 'library:writeText': return put(options.path, options.content)
        default: throw new Error(type)
      }
    }
  }
}

async function put(path, text = 'data') {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, text)
}

// Load the real cache, repository and scanner with only renderer/IPC dependencies stubbed.
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null }, configurable: true })
globalThis.libraryTest = state
const mocks = {
  '@/modules/providers/index.js': 'export const getProvider = () => globalThis.libraryTest.provider',
  '@/modules/bridge.js': 'export const ELECTRON = true, { IPC } = globalThis.libraryTest',
  '@/modules/torrent.js': 'export const { loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents } = globalThis.libraryTest',
  '@/modules/settings.js': 'export const { settings } = globalThis.libraryTest',
  '@/modules/resolver/MediaResolver.js': 'export default globalThis.libraryTest.resolver',
  '@/modules/util.js': 'export const videoExtensions = ["mkv"], subtitleExtensions = ["srt"], videoRx = /[.]mkv$/i, subRx = /[.]srt$/i',
  './util.js': 'export const generalDefaults = {}, queryDefaults = {}, notifyDefaults = {}, historyDefaults = {}'
}
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (mocks[specifier] && (specifier !== './util.js' || context.parentURL.endsWith('/modules/cache.js'))) {
      return { url: 'data:text/javascript,' + encodeURIComponent(mocks[specifier]), shortCircuit: true }
    }
    if (specifier.startsWith('@/')) return { url: new URL('../../../' + specifier.slice(2), import.meta.url).href, shortCircuit: true }
    if (specifier === 'fast-deep-equal/es6') return next('fast-deep-equal/es6/index.js', context)
    return next(specifier, context)
  }
})
after(async () => {
  hooks.deregister()
  await rm(root, { recursive: true, force: true })
})
const { cache, caches } = await import('../../cache.js')
await cache.isReady
const { default: repo } = await import('../LibraryRepository.js')
const { rebuildLibrary, refreshIncoming, ingestTorrentCompletion, applyManualMatch, sweepOrphanedFiles } = await import('../LibraryIngest.js')

const first = join(root, 'Shows', 'Orbit', 'Season 01', 'Orbit S01E01.mkv')
const second = join(root, 'Shows', 'Orbit', 'Season 02', 'Orbit S02E03-E04.mkv')
const film = join(root, 'Movies', 'Water (2020)', 'Water (2020).mkv')
const track = join(root, 'Shows', 'Orbit', 'Season 01', 'Subtitles', 'Orbit S01E01.en.srt')

test('one grouped show, episode ranges, movie, stable IDs and no expensive work on a warm scan', async () => {
  await put(first, 'first')
  await put(second, 'second')
  await put(film, 'movie')
  await put(track)
  await put(join(root, '.froyo', 'cache', 'noise.mkv'))
  await symlink(first, join(root, 'link.mkv'))
  assert.equal((await rebuildLibrary()).length, 3)
  const [show] = repo.listShows()
  assert.equal(repo.listItems().length, 2)
  assert.equal(repo.listItems({ query: 's02e03' })[0].itemId, show.itemId)
  assert.deepEqual(show.libraryShow.seasons[2].availableEpisodes, [3, 4])
  assert.equal(show.subtitles.length, 1)
  const match = await repo.findPreferredFile({ ...show, season: 2, episode: 4 })
  assert.equal(match.file.absolutePath, second)
  assert.equal(repo.getFilesByFastHash('second').length, 1)
  await repo.updateWatch({ itemId: match.item.itemId, positionSec: 12, durationSec: 24 })
  calls.length = 0
  assert.deepEqual(await rebuildLibrary(), [])
  assert.deepEqual(calls.filter(key => !['library:scan', 'library:exists', 'library:cleanDump'].includes(key)), [])
  assert.equal(repo.listItems({ section: 'continue' })[0].watch.percent, 50)
  assert.equal((await cache.read(caches.LIBRARY, 'file:' + match.file.fileId)).absolutePath, second)
  assert.equal(repo.computeAllSections(0).length, 0)
  assert.ok(repo.computeAllSections(1).length)
  assert.equal(repo.computeAllSections(1), repo.computeAllSections(1))
})

test('sidecar removal and addition are independent from video hashing', async () => {
  await rm(track)
  calls.length = 0
  await rebuildLibrary()
  assert.equal(repo.listItems({ subtitles: true }).length, 0)
  await put(track)
  await rebuildLibrary()
  assert.equal(repo.listShows()[0].subtitles.length, 1)
  assert.ok(!calls.includes('library:hash'))
})

test('replace a file, reconcile missing media, survive a failed scan, then recover', async () => {
  await put(film, 'longer film')
  assert.equal((await rebuildLibrary()).length, 1)
  assert.equal(repo.getFilesByFastHash('movie').length, 0)
  assert.equal(repo.getFilesForItem(repo.getFileByPath(film).itemId).length, 1)
  await rm(film)
  assert.equal((await sweepOrphanedFiles()).missing, 1)
  assert.equal(repo.listItems({ status: 'missing' })[0].mediaType, 'movie')
  await put(film, 'longer film')
  await rebuildLibrary()
  assert.equal(repo.listItems({ status: 'missing' }).length, 0)
  state.settings.value.torrentPathNew = join(root, 'not-mounted')
  await assert.rejects(rebuildLibrary(), /ENOENT/)
  assert.equal(repo.listItems().length, 2)
  state.settings.value.torrentPathNew = root
  await rename(first, first + '.off')
  await rebuildLibrary()
  assert.ok(repo.listShows()[0].libraryShow.hasMissingEpisodes)
  await rename(first + '.off', first)
  await rebuildLibrary()
  assert.equal(repo.listShows()[0].libraryShow.hasMissingEpisodes, false)
})

test('incoming badges, protection through completion, and safe collision handling', async () => {
  const infoHash = 'ab'.repeat(20)
  const incomingPath = join(root, '.froyo', 'incoming', infoHash)
  const source = join(incomingPath, 'download.mkv')
  await put(source, 'download')
  const done = { infoHash, incomingPath, persisted: true, progress: 1 }
  const current = { ...done, streaming: true, progress: 0.55 }
  const items = incomingItems(current, [{ ...current, infoHash: infoHash.toUpperCase() }], [])
  assert.equal(items.length, 1)
  assert.equal(downloadLabel(items[0]), 'Streaming while downloading')
  assert.equal(downloadLabel(incomingItems({ ...current, progress: 1 }, [], [])[0]), 'Streaming')
  for (const flags of [{ incomplete: true }, { progress: 0.99 }, { persisted: false }, { missing: true }, { streaming: true }]) {
    assert.equal(canImportTorrent({ ...done, ...flags }), false)
    assert.deepEqual(await ingestTorrentCompletion({ ...done, ...flags }), [])
  }
  calls.length = 0
  await rebuildLibrary() // Unverified incoming folder
  state.completedTorrents.value = [done]
  state.loadedTorrent.value = current
  await rebuildLibrary()
  await assert.rejects(applyManualMatch({ absolutePath: source }, { id: 10 }), /in use/)
  state.loadedTorrent.value = {}
  for (const store of [state.stagingTorrents, state.seedingTorrents]) {
    store.value = [done]
    await refreshIncoming()
    store.value = []
  }
  assert.ok(!calls.includes('library:move') && !calls.includes('resolve'))
  const resolved = { provider: 'tmdb', mediaType: 'movie', media: { id: 'display:42', tmdbId: 42, title: 'Water', year: 2020 } }
  resolveName = () => { state.loadedTorrent.value = current; return resolved }
  await refreshIncoming()
  assert.equal(await readFile(source, 'utf8'), 'download')
  state.loadedTorrent.value = {}
  resolveName = () => resolved
  const [actual] = await Promise.all([ingestTorrentCompletion(done), refreshIncoming()])
  assert.equal(actual.length, 1)
  const match = await repo.findPreferredFile({ provider: 'tmdb', mediaId: 42 })
  assert.notEqual(match.file.absolutePath, film)
  assert.equal(await readFile(film, 'utf8'), 'longer film')
  assert.equal(await readFile(match.file.absolutePath, 'utf8'), 'download')
  assert.equal(calls.filter(key => key === 'library:move').length, 1)
})

test('offline season folders and similar episode names keep their own sidecars', async () => {
  resolveName = () => ({ failed: true })
  const folder = join(root, 'Shows', 'Stone', 'Season 03')
  await put(join(folder, '1.mkv'), 'one')
  await put(join(folder, '10.mkv'), 'ten')
  await put(join(folder, '10.en.srt'))
  await put(join(folder, 'Stone.3x11.mkv'), 'eleven')
  await rebuildLibrary()
  const [show] = repo.listShows({ query: 'Stone' })
  assert.deepEqual(show.libraryShow.seasons[3].availableEpisodes, [1, 10, 11])
  assert.deepEqual(show.libraryShow.episodes.map(item => item.subtitles.length), [0, 1, 0])
})

test('provider outages retry, stale unmatched downloads recover, and active downloads list under their media', async () => {
  const infoHash = 'cd'.repeat(20)
  const incomingPath = join(root, '.froyo', 'incoming', infoHash)
  const source = join(incomingPath, 'The Invite (2026)', 'The.Invite.2026.1080p.WEBRip.mkv')
  await put(source, 'invite')
  const done = { infoHash, incomingPath, persisted: true, progress: 1 }
  state.completedTorrents.value = [...state.completedTorrents.value, done]
  resolveName = () => ({ failed: true, retryable: true })
  await refreshIncoming()
  assert.equal(repo.getFileByPath(source), null)
  // An older build recorded outages as unmatched. An unchanged file must retry.
  resolveName = () => ({ failed: true })
  await refreshIncoming()
  assert.equal(repo.getFileByPath(source).status, 'unmatched')
  const media = { id: 'display:950028', tmdbId: 950028, title: { userPreferred: 'The Invite' }, year: 2026 }
  resolveName = () => ({ provider: 'tmdb', mediaType: 'movie', media })
  const streaming = { ...done, name: 'The Invite (2026) [1080p]', streaming: true, progress: 0.4 }
  state.loadedTorrent.value = streaming
  await refreshIncoming()
  assert.equal(repo.getFileByPath(source).status, 'unmatched')
  const [item] = incomingItems(streaming, [], [], { [infoHash]: { provider: 'tmdb', mediaType: 'movie', media } })
  assert.equal(item.mediaType, 'movie')
  assert.equal(item.canonicalTitle, 'The Invite')
  assert.equal(item.releaseName, 'The Invite (2026) [1080p]')
  assert.equal(downloadLabel(item), 'Streaming while downloading')
  assert.ok(activeInfoHashes(streaming, [], []).has(repo.getFileByPath(source).torrentInfoHash))
  state.loadedTorrent.value = {}
  await refreshIncoming()
  assert.equal(repo.getFileByPath(source), null)
  const match = await repo.findPreferredFile({ provider: 'tmdb', mediaId: 950028 })
  assert.equal(await readFile(match.file.absolutePath, 'utf8'), 'invite')
  assert.equal(repo.listItems({ section: 'unmatched', query: 'invite' }).length, 0)
})

test('orphaned downloads import only when every file is fully written and settled', async () => {
  const old = new Date(Date.now() - 60 * 60_000)
  const orphan = async (hash, name, body) => {
    const path = join(root, '.froyo', 'incoming', hash, name)
    await put(path, body)
    await utimes(path, old, old)
    return path
  }
  const body = Buffer.alloc(2 * 1024 * 1024)
  for (let index = 0; index < body.length; index++) body[index] = (index * 7919 + 13) % 251 + 1
  const complete = await orphan('ef'.repeat(20), 'Settled (2026)/Settled.2026.1080p.mkv', body)
  const partialBody = Buffer.from(body)
  partialBody.fill(0, 512 * 1024, 1024 * 1024)
  const partial = await orphan('12'.repeat(20), 'Partial.2026.1080p.mkv', partialBody)
  const owned = await orphan('34'.repeat(20), 'Owned.2026.1080p.mkv', body)
  await put(join(root, '.froyo', 'cache', '34'.repeat(20)), 'metadata')
  const fresh = join(root, '.froyo', 'incoming', '56'.repeat(20), 'Fresh.2026.1080p.mkv')
  await put(fresh, body)
  resolveName = name => ({ provider: 'tmdb', mediaType: 'movie', media: { id: 'display:' + name.length, tmdbId: 7000 + name.length, title: name.split('.')[0], year: 2026 } })
  await refreshIncoming()
  assert.equal(await stat(complete).catch(() => null), null)
  assert.equal(await readFile((await repo.findPreferredFile({ provider: 'tmdb', mediaId: 7000 + 'Settled.2026.1080p.mkv'.length })).file.absolutePath, 'utf8'), body.toString())
  for (const path of [partial, owned, fresh]) assert.ok(await stat(path))
  assert.equal(await verifyOrphanDownload({ rootPath: root, infoHash: '../incoming' }), false)
})

test('failed IndexedDB batches never publish partial changes', async () => {
  await assert.rejects(repo.commit([['file:pending', { fileId: 'pending' }], ['item:bad', { invalid: () => {} }]]))
  assert.equal(repo.getFile('pending'), null)
  assert.equal(await cache.read(caches.LIBRARY, 'file:pending'), null)
})

test('10,000 records use bounded store traversals, including after a watch update', async t => {
  const records = {}
  for (let n = 0; n < 10000; n++) {
    const itemId = String(n)
    const mediaType = n < 5000 ? 'movie' : 'tv'
    const mediaId = mediaType === 'movie' ? n : Math.floor(n / 20)
    records['item:' + n] = {
      itemId, provider: 'tmdb', mediaId, mediaType, canonicalTitle: 'Title ' + mediaId,
      statusSummary: 'imported', season: 1, episode: n % 20 + 1
    }
    records['file:' + n] = { itemId, fileId: itemId, absolutePath: '/media/' + n + '.mkv', status: 'imported', importedAt: n }
    records['subtitle:' + n] = { itemId, subtitleId: itemId, fileId: itemId }
  }
  let passes = 0
  const previous = cache.library
  t.after(() => { cache.library = previous })
  cache.library = {
    value: new Proxy(records, { ownKeys(target) { passes++; return Reflect.ownKeys(target) } }),
    update(fn) { fn(this.value) }
  }
  const start = performance.now()
  const home = repo.computeAllSections(20)
  const cold = performance.now() - start
  assert.equal(home.find(row => row.section === 'movies').items.length, 20)
  assert.equal(repo.listShows().length, 250)
  assert.equal(repo.listItems({ query: '9999.mkv' }).length, 1)
  const warm = performance.now()
  for (let i = 0; i < 1000; i++) {
    assert.equal(repo.computeAllSections(20), home)
    assert.equal(repo.choosePreferredFile(String(i)).fileId, String(i))
    assert.equal(repo.getSubtitlesForItem(String(i)).length, 1)
  }
  t.diagnostic(`Cold sections: ${cold.toFixed(1)} ms. 1,000 warm sections + file and subtitle lookups: ${(performance.now() - warm).toFixed(1)} ms`)
  assert.ok(passes <= 2)
  await repo.updateWatch({ itemId: '100', positionSec: 5, durationSec: 10 })
  assert.equal(repo.listItems({ section: 'continue' })[0].itemId, '100')
  assert.ok(passes <= 3)
})

test('Dump sorting retries old unmatched entries once and leaves ambiguous files and samples alone', async () => {
  const dump = join(root, 'Dump')
  const source = join(dump, 'Night', 'Night.2021.1080p.mkv')
  const sample = join(dump, 'Extra', 'Sample.mkv')
  const unknown = join(dump, 'Ambiguous.mkv')
  await put(source, 'feature')
  const { mtimeMs } = await stat(source)
  await repo.recordUnmatchedFile({ fileId: 'old', absolutePath: source, size: 7, mtime: mtimeMs })
  await put(join(dump, 'Night', 'Subs', 'English.srt'), 'dialog')
  await put(sample, 'sample')
  await put(unknown, 'hard to match')
  const requests = []
  state.provider = { search: async title => {
    requests.push(title)
    const movie = { id: 399, title: { userPreferred: title }, releaseDate: '2021-01-01' }
    return title === 'Night' ? [movie] : [movie, { ...movie, id: 401 }]
  } }
  await rebuildLibrary()
  assert.equal(await readFile(join(root, 'Movies', 'Night (2021)', 'Night (2021).mkv'), 'utf8'), 'feature')
  assert.equal(repo.getFile('old'), null)
  assert.deepEqual(await missingLibraryFiles([join(dump, 'Night'), dump, sample]), [join(dump, 'Night')])
  assert.equal(repo.getFileByPath(unknown).status, 'unmatched')
  const matched = repo.getFileByPath(join(root, 'Movies', 'Night (2021)', 'Night (2021).mkv'))
  const [track] = repo.getSubtitlesForItem(matched.itemId)
  assert.equal(await readFile(track.absolutePath, 'utf8'), 'dialog')
  await rebuildLibrary()
  await put(join(dump, 'Night', 'Night.2021.WEBRip.srt'), 'late')
  await rebuildLibrary()
  const tracks = repo.getSubtitlesForItem(matched.itemId)
  assert.equal(tracks.length, 2)
  assert.ok(tracks.every(track => track.absolutePath.startsWith(join(root, 'Movies'))))
  await rebuildLibrary()
  assert.equal(repo.getSubtitlesForItem(matched.itemId).length, 2)
  assert.deepEqual(requests.sort(), ['Ambiguous', 'Night'])
})

test('cleanup only trashes complete extras-only releases with explicit opt-in', async () => {
  const base = join(root, 'cleanup-test')
  const dump = join(base, 'Dump')
  const extra = join(dump, 'done')
  await mkdir(join(dump, 'empty', 'nested'), { recursive: true })
  for (const name of ['film.nfo', 'download.torrent', 'notes.txt', 'art/Cover.JPG', '.DS_Store']) await put(join(extra, name))
  const keep = ['clip.mkv', 'notes.pdf', 'track.srt', 'set.zip', 'unknown', 'link']
  for (const name of keep) {
    await put(join(dump, name, 'notes.txt'))
    if (name === 'link') await symlink(extra, join(dump, name, 'alias'))
    else await put(join(dump, name, name))
  }
  await put(join(dump, 'standalone.txt'))
  const trash = join(base, 'trash')
  assert.deepEqual(await cleanDump(base), { empty: 2, trashed: 0, kept: keep.length })
  assert.deepEqual(await cleanDump(base, path => rename(path, trash)), { empty: 0, trashed: 1, kept: keep.length })
  assert.equal(await readFile(join(trash, 'film.nfo'), 'utf8'), 'data')
  assert.deepEqual(await missingLibraryFiles([dump, join(dump, 'standalone.txt'), ...keep.map(name => join(dump, name))]), [])
})

test('nested cleanup keeps siblings and rechecks candidates if a file arrives during cleanup', async () => {
  const base = join(root, 'nested-test')
  const dump = join(base, 'Dump')
  const collection = join(dump, 'collection')
  await put(join(collection, 'episode.mkv'))
  const dirs = ['extras1', 'extras2'].map(name => join(collection, name))
  for (const dir of dirs) await put(join(dir, 'download.torrent'))
  let calls = 0
  await cleanDump(base, async path => {
    calls++
    assert.ok(dirs.includes(path))
    await rename(path, join(base, 'Trash'))
    await put(join(dirs.find(dir => dir !== path), 'episode.mkv'))
  })
  assert.equal(calls, 1)
  assert.equal(await readFile(join(collection, 'episode.mkv'), 'utf8'), 'data')
})

test('Dump provider matching requires unambiguous years for alternate names and keeps episode ranges', async () => {
  const resolve = (name, title) => resolveDumpVideo({ name, path: 'Dump/' + name }, {
    search: async () => [{ id: 27, title: { userPreferred: title }, releaseDate: '2022-03-15' }]
  })
  assert.equal(await resolve('Saga 2 - Beyond the Ocean (2021).mkv', 'Beyond the Ocean'), null)
  assert.equal(await resolve('Saga 2 - Beyond the Ocean.mkv', 'Beyond the Ocean'), null)
  assert.equal((await resolve('Saga 2 - Beyond the Ocean (2022).mkv', 'Beyond the Ocean')).media.year, 2022)
  const episode = await resolve('Saga.2022.S02E03-E04.720p.mkv', 'Saga')
  assert.equal(episode.mediaType, 'tv')
  assert.equal(episode.season, 2)
  assert.deepEqual(episode.parseObject.episodeRange, { first: 3, last: 4 })
})

test('completed downloads use the unique-title match for episodes before the generic resolver', async () => {
  const infoHash = '78'.repeat(20)
  const incomingPath = join(root, '.froyo', 'incoming', infoHash)
  await put(join(incomingPath, 'Harbor.S02E03.1080p.WEB.mkv'), 'harbor')
  state.completedTorrents.value = [...state.completedTorrents.value, { infoHash, incomingPath, persisted: true, progress: 1 }]
  state.provider = { search: async (title, { type }) => type === 'tv' ? [{ id: 88, title: { userPreferred: 'Harbor' }, releaseDate: '2020-05-01' }] : [] }
  resolveName = () => ({ failed: true })
  await refreshIncoming()
  const match = await repo.findPreferredFile({ provider: 'tmdb', mediaId: 88, season: 2, episode: 3 })
  assert.equal(await readFile(match.file.absolutePath, 'utf8'), 'harbor')
  assert.ok(match.file.absolutePath.startsWith(join(root, 'Shows')))
})
