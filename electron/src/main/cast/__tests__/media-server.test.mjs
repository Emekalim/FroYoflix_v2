import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { startCastMediaServer } from '../media-server.js'

const host = '127.0.0.1'

test('serves the selected file and subtitles until the Cast load ends', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'froyo-cast-test-'))
  const controller = new AbortController()
  try {
    const filePath = join(directory, 'video.mp4')
    const subtitlePath = join(directory, 'subs.vtt')
    await writeFile(filePath, 'video fixture')
    await writeFile(subtitlePath, 'WEBVTT\n')
    const { mediaUrl, subtitleUrl } = await startCastMediaServer({
      host, receiverAddress: host, media: { filePath }, subtitlePath, signal: controller.signal
    })

    const partial = await fetch(mediaUrl, { headers: { Range: 'bytes=0-4' } })
    assert.equal(partial.status, 206)
    assert.equal(partial.headers.get('content-range'), 'bytes 0-4/13')
    assert.equal(await partial.text(), 'video')
    const suffix = await fetch(mediaUrl, { headers: { Range: 'bytes=-7' } })
    assert.equal(await suffix.text(), 'fixture')
    const invalid = await fetch(mediaUrl, { headers: { Range: 'bytes=30-' } })
    assert.equal(invalid.status, 416)
    const head = await fetch(mediaUrl, { method: 'HEAD' })
    assert.equal(head.headers.get('content-length'), '13')
    assert.equal(await head.text(), '')
    const preflight = await fetch(mediaUrl, { method: 'OPTIONS' })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-headers'), 'Range')
    assert.equal(await (await fetch(subtitleUrl)).text(), 'WEBVTT\n')
    assert.equal((await fetch(new URL('/unknown/media.mp4', mediaUrl))).status, 404)
    assert.equal((await fetch(new URL('unregistered.mp4', mediaUrl))).status, 404)

    controller.abort()
    await assert.rejects(fetch(mediaUrl))
  } finally {
    controller.abort()
    await rm(directory, { recursive: true, force: true })
  }
})

test('serves the selected HLS variant and its segments to the connected receiver', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'froyo-cast-hls-test-'))
  const controller = new AbortController()
  const otherReceiver = new AbortController()
  try {
    await writeFile(join(directory, 'playlist.m3u8'), '#EXTM3U\nsegment_000.ts\n')
    await writeFile(join(directory, 'segment_000.ts'), 'test segment')
    const media = { hlsDirectory: directory }
    const { mediaUrl } = await startCastMediaServer({ host, receiverAddress: host, media, signal: controller.signal })
    const playlist = await fetch(mediaUrl)
    assert.equal(playlist.headers.get('content-type'), 'application/vnd.apple.mpegurl')
    assert.equal(await playlist.text(), '#EXTM3U\nsegment_000.ts\n')
    assert.equal(await (await fetch(new URL('segment_000.ts', mediaUrl))).text(), 'test segment')
    assert.equal((await fetch(new URL('master.m3u8', mediaUrl))).status, 404)

    const other = await startCastMediaServer({
      host, receiverAddress: '127.0.0.2', media, signal: otherReceiver.signal
    })
    assert.equal((await fetch(other.mediaUrl)).status, 404)
  } finally {
    controller.abort()
    otherReceiver.abort()
    await rm(directory, { recursive: true, force: true })
  }
})

test('serves segments remuxed with the selected audio track when a resolver is set', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'froyo-cast-audio-test-'))
  const controller = new AbortController()
  try {
    await writeFile(join(directory, 'playlist.m3u8'), '#EXTM3U\nsegment_000.ts\nsegment_001.ts\n')
    await writeFile(join(directory, 'segment_000.ts'), 'default audio')
    await writeFile(join(directory, 'remuxed_000.ts'), 'selected audio')
    const requested = []
    const media = {
      hlsDirectory: directory,
      resolveSegment: async (name) => {
        requested.push(name)
        return name === 'segment_000.ts' ? join(directory, 'remuxed_000.ts') : null
      }
    }
    const { mediaUrl } = await startCastMediaServer({ host, receiverAddress: host, media, signal: controller.signal })
    assert.equal(await (await fetch(mediaUrl)).text(), '#EXTM3U\nsegment_000.ts\nsegment_001.ts\n')
    assert.equal(await (await fetch(new URL('segment_000.ts', mediaUrl))).text(), 'selected audio')
    assert.equal((await fetch(new URL('segment_001.ts', mediaUrl))).status, 404)
    assert.equal((await fetch(new URL('remuxed_000.ts', mediaUrl))).status, 404)
    assert.deepEqual(requested, ['segment_000.ts', 'segment_001.ts'])
  } finally {
    controller.abort()
    await rm(directory, { recursive: true, force: true })
  }
})

test('reports each request, including why a request was rejected', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'froyo-cast-log-test-'))
  const served = new AbortController()
  const wrongReceiver = new AbortController()
  try {
    const filePath = join(directory, 'video.mp4')
    await writeFile(filePath, 'video fixture')
    const requests = []
    const onRequest = (request) => requests.push(request)
    const { mediaUrl } = await startCastMediaServer({
      host, receiverAddress: host, media: { filePath }, signal: served.signal, onRequest
    })
    await (await fetch(mediaUrl, { headers: { Range: 'bytes=0-4' } })).text()
    await (await fetch(new URL('/elsewhere', mediaUrl))).text()
    const other = await startCastMediaServer({
      host, receiverAddress: '127.0.0.2', media: { filePath }, signal: wrongReceiver.signal, onRequest
    })
    await (await fetch(other.mediaUrl)).text()
    await new Promise((resolve) => setTimeout(resolve, 50))

    assert.deepEqual(requests.map(({ path, status, range, reason }) => ({ path, status, range, reason })), [
      { path: 'media.mp4', status: 206, range: 'bytes=0-4', reason: null },
      { path: '(outside this load)', status: 404, range: null, reason: 'rejected: unknown path or method' },
      { path: 'media.mp4', status: 404, range: null, reason: 'rejected: expected requests from 127.0.0.2' }
    ])
    assert.ok(requests.every((request) => request.from === host))
  } finally {
    served.abort()
    wrongReceiver.abort()
    await rm(directory, { recursive: true, force: true })
  }
})

test('relays only the registered torrent URL and forwards byte ranges', async () => {
  const controller = new AbortController()
  const requests = []
  const upstream = createServer((req, res) => {
    requests.push({ url: req.url, range: req.headers.range })
    res.writeHead(206, { 'Content-Range': 'bytes 0-0/2', 'Content-Length': 1 }).end('a')
  })
  upstream.listen(0, host)
  await once(upstream, 'listening')
  try {
    let available = true
    const torrentUrl = `http://${host}:${upstream.address().port}/selected`
    const { mediaUrl } = await startCastMediaServer({
      host, receiverAddress: host, media: { torrentUrl, isAvailable: () => available }, signal: controller.signal
    })
    assert.equal((await fetch(new URL('other', mediaUrl))).status, 404)
    const response = await fetch(mediaUrl, { headers: { Range: 'bytes=0-0' } })
    assert.equal(response.status, 206)
    assert.equal(response.headers.get('content-range'), 'bytes 0-0/2')
    assert.equal(await response.text(), 'a')
    available = false
    assert.equal((await fetch(mediaUrl)).status, 404)
    assert.deepEqual(requests, [{ url: '/selected', range: 'bytes=0-0' }])
  } finally {
    controller.abort()
    upstream.close()
    upstream.closeAllConnections()
  }
})
