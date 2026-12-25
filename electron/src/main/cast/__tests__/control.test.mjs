import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CastSenderService } from '../service.js'

function createService ({
  currentSession = null,
  receiver = {},
  onGetStatus = (cb) => cb(null, undefined),
  onGetVolume = (cb) => cb(null, { level: 1, muted: false }),
  onLoad = (_media, _options, cb) => cb(null, { mediaSessionId: 42, playerState: 'PLAYING' })
} = {}) {
  const service = Object.create(CastSenderService.prototype)
  const calls = { play: 0, pause: 0, seek: [], setVolume: [], getStatus: 0, load: 0 }

  service.mainWindow = { webContents: { send () {} } }
  service.receivers = new Map([['dev-1', { id: 'dev-1', friendlyName: 'Living Room TV', ipAddress: '192.168.1.50', port: 8009 }]])
  service.currentReceiverId = 'dev-1'
  service.receiverAddress = '192.168.1.50'
  service.mediaPollInterval = null
  service.closeReason = null
  service.endingSession = false
  service.pendingMediaLoad = null
  service.activeMediaLoad = null
  service.state = {
    bridgeStatus: 'ready',
    supported: true,
    secureOrigin: 'native://cast-bridge',
    sdkAvailable: true,
    initialized: true,
    senderWindowReady: true,
    castState: 'CONNECTED',
    sessionState: 'SESSION_STARTED',
    session: { sessionId: 'sess-1', deviceName: 'Living Room TV' },
    media: { playerState: 'IDLE', idleReason: null, currentTime: 0, duration: 0, paused: true, ended: false, volume: 1, muted: false },
    receivers: [],
    lastError: null
  }

  service.client = {
    receiver,
    getVolume (cb) {
      onGetVolume(cb)
    },
    setVolume (volume, cb) {
      if (!this.receiver) {
        throw new TypeError("Cannot read properties of null (reading 'setVolume')")
      }
      calls.setVolume.push(volume)
      cb(null, volume)
    }
  }

  service.player = {
    connection: {},
    session: { sessionId: 'sess-1' },
    client: {},
    media: { currentSession },
    getStatus (cb) {
      calls.getStatus += 1
      onGetStatus((err, status) => {
        if (!err) service.player.media.currentSession = status
        cb(err, status)
      })
    },
    load (media, options, cb) {
      calls.load += 1
      onLoad(media, options, cb)
    },
    play (cb) {
      const id = this.media.currentSession.mediaSessionId
      calls.play += 1
      cb(null, { mediaSessionId: id, playerState: 'PLAYING' })
    },
    pause (cb) {
      const id = this.media.currentSession.mediaSessionId
      calls.pause += 1
      cb(null, { mediaSessionId: id, playerState: 'PAUSED' })
    },
    seek (time, cb) {
      const _id = this.media.currentSession.mediaSessionId
      calls.seek.push({ time, mediaSessionId: _id })
      cb(null, { mediaSessionId: _id, currentTime: time })
    }
  }

  service.prepareMedia = async (payload) => ({
    url: payload.url,
    contentType: payload.contentType || 'video/mp4',
    tracks: []
  })

  return { service, calls }
}

for (const emptySession of [null, undefined]) {
  const label = emptySession === null ? 'null' : 'undefined'

  for (const actionPayload of [
    { action: 'play' },
    { action: 'pause' },
    { action: 'seek', currentTime: 12.5 }
  ]) {
    test(`${actionPayload.action} with currentSession=${label} and empty refresh throws clear Error`, async () => {
      const { service, calls } = createService({
        currentSession: emptySession,
        onGetStatus: (cb) => cb(null, undefined)
      })

      await assert.rejects(
        () => service.control(actionPayload),
        (error) => {
          assert.equal(error instanceof Error, true)
          assert.equal(error instanceof TypeError, false)
          assert.equal(error.message, 'No active Cast media session.')
          return true
        }
      )

      assert.equal(calls.getStatus, 1)
      assert.equal(calls.play, 0)
      assert.equal(calls.pause, 0)
      assert.equal(calls.seek.length, 0)
    })
  }
}

