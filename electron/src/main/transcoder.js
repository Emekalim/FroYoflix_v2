import http from 'http'
import { createHash } from 'crypto'
import { statSync, existsSync, createReadStream, readFileSync, writeFileSync, copyFileSync } from 'fs'
import { readdir, mkdir, rename, rm, stat } from 'fs/promises'
import { join, basename, dirname, extname } from 'path'
import { setTimeout as delay } from 'node:timers/promises'
import { app } from 'electron'
import { spawn } from 'child_process'
import ffmpeg from 'fluent-ffmpeg'
import getPort from 'get-port'
import { buildHlsMasterPlaylist, getDefaultAudioTrack, parseAudioTrack } from './hls-master-playlist.js'
import {
    captureRepairSignals,
    consumeIntentionalStop,
    createRepairState,
    describeRepairSignals,
    noteForcedCorruptionKill,
    shouldAttemptRepair
} from './transcode-repair-policy.js'
import {
    parseHandBrakeProgress,
    serializeRepairState,
    shouldPreserveRepairDir
} from './repair-helpers.js'
import {
    buildSubtitleExtractionPlan
} from './subtitle-extraction.js'
import {
    SOFTWARE_ENCODER,
    getEncoderCandidates,
    getEncoderPixelFormat,
    getEncoderProbeArgs,
    getEncoderSpeedArgs
} from './encoder-options.js'
import {
    getCastAudioRemuxArgs,
    getCastAudioRendition,
    getCastAudioSegmentPaths,
    isCastBufferReady
} from './cast/hls-audio.js'

// Set FFmpeg binary path — only require ffmpeg-static in dev (it's not bundled in the packaged app)
const binaryExtension = process.platform === 'win32' ? '.exe' : ''
const ffmpegBinaryPath = app.isPackaged
    ? join(process.resourcesPath, 'bin', `ffmpeg${binaryExtension}`)
    : require('ffmpeg-static')
const ffprobeBinaryPath = app.isPackaged
    ? join(process.resourcesPath, 'bin', `ffprobe${binaryExtension}`)
    : require('ffprobe-static').path

if (app.isPackaged && !existsSync(ffprobeBinaryPath)) {
    throw new Error(`[Transcoder] Missing bundled FFprobe binary at: ${ffprobeBinaryPath}`)
}

// Cast fails only after the transcode adds no segment for this long.
const CAST_PREPARE_STALL_MS = 45000
const CAST_AUDIO_SEGMENT_WAIT_MS = 15000

console.log('[Transcoder] FFmpeg binary path:', ffmpegBinaryPath)
ffmpeg.setFfmpegPath(ffmpegBinaryPath)
console.log('[Transcoder] FFprobe binary path:', ffprobeBinaryPath)
ffmpeg.setFfprobePath(ffprobeBinaryPath)

/**
 * Transcoder Service
 * Manages HLS transcoding via local HTTP server
 */
export class Transcoder {
    constructor({ onRepairProgress = null } = {}) {
        this.server = null
        this.port = null
        this.onRepairProgress = onRepairProgress
        this.tempDir = join(app.getPath('temp'), 'froyo-transcode')
        this.repairDir = join(app.getPath('temp'), 'froyo-repair') // Persistent repair storage
        this.activeTranscodes = new Map() // hash -> Set<ffmpeg command>
        this.intentionalStops = new Set() // hash (true if stopped explicitly)
        this.activeRepairs = new Map() // hash -> repair state
        this.repairQueue = [] // { filePath, hash, resolve, reject }
        this.repairProcesses = new Map() // hash -> ChildProcess
        this.cancelledRepairs = new Set() // hash
        this.repairCleanupTimers = new Map() // hash -> Timeout
        this.isRepairing = false
        this.repairCacheTTL = 5000
        this.lastCacheSizeUpdate = 0
        this.cachedRepairSize = 0

        // Platform-specific encoder selection — verified async after init
        this.encoder = this.detectEncoder()
        this.encoderReady = this.detectWorkingEncoder().then(enc => { this.encoder = enc })

        // Ensure directories exist
        this.ensureTempDir()

        // Cleanup zombie processes from previous runs on startup
        this.safeCleanup()

        console.log('[Transcoder] Selected encoder:', this.encoder)
    }

    async safeCleanup() {
        console.log('[Transcoder] Running startup cleanup...')
        try {
            // Kill any ffmpeg processes that match our specific binary path pattern
            // This targets processes from this app (and legacy versions) without affecting system ffmpeg
            const { exec } = await import('child_process')
            const platform = process.platform

            if (platform === 'darwin' || platform === 'linux') {
                // Match ffmpeg-static binary in either hoisted (node_modules/ffmpeg-static)
                // or pnpm store (.pnpm/ffmpeg-static) locations
                exec('pkill -f "node_modules.*ffmpeg-static.*/ffmpeg"', (err) => {
                    if (!err) console.log('[Transcoder] Cleaned up zombie ffmpeg processes')
                })
            } else if (platform === 'win32') {
                exec('taskkill /F /IM ffmpeg.exe /FI "COMMANDLINE LIKE \'%ffmpeg-static%\'"', (err) => {
                    if (!err) console.log('[Transcoder] Cleaned up zombie ffmpeg processes')
                })
            }
        } catch (e) {
            console.error('[Transcoder] Cleanup failed:', e)
        }
    }

    async ensureTempDir() {
        await mkdir(this.tempDir, { recursive: true })
        await mkdir(this.repairDir, { recursive: true })
    }

    addActiveTranscode(hash, command) {
        if (!hash || !command) return
        let commands = this.activeTranscodes.get(hash)
        if (!commands) {
            commands = new Set()
            this.activeTranscodes.set(hash, commands)
        }
        commands.add(command)
    }

    removeActiveTranscode(hash, command) {
        const commands = this.activeTranscodes.get(hash)
        if (!commands) return false
        commands.delete(command)
        if (commands.size === 0) {
            this.activeTranscodes.delete(hash)
            return true
        }
        return false
    }

    async probe(filePath) {
        return new Promise((resolve, reject) => {
            ffmpeg.ffprobe(filePath, (error, metadata) => {
                if (error) reject(error)
                else resolve(metadata)
            })
        })
    }

