import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { isIPv4 } from 'node:net'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const CONTENT_TYPES = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.mov': 'video/quicktime',
  '.ogg': 'video/ogg',
  '.ogv': 'video/ogg',
  '.ts': 'video/MP2T',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.vtt': 'text/vtt'
}

function getByteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end ? { start, end } : null
}

async function serveFile(req, res, filePath) {
  const file = await stat(filePath).catch(() => null)
  if (!file?.isFile()) {
    res.writeHead(404).end()
    return
  }

  const range = req.headers.range ? getByteRange(req.headers.range, file.size) : null
  if (req.headers.range && !range) {
    res.writeHead(416, { 'Content-Range': `bytes */${file.size}` }).end()
    return
  }

  res.setHeader('Content-Type', CONTENT_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream')
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Content-Length', range ? range.end - range.start + 1 : file.size)
  if (range) res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${file.size}`)
  res.writeHead(range ? 206 : 200)
  if (req.method === 'HEAD') res.end()
  else await pipeline(createReadStream(filePath, range || {}), res)
}

async function serveTorrent(req, res, torrentUrl, signal) {
  const request = new AbortController()
  res.once('close', () => request.abort())
  const response = await fetch(torrentUrl, {
    method: req.method,
    headers: req.headers.range ? { Range: req.headers.range } : {},
    redirect: 'error',
    signal: AbortSignal.any([signal, request.signal])
  })
  for (const name of ['accept-ranges', 'content-length', 'content-range', 'content-type']) {
    const value = response.headers.get(name)
    if (value !== null) res.setHeader(name, value)
  }
  res.writeHead(response.status)
  if (response.body) await pipeline(Readable.fromWeb(response.body), res)
  else res.end()
}

export async function startCastMediaServer({ host, receiverAddress, media, subtitlePath, signal, onRequest }) {
  if (!media && !subtitlePath) return {}
  if (!isIPv4(host) || !isIPv4(receiverAddress)) throw new Error('Cast requires a reachable local IPv4 address')
  signal.throwIfAborted()

  // Every load gets its own URL namespace. Only paths registered by the sender are served.
  const prefix = `/${randomBytes(24).toString('hex')}/`
  const mediaName = media?.hlsDirectory ? 'playlist.m3u8' : `media${extname(media?.filePath || '').toLowerCase()}`
  const server = createServer(async (req, res) => {
    const name = req.url?.startsWith(prefix) ? req.url.slice(prefix.length) : null
    const report = (reason = null) => onRequest?.({
      from: req.socket.remoteAddress,
      method: req.method,
      path: name ?? '(outside this load)',
      range: req.headers.range || null,
      status: res.statusCode,
      reason
    })
    if (req.socket.remoteAddress !== receiverAddress) {
      res.writeHead(404).end()
      report(`rejected: expected requests from ${receiverAddress}`)
      return
    }
    if (!name || !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      res.writeHead(404).end()
      report('rejected: unknown path or method')
      return
    }
    res.once('close', () => report(res.writableFinished ? null : 'connection closed before the response finished'))

    const torrentUrl = name === mediaName ? media?.torrentUrl : null
    let filePath
    if (name === 'subtitles.vtt') filePath = subtitlePath
    else if (media?.hlsDirectory && /^segment_\d+\.ts$/.test(name) && media.resolveSegment) {
      filePath = await media.resolveSegment(name, signal).catch((error) => {
        console.warn('[Cast] Failed to prepare segment with the selected audio track:', error)
        return null
      })
    } else if (media?.hlsDirectory && (name === mediaName || /^segment_\d+\.ts$/.test(name))) {
      filePath = join(media.hlsDirectory, name)
    } else if (name === mediaName) filePath = media?.filePath

    if ((!filePath && !torrentUrl) || (torrentUrl && media.isAvailable?.() === false)) {
      res.writeHead(404).end()
      return
    }
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range')
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, HEAD',
        'Access-Control-Allow-Headers': 'Range',
        'Access-Control-Allow-Private-Network': 'true'
      }).end()
      return
    }
    try {
      if (torrentUrl) await serveTorrent(req, res, torrentUrl, signal)
      else await serveFile(req, res, filePath)
    } catch {
      if (res.headersSent) res.destroy()
      else res.writeHead(500).end()
    }
  })

  server.listen({ host, port: 0, signal })
  signal.addEventListener('abort', () => server.closeAllConnections(), { once: true })
  await once(server, 'listening', { signal })
  const base = `http://${host}:${server.address().port}${prefix}`
  return {
    mediaUrl: media ? base + mediaName : null,
    subtitleUrl: subtitlePath ? base + 'subtitles.vtt' : null
  }
}
