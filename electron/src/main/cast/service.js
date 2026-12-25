import { createRequire } from 'node:module'
import os from 'node:os'

import electron from 'electron'

import { parseAudioTrack } from '../hls-master-playlist.js'
import { startCastMediaServer } from './media-server.js'

const require = createRequire(import.meta.url)
const { Bonjour } = require('bonjour-service')
const { Client, DefaultMediaReceiver } = require('castv2-client')
const { ipcMain } = electron

const RECEIVER_APP_ID = DefaultMediaReceiver.APP_ID
const CAST_LOAD_TIMEOUT_MS = 45000

function createDefaultState() {
  return {
    bridgeStatus: 'idle',
    supported: true,
    secureOrigin: null,
    sdkAvailable: false,
    initialized: false,
    senderWindowReady: false,
    castState: 'UNKNOWN',
    sessionState: 'NO_SESSION',
    session: null,
    media: null,
    receivers: [],
    lastError: null
  }
}

function createDefaultMediaState(state = {}) {
  return {
    playerState: 'IDLE',
    idleReason: null,
    currentTime: 0,
    duration: 0,
    paused: true,
    ended: false,
    volume: 1,
    muted: false,
    ...state
  }
}

function firstIpv4(addresses = []) {
  return addresses.find(address => /^\d+\.\d+\.\d+\.\d+$/.test(address)) || null
}

function toReceiverRecord(service) {
  const ipAddress = firstIpv4(service.addresses)
  const txt = service.txt || {}
  return {
    id: txt.id || service.fqdn || `${service.name}:${service.port}`,
    name: service.name || txt.fn || 'Unknown Cast Device',
    friendlyName: txt.fn || service.name || 'Unknown Cast Device',
    modelName: txt.md || null,
    ipAddress,
    port: service.port || 8009,
    fqdn: service.fqdn || null,
    host: service.host || null
  }
}

function createSessionSnapshot(receiver, player) {
  const session = player?.session || null
  return {
    sessionId: session?.sessionId || null,
    appId: session?.appId || RECEIVER_APP_ID,
    deviceName: receiver?.friendlyName || receiver?.name || 'Unknown Cast Device',
    displayName: session?.displayName || receiver?.friendlyName || receiver?.name || 'Unknown Cast Device',
    statusText: session?.statusText || player?.session?.displayName || 'Connected',
    transportId: session?.transportId || null
  }
}

function castStateFor(receiverCount, hasSession) {
  if (hasSession) return 'CONNECTED'
  return receiverCount > 0 ? 'NOT_CONNECTED' : 'NO_DEVICES_AVAILABLE'
}

const TUNNEL_PREFIX = /^(utun|tun|tap|vpn|docker|vmnet|vboxnet|veth|wg|zt)/i
const PRIVATE_RFC1918 = /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/
const CGNAT = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./

function getLanIp() {
  const ifaces = os.networkInterfaces()
  const candidates = []
  for (const [name, addresses] of Object.entries(ifaces)) {
    if (TUNNEL_PREFIX.test(name)) continue
    for (const iface of addresses) {
      if (iface.family !== 'IPv4' || iface.internal) continue
      if (CGNAT.test(iface.address)) continue
      candidates.push({ address: iface.address, isPrivate: PRIVATE_RFC1918.test(iface.address) })
    }
  }
  const privateAddr = candidates.find(c => c.isPrivate)
  return (privateAddr || candidates[0])?.address || null
}

// Diagnostics: these lines go to the app log file (main.log).
function describeInterfaces() {
  return Object.entries(os.networkInterfaces()).flatMap(([name, addresses = []]) => addresses
    .filter(iface => iface.family === 'IPv4' && !iface.internal)
    .map(iface => `${name}=${iface.address}`))
}