    async runFFmpeg(args) {
        return new Promise((resolve, reject) => {
            const proc = spawn(ffmpegBinaryPath, args)
            let stderr = ''

            proc.stderr.on('data', (chunk) => {
                stderr += chunk.toString()
            })

            proc.on('error', reject)
            proc.on('close', (code) => {
                if (code === 0) resolve()
                else reject(new Error(stderr.trim() || `FFmpeg exited with code ${code}`))
            })
        })
    }

    async extractTextSubtitles(filePath) {
        if (!filePath || !existsSync(filePath)) {
            throw new Error('Subtitle extraction requires an existing file path')
        }

        const [metadata, sourceStats] = await Promise.all([
            this.probe(filePath),
            stat(filePath)
        ])
        const plan = buildSubtitleExtractionPlan({
            filePath,
            streams: metadata?.streams || []
        })

        if (!plan.length) return { subtitles: [], errors: [] }

        const subtitles = []
        const errors = []

        for (const entry of plan) {
            try {
                let destinationStats = null
                try {
                    destinationStats = await stat(entry.destinationPath)
                } catch {}

                if (!destinationStats || destinationStats.mtimeMs < sourceStats.mtimeMs) {
                    await mkdir(dirname(entry.destinationPath), { recursive: true })
                    await this.runFFmpeg([
                        '-y',
                        '-i', filePath,
                        '-map', `0:${entry.index}`,
                        '-vn',
                        '-an',
                        '-dn',
                        '-c:s', entry.encoder,
                        entry.destinationPath
                    ])
                    destinationStats = await stat(entry.destinationPath)
                }

                subtitles.push({
                    absolutePath: entry.destinationPath,
                    language: entry.language,
                    format: entry.format,
                    size: destinationStats.size,
                    mtime: destinationStats.mtimeMs
                })
            } catch (error) {
                errors.push({
                    streamIndex: entry.index,
                    message: error.message
                })
            }
        }

        return { subtitles, errors }
    }

    /**
     * Detect best hardware encoder for platform
     */
    detectEncoder() {
        return getEncoderCandidates()[0] || SOFTWARE_ENCODER
    }

    // Try each hardware encoder for this platform (Windows: NVIDIA, Intel Quick
    // Sync, then AMD) and use the first one that can actually encode.
    async detectWorkingEncoder() {
        const { execFile } = require('child_process')
        for (const encoder of getEncoderCandidates()) {
            const works = await new Promise(resolve => {
                execFile(ffmpegBinaryPath, getEncoderProbeArgs(encoder), { timeout: 10000 }, (err) => resolve(!err))
            })
            if (works) return encoder
            console.warn(`[Transcoder] ${encoder} unavailable`)
        }
        console.warn(`[Transcoder] No hardware encoder available, using ${SOFTWARE_ENCODER}`)
        return SOFTWARE_ENCODER
    }

    /**
     * Clear all cached segments
     */
    async clearCache() {
        try {
            if (existsSync(this.tempDir)) {
                await rm(this.tempDir, { recursive: true, force: true })
                console.log('[Transcoder] Cache cleared')
            }
        } catch (e) {
            console.error('[Transcoder] Failed to clear cache:', e)
        }
    }

    /**
     * Generate stable cache key from file metadata
     */
    getCacheKey(filePath, options = {}) {
        try {
            const stats = statSync(filePath)
            const selectedAudioTrack = Number.isFinite(options?.selectedAudioTrack)
                ? `-audio:${options.selectedAudioTrack}`
                : ''
            const input = `${filePath}-${stats.mtimeMs}-${stats.size}${selectedAudioTrack}`
            return createHash('sha256').update(input).digest('hex')
        } catch (e) {
            // Fallback if file not found
            const selectedAudioTrack = Number.isFinite(options?.selectedAudioTrack)
                ? `-audio:${options.selectedAudioTrack}`
                : ''
            return createHash('sha256').update(`${filePath}${selectedAudioTrack}`).digest('hex')
        }
    }

    getPlaylistStatus(hash) {
        const playlistPath = join(this.tempDir, hash, 'playlist.m3u8')
        if (!existsSync(playlistPath)) {
            return {
                exists: false,
                hash,
                segmentCount: 0,
                playlistDurationSec: 0,
                completed: false
            }
        }

        const { readFileSync } = require('fs')
        const content = readFileSync(playlistPath, 'utf8')
        const lines = content.split(/\r?\n/)
        let playlistDurationSec = 0
        let segmentCount = 0

        for (const line of lines) {
            if (line.startsWith('#EXTINF:')) {
                const duration = Number(line.replace('#EXTINF:', '').split(',')[0])
                if (Number.isFinite(duration)) {
                    playlistDurationSec += duration
                    segmentCount += 1
                }
            }
        }

        return {
            exists: true,
            hash,
            segmentCount,
            playlistDurationSec: Math.max(0, Math.floor(playlistDurationSec)),
            completed: content.includes('#EXT-X-ENDLIST')
        }
    }

    getCastSubtitleCacheKey(filePath) {
        return this.getCacheKey(filePath)
    }

    async ensureCastSubtitleVtt(sourcePath) {
        if (!sourcePath || !existsSync(sourcePath)) {
            throw new Error('Cast subtitle source is missing')
        }

        const sourceStats = await stat(sourcePath)
        const ext = extname(sourcePath).toLowerCase()
        if (ext === '.vtt') return sourcePath

        const hash = this.getCastSubtitleCacheKey(sourcePath)
        const cacheDir = join(this.tempDir, hash, 'cast-subtitles')
        const outputPath = join(cacheDir, `${basename(sourcePath, extname(sourcePath))}.vtt`)

        let outputStats = null
        try {
            outputStats = await stat(outputPath)
        } catch {}

        if (!outputStats || outputStats.mtimeMs < sourceStats.mtimeMs) {
            await mkdir(cacheDir, { recursive: true })
            if (ext === '.webvtt') {
                copyFileSync(sourcePath, outputPath)
            } else {
                await this.runFFmpeg([
                    '-y',
                    '-i', sourcePath,
                    '-map', '0:0',
                    '-vn',
                    '-an',
                    '-dn',
                    '-c:s', 'webvtt',
                    outputPath
                ])
            }
        }

        return outputPath
    }