test('play throws clear Error when refreshMediaState fails to recover currentSession', async () => {
  const { service, calls } = createService({
    currentSession: null,
    onGetStatus: (cb) => cb(new Error('Receiver unreachable'))
  })

  await assert.rejects(
    () => service.control({ action: 'play' }),
    (error) => {
      assert.equal(error instanceof TypeError, false)
      assert.equal(error.message, 'No active Cast media session.')
      return true
    }
  )
  assert.equal(calls.getStatus, 1)
  assert.equal(calls.play, 0)
})

for (const actionPayload of [
  { action: 'play' },
  { action: 'pause' },
  { action: 'seek', currentTime: 30 }
]) {
  test(`${actionPayload.action} succeeds when refreshMediaState restores currentSession`, async () => {
    const recoveredSession = { mediaSessionId: 7, playerState: 'PAUSED' }
    const { service, calls } = createService({
      currentSession: null,
      onGetStatus: (cb) => cb(null, recoveredSession)
    })

    const state = await service.control(actionPayload)
    assert.equal(state.sessionState, 'SESSION_STARTED')
    assert.equal(calls.getStatus >= 1, true)
    if (actionPayload.action === 'play') assert.equal(calls.play, 1)
    if (actionPayload.action === 'pause') assert.equal(calls.pause, 1)
    if (actionPayload.action === 'seek') {
      assert.deepEqual(calls.seek, [{ time: 30, mediaSessionId: 7 }])
    }
  })
}

for (const actionPayload of [
  { action: 'setVolume', level: 0.5 },
  { action: 'setMuted', muted: true }
]) {
  test(`${actionPayload.action} with null client.receiver throws clear Error`, async () => {
    const { service, calls } = createService({ receiver: null })

    await assert.rejects(
      () => service.control(actionPayload),
      (error) => {
        assert.equal(error instanceof Error, true)
        assert.equal(error instanceof TypeError, false)
        assert.equal(error.message, 'No active Cast session. Connect to a device first.')
        return true
      }
    )
    assert.equal(calls.setVolume.length, 0)
  })
}

test('setVolume and setMuted succeed when client.receiver is present', async () => {
  const { service, calls } = createService({ currentSession: { mediaSessionId: 1 } })

  await service.control({ action: 'setVolume', level: 1.5 })
  await service.control({ action: 'setMuted', muted: true })

  assert.deepEqual(calls.setVolume, [{ level: 1 }, { muted: true }])
})

test('loadMedia populates player.media.currentSession when castv2-client leaves it empty', async () => {
  const loadedStatus = { mediaSessionId: 42, playerState: 'PLAYING' }
  const { service } = createService({
    currentSession: null,
    onLoad: (_media, _options, cb) => cb(null, loadedStatus),
    onGetStatus: (cb) => cb(new Error('skip post-load overwrite'))
  })

  await service.loadMedia({ url: 'http://example.com/video.mp4', title: 'Episode 1' })
  assert.deepEqual(service.player.media.currentSession, loadedStatus)
})

test('loadMedia keeps existing player.media.currentSession when already set', async () => {
  const existingSession = { mediaSessionId: 9, playerState: 'BUFFERING' }
  const { service } = createService({
    currentSession: existingSession,
    onLoad: (_media, _options, cb) => cb(null, { mediaSessionId: 42, playerState: 'PLAYING' }),
    onGetStatus: (cb) => cb(new Error('skip post-load overwrite'))
  })

  await service.loadMedia({ url: 'http://example.com/video.mp4', title: 'Episode 1' })
  assert.deepEqual(service.player.media.currentSession, existingSession)
})

test('loadMedia ignores load status without mediaSessionId', async () => {
  const { service } = createService({
    currentSession: null,
    onLoad: (_media, _options, cb) => cb(null, { playerState: 'IDLE' }),
    onGetStatus: (cb) => cb(new Error('skip post-load overwrite'))
  })

  await service.loadMedia({ url: 'http://example.com/video.mp4', title: 'Episode 1' })
  assert.equal(service.player.media.currentSession, null)
})

test('loadMedia fails with a clear error when the receiver never answers the load', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { service } = createService({ onLoad: () => {} })

  const loading = service.loadMedia({ url: 'http://example.com/video.mp4', title: 'Episode 1' })
  // Let prepareMedia resolve and player.load start before the timeout fires.
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
  t.mock.timers.tick(45000)

  await assert.rejects(loading, /did not start playing the video/)
  assert.equal(service.pendingMediaLoad, null)
})
