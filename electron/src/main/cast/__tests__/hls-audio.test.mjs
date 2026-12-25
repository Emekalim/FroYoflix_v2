import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

import {
  CAST_BUFFER_SECONDS,
  getCastAudioRemuxArgs,
  getCastAudioRendition,
  getCastAudioSegmentPaths,
  isCastBufferReady
} from '../hls-audio.js'

const stream = (isDefault = false) => ({ codec_type: 'audio', disposition: { default: isDefault ? 1 : 0 } })

test('uses the muxed audio when no track, the default track, or a single track is selected', () => {
  const streams = [stream(), stream(true), stream()]
  assert.equal(getCastAudioRendition(streams, null), null)
  assert.equal(getCastAudioRendition(streams, undefined), null)
  assert.equal(getCastAudioRendition(streams, 1), null)
  assert.equal(getCastAudioRendition(streams, '1'), null)
  assert.equal(getCastAudioRendition([stream()], 0), null)
  assert.equal(getCastAudioRendition(streams, 7), null)
})

test('uses a separate rendition when another audio track is selected', () => {
  assert.equal(getCastAudioRendition([stream(), stream(true), stream()], 0), 0)
  assert.equal(getCastAudioRendition([stream(), stream(true), stream()], 2), 2)
  // No default disposition: the transcoder muxes the first track.
  assert.equal(getCastAudioRendition([stream(), stream()], 0), null)
  assert.equal(getCastAudioRendition([stream(), stream()], 1), 1)
})

test('waits for enough video past the start position', () => {
  const status = (segmentCount, playlistDurationSec, completed = false) => ({ segmentCount, playlistDurationSec, completed })
  assert.equal(isCastBufferReady(status(1, 6)), false)
  assert.equal(isCastBufferReady(status(3, CAST_BUFFER_SECONDS)), true)
  assert.equal(isCastBufferReady(status(50, 300), 600), false)
  assert.equal(isCastBufferReady(status(103, 618), 600), true)
  assert.equal(isCastBufferReady(status(1, 4, true), 600), true)
})

test('maps a video segment to the same-numbered audio segment', () => {
  const paths = getCastAudioSegmentPaths('/cache/abc', 2, 'segment_007.ts', (...parts) => parts.join('/'))
  assert.deepEqual(paths, {
    videoPath: '/cache/abc/segment_007.ts',
    audioName: 'audio_2_007.ts',
    audioPath: '/cache/abc/audio_2_007.ts',
    audioPlaylistPath: '/cache/abc/audio_2.m3u8',
    outputDirectory: '/cache/abc/cast-audio-2',
    outputPath: '/cache/abc/cast-audio-2/segment_007.ts'
  })
  assert.equal(getCastAudioSegmentPaths('/cache/abc', 2, '../segment_007.ts', join), null)
  assert.equal(getCastAudioSegmentPaths('/cache/abc', 2, 'playlist.m3u8', join), null)
  assert.equal(getCastAudioSegmentPaths('/cache/abc', -1, 'segment_000.ts', join), null)
})

function findFfmpeg () {
  try {
    const binary = createRequire(new URL('../../../../package.json', import.meta.url))('ffmpeg-static')
    return binary && existsSync(binary) ? binary : null
  } catch {
    return null
  }
}

const ffmpegBinary = findFfmpeg()

test('remuxed segments keep the video and carry the selected track', { skip: !ffmpegBinary && 'ffmpeg-static not installed' }, async () => {
  const run = promisify(execFile)
  const directory = await mkdtemp(join(tmpdir(), 'froyo-cast-remux-test-'))
  try {
    const source = join(directory, 'source.mkv')
    // Track 0 is a 440 Hz tone, track 1 (default) is 880 Hz.
    await run(ffmpegBinary, [
      '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=24:d=14',
      '-f', 'lavfi', '-i', 'sine=f=440:d=14', '-f', 'lavfi', '-i', 'sine=f=880:d=14',
      '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
      '-disposition:a:0', '0', '-disposition:a:1', 'default', source
    ])
    const hls = ['-c:a', 'aac', '-ac', '2', '-ar', '48000', '-hls_time', '6', '-hls_list_size', '0',
      '-hls_flags', 'independent_segments+split_by_time', '-start_number', '0', '-f', 'hls']
    // Same layout as Transcoder.startMultiAudioTranscoding.
    await run(ffmpegBinary, [
      '-v', 'error', '-i', source,
      '-map', '0:v:0', '-map', '0:2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-force_key_frames', 'expr:gte(t,n_forced*6)', '-sc_threshold', '0', ...hls,
      '-hls_segment_filename', join(directory, 'segment_%03d.ts'), join(directory, 'playlist.m3u8'),
      '-map', '0:1', ...hls, '-hls_segment_filename', join(directory, 'audio_0_%03d.ts'), join(directory, 'audio_0.m3u8')
    ])

    const videoPlaylist = await readFile(join(directory, 'playlist.m3u8'), 'utf8')
    const audioPlaylist = await readFile(join(directory, 'audio_0.m3u8'), 'utf8')
    const count = (text) => text.split('\n').filter((line) => line.endsWith('.ts')).length
    assert.equal(count(audioPlaylist), count(videoPlaylist))

    const paths = getCastAudioSegmentPaths(directory, 0, 'segment_001.ts', join)
    await run(ffmpegBinary, getCastAudioRemuxArgs(paths.videoPath, paths.audioPath, join(directory, 'out.ts')))

    const probe = async (file) => (await run(ffmpegBinary, ['-hide_banner', '-i', file], { encoding: 'utf8' }).catch((e) => e)).stderr
    const info = await probe(join(directory, 'out.ts'))
    assert.match(info, /Video: h264/)
    assert.match(info, /Audio: aac/)

    // Loudness above 660 Hz tells the tones apart: the remux must carry the 440 Hz track.
    const highBand = async (file) => {
      const { stderr } = await run(ffmpegBinary, ['-hide_banner', '-i', file, '-map', '0:a', '-af', 'highpass=f=660,highpass=f=660,volumedetect', '-f', 'null', '-'], { encoding: 'utf8' })
      return Number(/mean_volume: (-?[\d.]+) dB/.exec(stderr)[1])
    }
    const remuxed = await highBand(join(directory, 'out.ts'))
    const muxedDefault = await highBand(paths.videoPath)
    assert.ok(remuxed < muxedDefault - 6, `expected the 440 Hz track (${remuxed} dB vs default ${muxedDefault} dB)`)

    // Timestamps are preserved, so the segment still sits at ~6 s on the timeline.
    const startTime = async (file) => {
      const { stderr } = await run(ffmpegBinary, ['-hide_banner', '-copyts', '-i', file, '-map', '0:v', '-frames:v', '1', '-vf', 'showinfo', '-f', 'null', '-'], { encoding: 'utf8' })
      return Number(/pts_time:([\d.]+)/.exec(stderr)[1])
    }
    assert.ok(Math.abs((await startTime(join(directory, 'out.ts'))) - (await startTime(paths.videoPath))) < 0.05)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