    getTranscodeStatus(hash) {
        const playlistStatus = this.getPlaylistStatus(hash)
        const active = this.activeTranscodes.has(hash)
        const firstSegmentExists = playlistStatus.segmentCount > 0

        let phase = 'idle'
        if (playlistStatus.completed) phase = 'completed'
        else if (active && !playlistStatus.exists) phase = 'starting'
        else if (active && !firstSegmentExists) phase = 'starting'
        else if (active && firstSegmentExists) phase = 'preparing'
        else if (playlistStatus.exists && firstSegmentExists) phase = 'prepared'
        else if (playlistStatus.exists) phase = 'stalled'

        return {
            ...playlistStatus,
            active,
            firstSegmentExists,
            phase
        }
    }

    async ensureTranscoding(filePath, hash, options = {}) {
        const status = this.getTranscodeStatus(hash)
        if (status.completed || status.active) return this.getTranscodeStatus(hash)

        if (!status.exists || status.phase === 'stalled') {
            await this.startTranscoding(filePath, hash, false, options)
        }

        return this.getTranscodeStatus(hash)
    }

    /**
     * Start HTTP server for HLS streaming
     */
    async start() {
        console.log('[Transcoder] Starting server...')

        // Clear previous session cache to avoid collisions
        await this.clearCache()

        this.port = await getPort()
        this.server = http.createServer(async (req, res) => {
            // Enable CORS
            res.setHeader('Access-Control-Allow-Origin', '*')

            const url = new URL(req.url, `http://localhost:${this.port}`)

            // Route: /init?file=<path>
            // Returns HLS playlist URL with file parameter embedded
            if (url.pathname === '/init') {
                const filePath = url.searchParams.get('file')
                const selectedAudioTrack = parseAudioTrack(url.searchParams.get('audioTrack'))

                // Reject invalid or hidden files
                if (!filePath || !existsSync(filePath) || basename(filePath).startsWith('._')) {
                    console.log('[Transcoder] Rejected invalid file:', filePath)
                    res.writeHead(400)
                    res.end('Invalid file')
                    return
                }

                const hash = this.getCacheKey(filePath, { selectedAudioTrack })
                console.log('[Transcoder] Init for:', filePath, 'Hash:', hash)
                const status = await this.ensureTranscoding(filePath, hash, { selectedAudioTrack })
                const audioTrackQuery = selectedAudioTrack != null ? `&audioTrack=${selectedAudioTrack}` : ''

                res.writeHead(200, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify({
                    // CRITICAL: Include file path in playlist URL for stateless design
                    url: `http://localhost:${this.port}/hls/${hash}/master.m3u8?file=${encodeURIComponent(filePath)}${audioTrackQuery}`,
                    hash,
                    status
                }))
                return
            }

            // Route: DELETE /stop?hash=<hash>
            // Explicitly stops transcoding for a specific file hash
            if (url.pathname === '/stop' && req.method === 'DELETE') {
                const hash = url.searchParams.get('hash')
                if (hash && this.activeTranscodes.has(hash)) {
                    console.log(`[Transcoder] Stopping transcoding for hash: ${hash}`)
                    const commands = this.activeTranscodes.get(hash)
                    try {
                        this.intentionalStops.add(hash) // Mark as intentional stop
                        for (const command of commands) {
                            command.kill('SIGKILL') // Force kill for immediate stop
                        }
                    } catch (e) {
                        console.error(`[Transcoder] Failed to kill process ${hash}:`, e)
                    }
                    res.writeHead(200)
                    res.end('Stopped')
                } else {
                    res.writeHead(404)
                    res.end('Not found or not running')
                }
                return
            }

            // Route: /status?hash=<hash>
            if (url.pathname === '/status') {
                const hash = url.searchParams.get('hash')
                if (!hash) {
                    res.writeHead(400)
                    res.end('Missing hash')
                    return
                }

                res.writeHead(200, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify(this.getTranscodeStatus(hash)))
                return
            }

            // Route: /hls/<hash>/<filename>
            const match = url.pathname.match(/^\/hls\/([a-f0-9]+)\/(.+)$/)
            if (match) {
                const [, hash, filename] = match
                const cacheDir = join(this.tempDir, hash)
                const filePath = join(cacheDir, filename)

                const isPlaylistRequest = filename.endsWith('.m3u8')
                if (isPlaylistRequest) {
                    const selectedAudioTrack = parseAudioTrack(url.searchParams.get('audioTrack'))
                    if (this.activeRepairs.has(hash) && this.activeRepairs.get(hash)?.status !== 'complete') {
                        res.writeHead(409, { 'X-FroYo-Repairing': '1', 'Retry-After': '5' })
                        res.end('Repairing')
                        return
                    }
                    if (!existsSync(filePath)) {
                        const originalFile = url.searchParams.get('file')
                        if (!originalFile) {
                            res.writeHead(400)
                            res.end('Missing file source')
                            return
                        }
                        await this.startTranscoding(originalFile, hash, false, { selectedAudioTrack })
                    } else if (existsSync(filePath) && !this.activeTranscodes.has(hash)) {
                        const statusPlaylistPath = join(cacheDir, 'playlist.m3u8')
                        const { readFileSync } = await import('fs')
                        try {
                            const probePath = existsSync(statusPlaylistPath) ? statusPlaylistPath : filePath
                            const content = readFileSync(probePath, 'utf8')
                            if (!content.includes('#EXT-X-ENDLIST')) {
                                console.log('[Transcoder] Found incomplete playlist with no active process. Restarting:', hash)
                                const originalFile = url.searchParams.get('file')
                                if (originalFile && !this.activeRepairs.has(hash)) {
                                    await this.startTranscoding(originalFile, hash, false, { selectedAudioTrack })
                                }
                            }
                        } catch (e) {
                            console.error('[Transcoder] Failed to check playlist status:', e)
                        }
                    }

                    // Wait for playlist/master to be created (max 60s for 4K files)
                    let attempts = 0
                    while (!existsSync(filePath) && attempts < 120) {
                        if (this.activeRepairs.has(hash) && this.activeRepairs.get(hash)?.status !== 'complete') {
                            res.writeHead(409, { 'X-FroYo-Repairing': '1', 'Retry-After': '5' })
                            res.end('Repairing')
                            return
                        }
                        await new Promise(r => setTimeout(r, 500))
                        attempts++
                    }

                    if (!existsSync(filePath)) {
                        res.writeHead(503)
                        res.end('Transcoding timeout')
                        return
                    }
                }

                // Serve the file
                if (existsSync(filePath)) {
                    let contentType = 'application/octet-stream'
                    if (filename.endsWith('.m3u8')) contentType = 'application/vnd.apple.mpegurl'
                    else if (filename.endsWith('.ts')) contentType = 'video/MP2T'
                    else if (filename.endsWith('.m4s')) contentType = 'video/iso.segment'
                    else if (filename.endsWith('.mp4')) contentType = 'video/mp4'

                    const stats = statSync(filePath)
                    console.log(`[Transcoder] Serving: ${filename} (${stats.size} bytes)`)

                    res.writeHead(200, {
                        'Content-Type': contentType,
                        'Connection': 'keep-alive',
                        'Cache-Control': 'no-cache, no-store, must-revalidate',
                        'Pragma': 'no-cache',
                        'Expires': '0',
                        'Content-Length': stats.size
                    })

                    const stream = createReadStream(filePath)
                    stream.pipe(res)

                    stream.on('error', (err) => {
                        console.error(`[Transcoder] Stream error serving ${filename}:`, err)
                        if (!res.headersSent) {
                            res.writeHead(500)
                            res.end('Stream error')
                        }
                    })

                    res.on('close', () => {
                        stream.destroy()
                    })
                } else {
                    console.log(`[Transcoder] 404 Not Found: ${filename}`)
                    res.writeHead(404)
                    res.end('Not found')
                }
                return
            }

            res.writeHead(404)
            res.end()
        })

        return new Promise((resolve) => {
            this.server.listen(this.port, 'localhost', () => {
                console.log(`[Transcoder] HLS Server listening on port ${this.port}`)
                resolve(this.port)
            })
        })
    }