function redactCastUrl(url) {
  return typeof url === 'string' ? url.replace(/\/[0-9a-f]{48}\//, '/<token>/') : url
}

function describeMediaMessage(message) {
  const status = Array.isArray(message?.status) ? message.status[0] : null
  return {
    type: message?.type,
    playerState: status?.playerState ?? null,
    idleReason: status?.idleReason ?? null,
    detailedErrorCode: message?.detailedErrorCode ?? status?.extendedStatus?.detailedErrorCode ?? null,
    reason: message?.reason ?? null,
    extendedStatus: status?.extendedStatus?.playerState ?? null
  }
}

function contentTypeFromUrl(url) {
  if (!url) return 'video/mp4'
  const path = url.split('?')[0].toLowerCase()
  if (path.endsWith('.m3u8')) return 'application/x-mpegurl'
  if (path.endsWith('.mpd')) return 'application/dash+xml'
  if (path.endsWith('.mkv')) return 'video/x-matroska'
  if (path.endsWith('.webm')) return 'video/webm'
  if (path.endsWith('.ogg') || path.endsWith('.ogv')) return 'video/ogg'
  if (path.endsWith('.avi')) return 'video/x-msvideo'
  if (path.endsWith('.mov')) return 'video/quicktime'
  return 'video/mp4'
}

function normalizeCastContentType(url, requestedType = null) {
  const inferredType = contentTypeFromUrl(url)
  if (inferredType === 'application/x-mpegurl' || inferredType === 'application/dash+xml') {
    return inferredType
  }

  const supportedTypes = new Set([
    'video/mp4',
    'video/webm',
    'video/ogg',
    'application/x-mpegurl',
    'application/dash+xml'
  ])
  return supportedTypes.has(requestedType) ? requestedType : inferredType
}

function getCastSource(rawUrl, transcoderPort, torrentStreamPort) {
  if (rawUrl.startsWith('file://')) {
    return { filePath: decodeURIComponent(rawUrl.slice('file://'.length)) }
  }
  const url = new URL(rawUrl)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported Cast media URL')
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!isLoopback) return { remoteUrl: url.href }
  if (url.protocol === 'http:' && url.port === String(transcoderPort) &&
      /^\/hls\/[a-f0-9]+\/(master|playlist)\.m3u8$/.test(url.pathname)) {
    const filePath = url.searchParams.get('file')
    if (filePath) return { filePath, transcode: true }
  }
  if (url.protocol === 'http:' && url.port === String(torrentStreamPort) &&
      /^\/webtorrent\/[a-f0-9]{40}\/.+/.test(url.pathname)) {
    url.hostname = 'localhost'
    return { torrentUrl: url.href }
  }
  throw new Error('Unsupported local Cast media URL')
}

function normalizeCastTrackLanguage(language) {
  const key = String(language || '').trim().toLowerCase()
  if (!key) return 'en'
  return {
    eng: 'en',
    en: 'en',
    jpn: 'ja',
    ja: 'ja',
    jp: 'ja',
    spa: 'es',
    es: 'es',
    ger: 'de',
    deu: 'de',
    de: 'de',
    fre: 'fr',
    fra: 'fr',
    fr: 'fr',
    ita: 'it',
    it: 'it',
    por: 'pt',
    pt: 'pt'
  }[key] || key
}

function getSubtitleSourcePath(selectedSubtitle) {
  if (selectedSubtitle?.sourcePath) return selectedSubtitle.sourcePath
  if (selectedSubtitle?.sourceUrl?.startsWith?.('file://')) {
    return decodeURIComponent(selectedSubtitle.sourceUrl.replace('file://', ''))
  }
  return null
}

function updateLastErrorFromError(error) {
  return error?.message || String(error)
}

function isStaleDisconnectError(error) {
  const message = String(error?.message || error || '')
  return /reading 'disconnect'/.test(message) || /reading "disconnect"/.test(message)
}

export class CastSenderService {
  constructor(mainWindow, transcoder, getTorrentStreamPort) {
    this.mainWindow = mainWindow
    this.transcoder = transcoder
    this.getTorrentStreamPort = getTorrentStreamPort
    this.ready = null
    this.bonjour = null
    this.browser = null
    this.receivers = new Map()
    this.currentReceiverId = null
    this.receiverAddress = null
    this.client = null
    this.player = null
    this.mediaPollInterval = null
    this.state = createDefaultState()
    this.closeReason = null
    this.endingSession = false
    this.pendingMediaLoad = null
    this.activeMediaLoad = null

    this.registerIpc()
  }

