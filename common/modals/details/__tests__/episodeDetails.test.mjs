import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadEpisodeDetails } from '../episodeDetails.js'

const movie = {
  format: 'MOVIE', episodes: 1, status: 'FINISHED', duration: 46,
  title: { userPreferred: 'Kotonoha no Niwa' }, description: 'A <b>film</b>.<br>In the rain.',
  bannerImage: 'banner.jpg', startDate: { year: 2013, month: 5, day: 31 }
}

test('a movie row is available synchronously and persists through failed or stalled metadata', async () => {
  for (const fetchRows of [
    async () => { throw new TypeError('Failed to fetch') },
    async () => [],
    () => new Promise(() => {})
  ]) {
    let rows
    const cancel = loadEpisodeDetails({ media: movie, episodeCount: 1 }, fetchRows, result => { rows = result })
    assert.equal(rows[0].title, movie.title.userPreferred)
    assert.equal(rows[0].length, 46)
    assert.equal(rows[0].episode, 1)
    assert.equal(rows[0].image, 'banner.jpg')
    assert.equal(rows[0].summary, 'A film. In the rain.')
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(rows.length, 1)
    cancel()
  }
})

test('a stale load cannot overwrite a different season and a missing local episode stays unavailable', async () => {
  const media = { source: 'TMDB', format: 'TV', episodes: 80 }
  const localAvailability = { 2: { availableEpisodes: [1, 3] } }
  let rows
  const publish = result => { rows = result }
  const old = loadEpisodeDetails({ media, seasonFilter: 1 }, async () => [{ episode: 10 }], publish)
  old()
  const cancel = loadEpisodeDetails({ media, seasonFilter: 2, localAvailability }, async () => [], publish)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(rows.map(row => [row.seasonNumber, row.episode]), [[2, 1], [2, 2], [2, 3]])
  cancel()
})

test('multi-part movie metadata replaces the initial single card', async () => {
  let rows
  const parts = [{ episode: 1, title: 'Part one' }, { episode: 2, title: 'Part two' }]
  const cancel = loadEpisodeDetails({ media: movie }, async () => parts, result => { rows = result })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(rows, parts)
  cancel()
})

test('a stalled request with no known episodes reaches an empty state', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let rows
  const cancel = loadEpisodeDetails({ media: { format: 'TV' } }, () => new Promise(() => {}), result => { rows = result })
  assert.equal(rows, null)
  t.mock.timers.tick(10000)
  assert.deepEqual(rows, [])
  cancel()
})