    /**
     * Prepare HLS output for Cast by reusing the transcode local playback uses
     * (same cache key), so casting never starts a second encode of the file.
     *
     * Resolves once the playlist covers `startTime` plus a few segments.
     * `audioRendition` is set when the chosen audio track is not the one muxed
     * into the video segments; segments are then remuxed with that track's
     * rendition on request (see getCastAudioSegment).
     *
     * @returns {Promise<{ hlsDirectory: string, audioRendition: number | null }>}
     */
    async prepareCastHls(filePath, selectedAudioTrack, { startTime = 0, signal } = {}) {
        const hash = this.getCacheKey(filePath)
        const audioRendition = await this.getCastAudioRenditionFor(filePath, hash, selectedAudioTrack)
        await this.ensureTranscoding(filePath, hash)

        // Fail only when the transcode stops making progress, not after a fixed
        // time: slower machines can still cast once enough video exists.
        let lastSegmentCount = -1
        let lastProgressAt = Date.now()
        for (;;) {
            signal?.throwIfAborted()
            const status = this.getTranscodeStatus(hash)
            if (isCastBufferReady(status, startTime)) {
                return { hlsDirectory: join(this.tempDir, hash), audioRendition }
            }
            if (status.segmentCount !== lastSegmentCount) {
                lastSegmentCount = status.segmentCount
                lastProgressAt = Date.now()
            } else if (Date.now() - lastProgressAt > CAST_PREPARE_STALL_MS) {
                throw new Error(status.active ? 'Timed out preparing Cast video' : 'Cast video preparation stopped')
            }
            await delay(500, undefined, { signal })
        }
    }

    async getCastAudioRenditionFor(filePath, hash, selectedAudioTrack) {
        if (parseAudioTrack(selectedAudioTrack) == null) return null
        // Probe the same input the transcode uses (a repaired copy if one exists).
        const repairedPath = join(this.repairDir, hash, 'repaired.mp4')
        const inputPath = existsSync(repairedPath) ? repairedPath : filePath
        try {
            const metadata = await this.probe(inputPath)
            const audioStreams = (metadata?.streams || []).filter((s) => s?.codec_type === 'audio')
            return getCastAudioRendition(audioStreams, selectedAudioTrack)
        } catch (error) {
            console.warn('[Transcoder] Could not probe audio tracks for Cast:', error)
            return null
        }
    }

    /**
     * Path to `segmentName` remuxed with audio rendition `audioIndex`
     * (stream copy only, no re-encode). Results are cached next to the transcode.
     */
    async getCastAudioSegment(hlsDirectory, audioIndex, segmentName, signal) {
        const paths = getCastAudioSegmentPaths(hlsDirectory, audioIndex, segmentName, join)
        if (!paths || !existsSync(paths.videoPath)) return null
        if (existsSync(paths.outputPath)) return paths.outputPath

        this.castAudioRemuxes ||= new Map()
        let pending = this.castAudioRemuxes.get(paths.outputPath)
        if (!pending) {
            pending = this.remuxCastAudioSegment(paths, signal)
                .finally(() => this.castAudioRemuxes.delete(paths.outputPath))
            this.castAudioRemuxes.set(paths.outputPath, pending)
        }
        return pending
    }