  registerIpc() {
    ipcMain.handle('cast:isAvailable', async () => {
      await this.ensureReady()
      return this.state.supported
    })
    ipcMain.handle('cast:getState', async () => {
      await this.ensureReady()
      return this.getState()
    })
    ipcMain.handle('cast:requestSession', async (event, receiverId) => {
      await this.ensureReady()
      return this.requestSession(receiverId)
    })
    ipcMain.handle('cast:endSession', async () => {
      await this.ensureReady()
      return this.endSession()
    })
    ipcMain.handle('cast:openDiagnostics', async () => {
      await this.ensureReady()
      return this.getState()
    })
    ipcMain.handle('cast:loadMedia', async (event, payload) => {
      if (event.sender !== this.mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) {
        throw new Error('Cast playback must be requested by the main window')
      }
      await this.ensureReady()
      return this.loadMedia(payload)
    })
    ipcMain.handle('cast:control', async (event, payload) => {
      await this.ensureReady()
      return this.control(payload)
    })
  }

  getState() {
    return {
      ...this.state,
      receivers: [...this.receivers.values()]
    }
  }

  updateState(patch = {}) {
    const nextPatch = { ...patch }
    if (Object.prototype.hasOwnProperty.call(nextPatch, 'media')) {
      nextPatch.media = nextPatch.media
        ? createDefaultMediaState(nextPatch.media)
        : null
    }
    this.state = {
      ...this.state,
      ...nextPatch
    }
    this.mainWindow?.webContents?.send?.('cast:state-changed', this.getState())
  }

  getCurrentVolumeState() {
    return this.state.media || createDefaultMediaState()
  }

  hasActiveSession() {
    return Boolean(
      this.client &&
      this.player &&
      this.player.connection &&
      this.player.session &&
      this.player.client
    )
  }

  stopMediaServing() {
    this.pendingMediaLoad?.abort()
    this.activeMediaLoad?.abort()
    this.pendingMediaLoad = null
    this.activeMediaLoad = null
  }

  clearActiveSession({
    bridgeStatus = 'ready',
    sessionState = 'NO_SESSION',
    lastError = null
  } = {}) {
    this.stopMediaPolling()
    this.stopMediaServing()
    this.closeReason = null
    this.client = null
    this.player = null
    this.currentReceiverId = null
    this.receiverAddress = null
    this.updateState({
      bridgeStatus,
      castState: castStateFor(this.receivers.size, false),
      sessionState,
      session: null,
      media: null,
      lastError
    })
    return this.getState()
  }

  buildMediaState(playerStatus = null, volumeStatus = null) {
    const previous = this.getCurrentVolumeState()
    const media = playerStatus?.media || this.player?.media?.currentSession?.media || null
    const volume = volumeStatus || null
    const playerState = playerStatus?.playerState || previous.playerState || 'IDLE'
    const idleReason = playerStatus?.idleReason || null
    const currentTime = Number.isFinite(playerStatus?.currentTime) ? playerStatus.currentTime : previous.currentTime || 0
    const duration = Number.isFinite(media?.duration) ? media.duration : previous.duration || 0
    const muted = typeof volume?.muted === 'boolean' ? volume.muted : previous.muted
    const level = Number.isFinite(volume?.level) ? volume.level : previous.volume

    return createDefaultMediaState({
      playerState,
      idleReason,
      currentTime,
      duration,
      paused: playerState !== 'PLAYING' && playerState !== 'BUFFERING',
      ended: playerState === 'IDLE' && idleReason === 'FINISHED',
      volume: Math.max(0, Math.min(1, level ?? 1)),
      muted
    })
  }

  async refreshMediaState(playerStatus = null, volumeStatus = null) {
    if (!this.hasActiveSession()) return this.getState()

    const nextPlayerStatus = playerStatus || await new Promise((resolve, reject) => {
      this.player.getStatus((error, status) => {
        if (error) {
          reject(error)
          return
        }
        resolve(status)
      })
    })

    const nextVolumeStatus = volumeStatus || await new Promise((resolve, reject) => {
      this.client.getVolume((error, volume) => {
        if (error) {
          reject(error)
          return
        }
        resolve(volume)
      })
    })

    this.updateState({
      media: this.buildMediaState(nextPlayerStatus, nextVolumeStatus)
    })
    return this.getState()
  }

  startMediaPolling() {
    this.stopMediaPolling()
    this.mediaPollInterval = setInterval(() => {
      this.refreshMediaState().catch((error) => {
        console.warn('[Cast] Failed to refresh media state:', error)
      })
    }, 1000)
    this.mediaPollInterval.unref?.()
  }

  stopMediaPolling() {
    if (this.mediaPollInterval) {
      clearInterval(this.mediaPollInterval)
      this.mediaPollInterval = null
    }
  }