    async remuxCastAudioSegment(paths, signal) {
        // The audio rendition can list segment k slightly after the video playlist does.
        const deadline = Date.now() + CAST_AUDIO_SEGMENT_WAIT_MS
        for (;;) {
            signal?.throwIfAborted()
            const playlist = existsSync(paths.audioPlaylistPath) ? readFileSync(paths.audioPlaylistPath, 'utf8') : ''
            if (playlist.split(/\r?\n/).includes(paths.audioName)) break
            if (playlist.includes('#EXT-X-ENDLIST') || Date.now() > deadline) return null
            await delay(250, undefined, { signal })
        }

        await mkdir(paths.outputDirectory, { recursive: true })
        const tempPath = `${paths.outputPath}.${process.pid}.${Date.now()}.tmp`
        const { execFile } = require('child_process')
        try {
            await new Promise((resolve, reject) => {
                execFile(ffmpegBinaryPath, getCastAudioRemuxArgs(paths.videoPath, paths.audioPath, tempPath), { timeout: 30000 }, (error) => {
                    if (error) reject(error)
                    else resolve()
                })
            })
            await rename(tempPath, paths.outputPath)
            return paths.outputPath
        } catch (error) {
            await rm(tempPath, { force: true }).catch(() => {})
            throw error
        }
    }

    /**
     * Get path to bundled HandBrakeCLI binary
     */
    getHandBrakePath() {
        const isWin = process.platform === 'win32'
        const binaryName = isWin ? 'HandBrakeCLI.exe' : 'HandBrakeCLI'
        const osFolderName = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux'

        if (app.isPackaged) {
            return join(process.resourcesPath, 'bin', binaryName)
        }

        // In development, app.getAppPath() might point to 'electron/build'
        const appPath = app.getAppPath()
        const possiblePaths = [
            join(appPath, 'resources', osFolderName, binaryName),
            join(appPath, '..', 'resources', osFolderName, binaryName)
        ]

        for (const p of possiblePaths) {
            if (existsSync(p)) return p
        }

        console.error('[Transcoder] HandBrakeCLI binary not found in dev paths:', possiblePaths)
        return possiblePaths[0] // Return default to allow error to bubble up normally
    }

    getActiveRepairs() {
        return Array.from(this.activeRepairs.values()).map(serializeRepairState)
    }

    emitRepairProgress() {
        this.onRepairProgress?.(this.getActiveRepairs())
    }

    async getRepairCacheSize() {
        const now = Date.now()
        if (now - this.lastCacheSizeUpdate < this.repairCacheTTL) {
            return this.cachedRepairSize
        }
        let totalSize = 0
        try {
            const entries = await readdir(this.repairDir, { withFileTypes: true })
            for (const entry of entries) {
                const entryPath = join(this.repairDir, entry.name)
                if (entry.isDirectory()) {
                    const files = await readdir(entryPath, { withFileTypes: true })
                    for (const file of files) {
                        if (file.isFile()) {
                            totalSize += (await stat(join(entryPath, file.name))).size
                        }
                    }
                } else if (entry.isFile()) {
                    totalSize += (await stat(entryPath)).size
                }
            }
        } catch (error) {
            if (error?.code !== 'ENOENT') {
                console.error('[Transcoder] Error calculating repair cache size:', error)
            }
            return 0
        }
        this.cachedRepairSize = totalSize
        this.lastCacheSizeUpdate = now
        return totalSize
    }

    async clearRepairCache() {
        let clearedCount = 0
        try {
            const entries = await readdir(this.repairDir, { withFileTypes: true })
            const activeRepairHashes = new Set(this.activeRepairs.keys())
            const activeTranscodeHashes = new Set(this.activeTranscodes.keys())
            for (const entry of entries) {
                if (!entry.isDirectory()) continue
                if (shouldPreserveRepairDir(entry.name, activeRepairHashes, activeTranscodeHashes)) continue
                await rm(join(this.repairDir, entry.name), { recursive: true, force: true })
                clearedCount++
            }
        } catch (error) {
            if (error?.code !== 'ENOENT') throw error
        }
        this.lastCacheSizeUpdate = 0
        this.cachedRepairSize = 0
        return { success: true, clearedCount }
    }

    /**
     * Repair file using HandBrakeCLI (single-job queue with progress tracking)
     */
    async repairFile(filePath, hash) {
        if (this.activeRepairs.has(hash)) {
            const existing = this.activeRepairs.get(hash)
            if (existing?.status === 'queued' || existing?.status === 'starting' || existing?.status === 'repairing') {
                return new Promise((resolve, reject) => {
                    const queued = this.repairQueue.find(job => job.hash === hash)
                    if (queued) {
                        const prevResolve = queued.resolve
                        const prevReject = queued.reject
                        queued.resolve = (val) => { prevResolve(val); resolve(val) }
                        queued.reject = (err) => { prevReject(err); reject(err) }
                    } else {
                        reject(new Error('Repair already in progress'))
                    }
                })
            }
        }
        const pendingTimer = this.repairCleanupTimers.get(hash)
        if (pendingTimer) {
            clearTimeout(pendingTimer)
            this.repairCleanupTimers.delete(hash)
        }
        this.cancelledRepairs.delete(hash)

        return new Promise((resolve, reject) => {
            this.repairQueue.push({ filePath, hash, resolve, reject })
            this.activeRepairs.set(hash, {
                id: hash,
                name: basename(filePath),
                progress: 0,
                eta: 'Pending...',
                speed: '0 fps',
                status: 'queued',
                error: null
            })
            this.emitRepairProgress()
            this.processRepairQueue()
        })
    }

    async processRepairQueue() {
        if (this.isRepairing || this.repairQueue.length === 0) return
        this.isRepairing = true

        const { filePath, hash, resolve, reject } = this.repairQueue.shift()
        if (this.cancelledRepairs.has(hash)) {
            this.cancelledRepairs.delete(hash)
            this.isRepairing = false
            this.emitRepairProgress()
            reject(new Error('Repair cancelled by user'))
            this.processRepairQueue()
            return
        }

        const handbrakePath = this.getHandBrakePath()
        // Save to persistent repair directory, NOT the volatile cache dir
        const outputDir = join(this.repairDir, hash)
        const outputPath = join(outputDir, 'repaired.mp4')
        const fileName = basename(filePath)

        console.log(`[Transcoder] Attempting repair with HandBrake: ${filePath} -> ${outputPath}`)

        try {
            await mkdir(outputDir, { recursive: true })
        } catch (error) {
            this.activeRepairs.delete(hash)
            this.isRepairing = false
            this.emitRepairProgress()
            reject(error)
            this.processRepairQueue()
            return
        }

        const repairState = this.activeRepairs.get(hash) || { id: hash, name: fileName, progress: 0, speed: '0 fps', error: null }
        repairState.status = 'starting'
        repairState.eta = 'Calculating...'
        this.activeRepairs.set(hash, repairState)
        this.emitRepairProgress()

        const hb = spawn(handbrakePath, [
            '-i', filePath,
            '-o', outputPath,
            '--preset', 'Fast 1080p30',
            '--format', 'av_mp4'
        ])
        this.repairProcesses.set(hash, hb)

        let lastEmit = Date.now()
        let outputBuffer = ''

        const processOutput = (data) => {
            if (this.cancelledRepairs.has(hash)) return
            outputBuffer += data.toString()
            const lines = outputBuffer.split(/[\r\n]+/)
            outputBuffer = lines.pop() || ''

            for (const line of lines) {
                const parsed = parseHandBrakeProgress(line)
                if (parsed) {
                    repairState.progress = parsed.progress
                    repairState.speed = parsed.speed
                    repairState.eta = parsed.eta
                    repairState.status = 'repairing'
                    if (Date.now() - lastEmit > 1000) {
                        this.emitRepairProgress()
                        lastEmit = Date.now()
                    }
                }
            }
        }

        hb.stdout.on('data', processOutput)
        hb.stderr.on('data', processOutput)

        hb.on('error', (error) => {
            console.error('[Transcoder] HandBrake spawn error:', error)
        })

        hb.on('close', async (code) => {
            this.repairProcesses.delete(hash)
            this.isRepairing = false
            this.lastCacheSizeUpdate = 0

            if (this.cancelledRepairs.has(hash)) {
                this.cancelledRepairs.delete(hash)
                this.activeRepairs.delete(hash)
                await rm(outputDir, { recursive: true, force: true }).catch(() => {})
                this.emitRepairProgress()
                reject(new Error('Repair cancelled by user'))
                this.processRepairQueue()
                return
            }

            if (code === 0) {
                console.log('[Transcoder] Repair successful')
                repairState.status = 'complete'
                repairState.progress = 100
                repairState.eta = 'Done'
                this.emitRepairProgress()
                const timer = setTimeout(() => {
                    this.repairCleanupTimers.delete(hash)
                    this.activeRepairs.delete(hash)
                    this.emitRepairProgress()
                }, 2000)
                timer.unref?.()
                this.repairCleanupTimers.set(hash, timer)
                resolve(outputPath)
            } else {
                console.error(`[Transcoder] HandBrake failed with code ${code}`)
                repairState.status = 'error'
                repairState.error = `HandBrake exited with code ${code}`
                this.emitRepairProgress()
                reject(new Error(repairState.error))
            }

            this.processRepairQueue()
        })
    }

    async cancelRepair(hash) {
        if (!hash) return
        const pendingTimer = this.repairCleanupTimers.get(hash)
        if (pendingTimer) {
            clearTimeout(pendingTimer)
            this.repairCleanupTimers.delete(hash)
        }

        const queueIndex = this.repairQueue.findIndex(job => job.hash === hash)
        if (queueIndex > -1) {
            const [job] = this.repairQueue.splice(queueIndex, 1)
            this.activeRepairs.delete(hash)
            this.emitRepairProgress()
            job.reject(new Error('Repair cancelled by user'))
            return
        }

        const running = this.repairProcesses.get(hash)
        if (running) {
            this.cancelledRepairs.add(hash)
            try {
                running.kill('SIGTERM')
                const killTimer = setTimeout(() => {
                    if (this.repairProcesses.get(hash) === running) {
                        try { running.kill('SIGKILL') } catch {}
                    }
                }, 3000)
                killTimer.unref?.()
            } catch {}
            return
        }

        this.activeRepairs.delete(hash)
        if (!this.activeTranscodes.has(hash)) {
            await rm(join(this.repairDir, hash), { recursive: true, force: true }).catch(() => {})
            this.lastCacheSizeUpdate = 0
        }
        this.emitRepairProgress()
    }