  async ensureReady() {
    this.ready ||= this.start().catch((error) => {
      this.ready = null
      this.updateState({
        bridgeStatus: 'error',
        sdkAvailable: false,
        initialized: false,
        lastError: updateLastErrorFromError(error)
      })
      throw error
    })
    return this.ready
  }

  async start() {
    if (this.browser) return this.getState()

    this.bonjour = new Bonjour({}, (error) => {
      this.updateState({
        bridgeStatus: 'error',
        lastError: updateLastErrorFromError(error)
      })
    })
    this.browser = this.bonjour.find({ type: 'googlecast' }, (service) => {
      this.handleReceiverUp(service)
    })
    this.browser.on('down', (service) => {
      this.handleReceiverDown(service)
    })
    this.browser.start()

    this.updateState({
      bridgeStatus: 'ready',
      sdkAvailable: true,
      initialized: true,
      senderWindowReady: true,
      castState: castStateFor(this.receivers.size, false),
      sessionState: 'NO_SESSION',
      secureOrigin: 'native://cast-bridge',
      lastError: null
    })
    return this.getState()
  }

  handleReceiverUp(service) {
    const receiver = toReceiverRecord(service)
    if (!receiver.ipAddress) return
    if (this.receivers.get(receiver.id)?.ipAddress !== receiver.ipAddress) {
      console.info('[Cast] Receiver found', {
        name: receiver.friendlyName,
        model: receiver.modelName,
        ipAddress: receiver.ipAddress,
        port: receiver.port,
        addresses: service.addresses || []
      })
    }
    this.receivers.set(receiver.id, receiver)
    this.updateState({
      bridgeStatus: 'ready',
      castState: castStateFor(this.receivers.size, this.hasActiveSession()),
      lastError: null
    })
  }

  handleReceiverDown(service) {
    const receiver = toReceiverRecord(service)
    if (receiver.id) this.receivers.delete(receiver.id)
    else if (receiver.ipAddress) {
      for (const [id, existing] of this.receivers) {
        if (existing.ipAddress === receiver.ipAddress) this.receivers.delete(id)
      }
    }
    this.updateState({
      castState: castStateFor(this.receivers.size, this.hasActiveSession())
    })
  }

  getPreferredReceiver() {
    if (this.currentReceiverId && this.receivers.has(this.currentReceiverId)) {
      return this.receivers.get(this.currentReceiverId)
    }
    return [...this.receivers.values()].sort((left, right) => left.friendlyName.localeCompare(right.friendlyName))[0] || null
  }

  attachClientLifecycle(client, receiver) {
    client.on('error', (error) => {
      if (this.client && this.client !== client) return
      this.stopMediaPolling()
      this.stopMediaServing()
      this.closeReason = 'error'
      this.updateState({
        bridgeStatus: 'error',
        castState: castStateFor(this.receivers.size, false),
        sessionState: 'SESSION_ERROR',
        media: null,
        lastError: updateLastErrorFromError(error)
      })
    })
    client.on('status', (status) => {
      const volume = status?.volume
      this.updateState({
        media: this.buildMediaState(null, volume ? {
          level: volume.level,
          muted: volume.muted
        } : null)
      })
    })
    client.on('close', () => {
      if (this.client && this.client !== client) return
      this.stopMediaPolling()
      this.stopMediaServing()
      this.client = null
      this.player = null
      this.currentReceiverId = null
      this.receiverAddress = null
      const closeReason = this.closeReason
      this.closeReason = null
      this.updateState({
        bridgeStatus: closeReason === 'error' ? 'error' : 'ready',
        castState: castStateFor(this.receivers.size, false),
        sessionState: closeReason === 'error' ? 'SESSION_ERROR' : 'SESSION_ENDED',
        session: null,
        media: null,
        lastError: closeReason === 'error' ? this.state.lastError : null
      })
    })
    if (receiver?.id) this.currentReceiverId = receiver.id
  }