    /**
     * Start FFmpeg transcoding process
     */
    async startTranscoding(filePath, hash, isRetry = false, options = {}) {
        if (this.activeTranscodes.has(hash) || (this.activeRepairs.has(hash) && this.activeRepairs.get(hash)?.status !== 'complete')) return // Already running or repairing
        await this.encoderReady // Ensure encoder detection has completed

        const cacheDir = join(this.tempDir, hash)

        // Check for existing repaired file (persistent storage)
        const repairedPath = join(this.repairDir, hash, 'repaired.mp4')
        const useRepaired = existsSync(repairedPath)
        const inputPath = useRepaired ? repairedPath : filePath

        // Ensure clean slate for new transcode (only clears HLS cache, not repair)
        await rm(cacheDir, { recursive: true, force: true })
        await mkdir(cacheDir, { recursive: true })

        console.log(`[Transcoder] Starting HLS for ${inputPath} -> ${cacheDir} ${useRepaired ? '(Using Repaired Source)' : ''}`)

        let metadata = null
        try {
            metadata = await this.probe(inputPath)
        } catch (e) {
            console.error('[Transcoder] ffprobe failed:', e)
        }

        const audioStreams = (metadata?.streams || []).filter((s) => s?.codec_type === 'audio')
        const hasMultiAudio = audioStreams.length > 1
        const selectedAudioTrack = parseAudioTrack(options?.selectedAudioTrack)
        const defaultAudioIndex = getDefaultAudioTrack(audioStreams, selectedAudioTrack)

        const encodedSource = encodeURIComponent(filePath)
        const audioTrackQuery = selectedAudioTrack != null ? `&audioTrack=${selectedAudioTrack}` : ''
        const videoUri = `playlist.m3u8?file=${encodedSource}${audioTrackQuery}`
        const audioRenditions = hasMultiAudio
            ? audioStreams.map((stream, idx) => {
                const language = stream?.tags?.language || null
                const nameParts = []
                if (language) nameParts.push(language)
                const title = stream?.tags?.title || stream?.tags?.handler_name
                if (title) nameParts.push(title)
                const name = nameParts.join(' - ') || `Track ${idx + 1}`
                return {
                    uri: `audio_${idx}.m3u8?file=${encodedSource}${audioTrackQuery}`,
                    name,
                    language,
                    isDefault: idx === defaultAudioIndex
                }
            })
            : []

        try {
            writeFileSync(
                join(cacheDir, 'master.m3u8'),
                buildHlsMasterPlaylist({ videoUri, audioRenditions }),
                'utf8'
            )
        } catch (e) {
            console.error('[Transcoder] Failed to write master.m3u8:', e)
        }

        if (hasMultiAudio) {
            return this.startMultiAudioTranscoding({
                filePath,
                hash,
                cacheDir,
                inputPath,
                audioStreams,
                selectedAudioTrack,
                defaultAudioIndex,
                isRetry,
                useRepaired
            })
        }

        return new Promise((resolve, reject) => {
            const repairState = createRepairState()
            // Explicit stream mapping excludes subtitle/attachment streams entirely —
            // relying on -sn is not sufficient for MKVs with bitmap subs (PGS/VOBSUB)
            // or embedded font attachments, which can cause FFmpeg to error before
            // writing any segments even though they wouldn't appear in the output.
            const audioMap = audioStreams.length > 0 ? ['-map', '0:a:0'] : []
            const outputOptions = ['-map', '0:v:0', ...audioMap]

            if (useRepaired) {
                // Repaired file (HandBrake MP4): stream-copy since codecs are already
                // Chromecast-compatible. Explicit maps above exclude any stray streams.
                outputOptions.push('-c', 'copy')
            } else {
                outputOptions.push(
                    `-c:v`, this.encoder,
                    ...getEncoderSpeedArgs(this.encoder)
                )
                outputOptions.push(
                    // Chromecast rejects 10-bit H.264 output from 10-bit sources.
                    '-pix_fmt', getEncoderPixelFormat(this.encoder),
                    '-b:v', '10M',
                    '-maxrate', '12M',
                    '-bufsize', '24M',
                    '-force_key_frames', 'expr:gte(t,n_forced*6)',
                    '-sc_threshold', '0',
                    // CFR output + async audio resampling keep A/V in sync on
                    // VFR/jittery-PTS sources — passthrough timestamps drift on Cast.
                    '-vsync', 'cfr',
                    '-c:a', 'aac',
                    '-b:a', '128k',
                    '-ac', '2',
                    '-ar', '48000',
                    '-af', 'aresample=async=1'
                )
            }

            outputOptions.push(
                '-hls_time', '6',
                '-hls_list_size', '0',
                '-hls_segment_filename', join(cacheDir, 'segment_%03d.ts'),
                '-start_number', '0'
            )

            // genpts is a demuxer flag — it only repairs broken source PTS when
            // applied to the input, not the output.
            const inputOptions = ['-fflags +genpts']
            // Hardware decoding also speeds up the software encoder (e.g. 4K HEVC 10-bit
            // sources); FFmpeg falls back to software decoding when it is unavailable.
            if (!useRepaired) inputOptions.push('-hwaccel auto')

            const command = ffmpeg(inputPath)
                .inputOptions(inputOptions)
                .outputOptions(outputOptions)
                .output(join(cacheDir, 'playlist.m3u8'))
                .on('start', (cmd) => {
                    console.log(`[Transcoder] Spawned: ${cmd}`)
                    this.addActiveTranscode(hash, command)
                    resolve()
                })
                .on('stderr', (stderrLine) => {
                    captureRepairSignals(repairState, stderrLine)

                    // Only log errors or critical warnings
                    if (stderrLine.includes('Error') || stderrLine.includes('Opening')) {
                        console.log(`[FFmpeg] ${stderrLine}`)
                    }

                    // Proactively catch fatal decoding errors that don't immediately crash FFmpeg
                    // This forces the 'error' handler to fire with SIGKILL, triggering the fallback logic
                    if (!isRetry && !useRepaired && repairState.sawDecoderFailure && !repairState.forcedDecoderKillForCorruption) {
                        noteForcedCorruptionKill(repairState)
                        console.error('[Transcoder] Detected fatal decoder error stream. Killing process to force fallback...')
                        command.kill('SIGKILL')
                    }
                })
                .on('error', async (err) => {
                    console.error(`[Transcoder] Error: ${err.message}`)
                    captureRepairSignals(repairState, err.message)
                    const becameIdle = this.removeActiveTranscode(hash, command)
                    const intentionalStop = consumeIntentionalStop(this.intentionalStops, hash)

                    if (intentionalStop) {
                        console.log(`[Transcoder] Ignoring expected SIGKILL for ${hash}`)
                        return
                    }

                    if (shouldAttemptRepair({ intentionalStop, isRetry, useRepaired, repairState })) {
                        console.log(`[Transcoder] Critical failure detected (${describeRepairSignals(repairState)}). Initiating Smart Fallback repair...`)
                        try {
                            await this.repairFile(filePath, hash)
                            // Restart transcoding - will auto-detect the new repaired file
                            await this.startTranscoding(filePath, hash, true, options)
                        } catch (repairErr) {
                            console.error('[Transcoder] Repair failed:', repairErr)
                        }
                        return
                    }

                    console.warn(`[Transcoder] Transcode failed without repair for ${hash}: ${err.message}`)
                    if (becameIdle) this.intentionalStops.delete(hash)
                })
                .on('end', () => {
                    console.log(`[Transcoder] Finished: ${hash}`)
                    const becameIdle = this.removeActiveTranscode(hash, command)
                    if (becameIdle) this.intentionalStops.delete(hash)
                })

            command.run()
        })
    }