  async requestSession(receiverId = null) {
    if (receiverId) this.currentReceiverId = receiverId
    if (this.hasActiveSession()) {
      this.updateState({
        castState: 'CONNECTED',
        sessionState: 'SESSION_RESUMED',
        session: createSessionSnapshot(this.getPreferredReceiver(), this.player),
        lastError: null
      })
      return this.getState()
    }

    if (this.player || this.client) {
      try {
        this.client?.close?.()
      } catch {}
      this.clearActiveSession()
    }

    const receiver = this.getPreferredReceiver()
    if (!receiver) {
      this.updateState({
        bridgeStatus: 'ready',
        castState: 'NO_DEVICES_AVAILABLE',
        sessionState: 'NO_SESSION',
        session: null,
        lastError: 'No Google Cast receivers found on the local network'
      })
      throw new Error('No Google Cast receivers found on the local network')
    }

    this.updateState({
      bridgeStatus: 'connecting',
      castState: 'CONNECTING',
      sessionState: 'SESSION_STARTING',
      session: {
        deviceName: receiver.friendlyName,
        displayName: receiver.friendlyName
      },
      lastError: null
    })

    const client = new Client()
    this.attachClientLifecycle(client, receiver)

    const player = await new Promise((resolve, reject) => {
      let settled = false
      const timeout = setTimeout(() => {
        if (settled) return
        settled = true
        reject(new Error('Timed out while connecting to the selected Cast receiver'))
      }, 15000)
      timeout.unref?.()

      const onError = (error) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        client.off('error', onError)
        reject(error)
      }

      client.on('error', onError)
      client.connect({ host: receiver.ipAddress, port: receiver.port }, () => {
        client.launch(DefaultMediaReceiver, (error, launchedPlayer) => {
          if (settled) return
          settled = true
          clearTimeout(timeout)
          client.off('error', onError)
          if (error) {
            reject(error)
            return
          }
          resolve(launchedPlayer)
        })
      })
    }).catch((error) => {
      this.closeReason = 'error'
      client.close()
      throw error
    })

    this.client = client
    this.player = player
    this.receiverAddress = receiver.ipAddress

    player.on('close', () => {
      if (this.player !== player) return
      // During a deliberate endSession(), client.stop() emits this 'close'
      // synchronously (before it sends the STOP command). Tearing the socket
      // down here would race that send and throw. endSession() owns the
      // teardown in that case, so skip it.
      if (this.endingSession) return
      this.stopMediaPolling()
      this.closeReason ||= 'ended'
      if (this.client === client) client.close()
    })

    let lastMediaMessage = null
    player.media?.on?.('message', (message) => {
      const summary = JSON.stringify(describeMediaMessage(message))
      if (summary === lastMediaMessage) return
      lastMediaMessage = summary
      console.info('[Cast] Receiver media message', summary)
    })
    console.info('[Cast] Session started', { receiver: receiver.friendlyName, ipAddress: receiver.ipAddress })

    player.on('status', () => {
      this.updateState({
        bridgeStatus: 'ready',
        castState: 'CONNECTED',
        sessionState: 'SESSION_STARTED',
        session: createSessionSnapshot(receiver, player),
        lastError: null
      })
      this.refreshMediaState().catch((error) => {
        console.warn('[Cast] Failed to refresh media state from status broadcast:', error)
      })
    })

    await this.refreshMediaState().catch(() => {})
    this.startMediaPolling()
    this.updateState({
      bridgeStatus: 'ready',
      castState: 'CONNECTED',
      sessionState: 'SESSION_STARTED',
      session: createSessionSnapshot(receiver, player),
      lastError: null
    })
    return this.getState()
  }

  async prepareMedia(payload, signal) {
    const torrentStreamPort = this.getTorrentStreamPort()
    const source = getCastSource(payload.url, this.transcoder.port, torrentStreamPort)
    if (source.torrentUrl) source.isAvailable = () => this.getTorrentStreamPort() === torrentStreamPort
    const transcode = source.transcode || /\.(mkv|avi|wmv|flv|ts|m2ts)$/i.test(source.filePath || '')
    const hls = transcode
      ? await this.transcoder.prepareCastHls(source.filePath, parseAudioTrack(payload.selectedAudioTrack), {
        startTime: payload.startTime,
        signal
      })
      : null
    const hlsDirectory = hls?.hlsDirectory || null
    let media = source.remoteUrl ? null : source
    if (hlsDirectory) {
      const { audioRendition } = hls
      media = {
        hlsDirectory,
        // A non-default audio track: serve each video segment remuxed with that track.
        resolveSegment: audioRendition == null
          ? null
          : (name, requestSignal) => this.transcoder.getCastAudioSegment(hlsDirectory, audioRendition, name, requestSignal)
      }
    }
    const selectedSubtitle = payload.selectedSubtitle
    const sourcePath = getSubtitleSourcePath(selectedSubtitle)
    let subtitlePath
    if (sourcePath && this.transcoder) {
      try {
        subtitlePath = await this.transcoder.ensureCastSubtitleVtt(sourcePath)
      } catch (error) {
        console.warn('[Cast] Failed to prepare subtitle track:', error)
      }
    }

    signal.throwIfAborted()
    const host = getLanIp()
    console.info('[Cast] Preparing media', {
      source: hlsDirectory ? 'transcoded HLS' : source.torrentUrl ? 'torrent stream' : source.filePath ? 'local file' : 'remote URL',
      audioRendition: hls?.audioRendition ?? null,
      serveFrom: host,
      receiverAddress: this.receiverAddress,
      interfaces: describeInterfaces()
    })
    const { mediaUrl, subtitleUrl } = await startCastMediaServer({
      host,
      receiverAddress: this.receiverAddress,
      media,
      subtitlePath,
      signal,
      onRequest: (request) => console.info('[Cast] Media request', request)
    })
    return {
      url: mediaUrl || source.remoteUrl,
      contentType: hlsDirectory
        ? 'application/x-mpegurl'
        : normalizeCastContentType(source.torrentUrl || mediaUrl || source.remoteUrl, payload.contentType),
      tracks: subtitleUrl ? [{
        trackId: 1,
        type: 'TEXT',
        trackContentId: subtitleUrl,
        trackContentType: 'text/vtt',
        name: selectedSubtitle.name || selectedSubtitle.language || 'Subtitles',
        language: normalizeCastTrackLanguage(selectedSubtitle.language),
        subtype: 'SUBTITLES'
      }] : []
    }
  }

  async loadMedia(payload = {}) {
    if (!this.hasActiveSession() || this.endingSession) {
      throw new Error('No active Cast session. Connect to a device first.')
    }
    if (!payload.url) throw new Error('loadMedia: url is required')

    const player = this.player
    this.pendingMediaLoad?.abort()
    const load = new AbortController()
    const { signal } = load
    this.pendingMediaLoad = load

    try {
      const { url, contentType, tracks } = await this.prepareMedia(payload, signal)
      signal.throwIfAborted()

      const title = payload.title || ''
      const media = {
        contentId: url,
        contentType,
        streamType: 'BUFFERED',
        metadata: {
          metadataType: 0,
          title,
          images: payload.thumbnail ? [{ url: payload.thumbnail }] : []
        },
        tracks
      }
      const loadOptions = { autoplay: true }
      if (Number.isFinite(payload.startTime) && payload.startTime > 0) loadOptions.currentTime = payload.startTime
      if (tracks.length) loadOptions.activeTrackIds = [1]
      console.info('[Cast] Loading media on receiver', {
        url: redactCastUrl(url),
        contentType,
        startTime: loadOptions.currentTime ?? 0,
        subtitles: tracks.length > 0
      })

      const loadStatus = await new Promise((resolve, reject) => {
        // castv2-client waits for the receiver's reply with no timeout of its own.
        // If the device cannot fetch or play the stream, fail instead of hanging.
        const timeout = setTimeout(() => {
          finish(new Error('The Cast device did not start playing the video. It may not be able to reach this computer or play this file.'))
        }, CAST_LOAD_TIMEOUT_MS)
        timeout.unref?.()
        const onAbort = () => finish(signal.reason)
        function finish (error, status) {
          clearTimeout(timeout)
          signal.removeEventListener('abort', onAbort)
          if (error) reject(error)
          else resolve(status)
        }
        signal.addEventListener('abort', onAbort, { once: true })
        player.load(media, loadOptions, finish)
      })
      signal.throwIfAborted()
      console.info('[Cast] Receiver accepted the load', {
        mediaSessionId: loadStatus?.mediaSessionId ?? null,
        playerState: loadStatus?.playerState ?? null,
        idleReason: loadStatus?.idleReason ?? null
      })

      if (loadStatus?.mediaSessionId != null && this.player === player && player.media && !player.media.currentSession) {
        player.media.currentSession = loadStatus
      }

      this.activeMediaLoad?.abort()
      this.activeMediaLoad = load
      this.pendingMediaLoad = null
      this.updateState({
        bridgeStatus: 'ready',
        castState: 'CONNECTED',
        sessionState: 'SESSION_STARTED',
        session: {
          ...this.state.session,
          statusText: title ? `Playing: ${title}` : 'Playing'
        },
        lastError: null
      })
      await this.refreshMediaState().catch(() => {})
      return this.getState()
    } catch (error) {
      if (!signal.aborted) console.warn('[Cast] Load failed:', error?.message || error)
      throw error
    } finally {
      if (this.pendingMediaLoad === load) this.pendingMediaLoad = null
      if (this.activeMediaLoad !== load) load.abort()
    }
  }

  async ensureMediaSession () {
    if (this.player?.media?.currentSession?.mediaSessionId != null) return
    await this.refreshMediaState().catch(() => {})
    if (this.player?.media?.currentSession?.mediaSessionId == null) {
      throw new Error('No active Cast media session.')
    }
  }

  async control(payload = {}) {
    if (!this.hasActiveSession()) {
      throw new Error('No active Cast session. Connect to a device first.')
    }

    const action = payload?.action
    if (!action) throw new Error('cast:control requires an action')

    if (action === 'play') {
      await this.ensureMediaSession()
      await new Promise((resolve, reject) => {
        this.player.play((error) => error ? reject(error) : resolve())
      })
    } else if (action === 'pause') {
      await this.ensureMediaSession()
      await new Promise((resolve, reject) => {
        this.player.pause((error) => error ? reject(error) : resolve())
      })
    } else if (action === 'seek') {
      const currentTime = Number(payload?.currentTime)
      if (!Number.isFinite(currentTime) || currentTime < 0) {
        throw new Error('cast:control seek requires a non-negative currentTime')
      }
      await this.ensureMediaSession()
      await new Promise((resolve, reject) => {
        this.player.seek(currentTime, (error) => error ? reject(error) : resolve())
      })
    } else if (action === 'setVolume') {
      const level = Number(payload?.level)
      if (!Number.isFinite(level)) {
        throw new Error('cast:control setVolume requires a numeric level')
      }
      if (!this.client?.receiver) {
        throw new Error('No active Cast session. Connect to a device first.')
      }
      await new Promise((resolve, reject) => {
        this.client.setVolume({ level: Math.max(0, Math.min(1, level)) }, (error) => error ? reject(error) : resolve())
      })
    } else if (action === 'setMuted') {
      const muted = Boolean(payload?.muted)
      if (!this.client?.receiver) {
        throw new Error('No active Cast session. Connect to a device first.')
      }
      await new Promise((resolve, reject) => {
        this.client.setVolume({ muted }, (error) => error ? reject(error) : resolve())
      })
    } else {
      throw new Error(`Unsupported cast control action: ${action}`)
    }

    await this.refreshMediaState().catch(() => {})
    return this.getState()
  }

  async endSession() {
    this.stopMediaServing()
    if (!this.client || !this.player) {
      return this.clearActiveSession()
    }

    if (!this.hasActiveSession()) {
      try {
        this.client?.close?.()
      } catch {}
      return this.clearActiveSession({ sessionState: 'SESSION_ENDED' })
    }

    const client = this.client
    const player = this.player
    this.stopMediaPolling()
    this.closeReason = 'ended'
    this.endingSession = true

    try {
      await new Promise((resolve, reject) => {
        client.stop(player, (error) => {
          if (error) {
            reject(error)
            return
          }
          resolve()
        })
      }).catch((error) => {
        if (isStaleDisconnectError(error)) {
          try {
            client.close()
          } catch {}
          return null
        }
        this.closeReason = 'error'
        client.close()
        this.clearActiveSession({
          bridgeStatus: 'error',
          sessionState: 'SESSION_ERROR',
          lastError: updateLastErrorFromError(error)
        })
        throw error
      })

      try {
        client.close()
      } catch {}
      return this.clearActiveSession({ sessionState: 'SESSION_ENDED' })
    } finally {
      this.endingSession = false
    }
  }

  async destroy() {
    this.stopMediaPolling()
    this.stopMediaServing()
    if (this.browser) {
      this.browser.stop()
      this.browser = null
    }
    if (this.bonjour) {
      this.bonjour.destroy()
      this.bonjour = null
    }
    if (this.client) {
      this.client.close()
      this.client = null
    }
    this.player = null
    this.currentReceiverId = null
  }
}