    startMultiAudioTranscoding({ filePath, hash, cacheDir, inputPath, audioStreams, selectedAudioTrack, defaultAudioIndex, isRetry, useRepaired }) {
        // Single FFmpeg process with multiple HLS outputs.
        //
        // The video playlist muxes video + the default audio track together.
        // This is essential for Chromecast compatibility: some firmware versions
        // silently ignore EXT-X-MEDIA audio renditions when the video variant
        // segments contain no audio at all. By embedding the default audio in the
        // video segments, Chromecast always has audio to play regardless of whether
        // it loads the EXT-X-MEDIA renditions.
        //
        // All audio tracks are also produced as separate EXT-X-MEDIA playlists so
        // that hls.js in the native player can still offer full track switching.

        const defaultStream = audioStreams[Math.max(0, defaultAudioIndex)]

        const args = []

        if (!useRepaired) {
            args.push('-hwaccel', 'auto')
        }
        // genpts is a demuxer flag — must precede -i to repair broken source PTS.
        args.push('-fflags', '+genpts')
        args.push('-i', inputPath)

        // Video output — mux video + default audio into the same segments so
        // Chromecast always has an audio source even if EXT-X-MEDIA is ignored.
        args.push('-map', '0:v:0', '-map', `0:${defaultStream.index}`, '-c:v', this.encoder)
        args.push(...getEncoderSpeedArgs(this.encoder))
        args.push(
            '-b:v', '10M', '-maxrate', '12M', '-bufsize', '24M',
            // Force 8-bit 4:2:0 output for Cast-compatible HLS variants.
            '-pix_fmt', getEncoderPixelFormat(this.encoder),
            '-force_key_frames', 'expr:gte(t,n_forced*6)',
            // CFR output + async audio resampling keep A/V in sync on
            // VFR/jittery-PTS sources — passthrough timestamps drift on Cast.
            '-sc_threshold', '0', '-vsync', 'cfr',
            '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000',
            '-af', 'aresample=async=1',
            '-hls_time', '6', '-hls_list_size', '0',
            '-hls_flags', 'independent_segments+split_by_time',
            '-hls_segment_filename', join(cacheDir, 'segment_%03d.ts'),
            '-start_number', '0', '-f', 'hls',
            join(cacheDir, 'playlist.m3u8')
        )

        // One audio-only output per track (all tracks, including default) so that
        // hls.js can offer full track switching in the native player.
        for (let idx = 0; idx < audioStreams.length; idx++) {
            args.push(
                '-map', `0:${audioStreams[idx].index}`,
                '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000',
                '-af', 'aresample=async=1',
                '-hls_time', '6', '-hls_list_size', '0',
                '-hls_flags', 'independent_segments+split_by_time',
                '-hls_segment_filename', join(cacheDir, `audio_${idx}_%03d.ts`),
                '-start_number', '0', '-f', 'hls',
                join(cacheDir, `audio_${idx}.m3u8`)
            )
        }

        return new Promise((resolve) => {
            let started = false
            const repairState = createRepairState()
            const proc = spawn(ffmpegBinaryPath, args)
            const handle = { kill: (signal) => proc.kill(signal) }

            proc.stderr.on('data', (chunk) => {
                const line = chunk.toString()
                captureRepairSignals(repairState, line)
                if (!started) {
                    started = true
                    this.addActiveTranscode(hash, handle)
                    console.log(`[Transcoder] Spawned multi-audio: ${hash}`)
                    resolve()
                }
                if (line.includes('Error') || line.includes('Opening')) {
                    console.log(`[FFmpeg:multi] ${line.trim()}`)
                }
                if (!isRetry && !useRepaired && repairState.sawDecoderFailure && !repairState.forcedDecoderKillForCorruption) {
                    noteForcedCorruptionKill(repairState)
                    console.error('[Transcoder] Fatal decoder error (multi). Killing...')
                    proc.kill('SIGKILL')
                }
            })

            proc.on('error', (err) => {
                if (!started) { started = true; resolve() }
                captureRepairSignals(repairState, err.message)
                console.error(`[Transcoder] Multi-audio spawn error: ${err.message}`)
                const becameIdle = this.removeActiveTranscode(hash, handle)
                if (becameIdle) this.intentionalStops.delete(hash)
            })

            proc.on('close', async (code) => {
                if (!started) { started = true; resolve() }
                const becameIdle = this.removeActiveTranscode(hash, handle)
                const intentionalStop = consumeIntentionalStop(this.intentionalStops, hash)

                if (intentionalStop) {
                    console.log(`[Transcoder] Ignoring expected stop for multi-audio transcode ${hash}`)
                    return
                }

                if (code === 0) {
                    console.log(`[Transcoder] Multi-audio finished: ${hash}`)
                    if (becameIdle) this.intentionalStops.delete(hash)
                    return
                }

                if (shouldAttemptRepair({ intentionalStop, isRetry, useRepaired, repairState })) {
                    console.log(`[Transcoder] Multi-audio failed (${describeRepairSignals(repairState)}), attempting repair...`)
                    try {
                        await this.repairFile(filePath, hash)
                        await this.startTranscoding(filePath, hash, true, { selectedAudioTrack })
                    } catch (repairErr) {
                        console.error('[Transcoder] Repair failed:', repairErr)
                    }
                    return
                }

                console.warn(`[Transcoder] Multi-audio exited without repair for ${hash} (code ${code})`)
                if (becameIdle) this.intentionalStops.delete(hash)
            })
        })
    }

    /**
     * Stop server and cleanup
     */
    stop() {
        if (this.server) {
            this.server.close()
            this.server = null
        }

        // Kill all active ffmpeg processes
        for (const [hash, commands] of this.activeTranscodes) {
            try {
                this.intentionalStops.add(hash) // Mark as intentional
                for (const command of commands) {
                    command.kill('SIGKILL') // Force kill on app exit
                }
            } catch (e) {
                console.error(`[Transcoder] Failed to kill process ${hash}:`, e)
            }
        }
        this.activeTranscodes.clear()

        // Cancel queued repairs and kill active HandBrake processes
        for (const timer of this.repairCleanupTimers.values()) clearTimeout(timer)
        this.repairCleanupTimers.clear()
        while (this.repairQueue.length > 0) {
            const job = this.repairQueue.shift()
            job.reject(new Error('Transcoder stopped'))
        }
        for (const [hash, proc] of this.repairProcesses) {
            this.cancelledRepairs.add(hash)
            try { proc.kill('SIGKILL') } catch {}
        }
        this.repairProcesses.clear()
        this.activeRepairs.clear()

        console.log('[Transcoder] Stopped')
    }
}
