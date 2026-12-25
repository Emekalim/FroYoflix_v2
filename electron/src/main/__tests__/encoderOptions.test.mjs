import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  SOFTWARE_ENCODER,
  getEncoderCandidates,
  getEncoderPixelFormat,
  getEncoderProbeArgs,
  getEncoderSpeedArgs
} from '../encoder-options.js'

test('Windows tries NVIDIA, then Intel Quick Sync, then AMD', () => {
  assert.deepEqual(getEncoderCandidates('win32'), ['h264_nvenc', 'h264_qsv', 'h264_amf'])
  assert.deepEqual(getEncoderCandidates('darwin'), ['h264_videotoolbox'])
  assert.deepEqual(getEncoderCandidates('freebsd'), [])
})

test('only VideoToolbox gets -allow_sw', () => {
  for (const encoder of ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_vaapi', SOFTWARE_ENCODER]) {
    assert.ok(!getEncoderSpeedArgs(encoder).includes('-allow_sw'), encoder)
  }
  assert.deepEqual(getEncoderSpeedArgs('h264_videotoolbox'), ['-allow_sw', '1'])
})

test('Quick Sync encodes 8-bit NV12 with IDR keyframes for HLS segments', () => {
  assert.equal(getEncoderPixelFormat('h264_qsv'), 'nv12')
  assert.deepEqual(getEncoderSpeedArgs('h264_qsv'), ['-preset', 'veryfast', '-forced_idr', '1'])
  assert.equal(getEncoderPixelFormat('h264_nvenc'), 'yuv420p')
  assert.equal(getEncoderPixelFormat(SOFTWARE_ENCODER), 'yuv420p')
  assert.deepEqual(getEncoderSpeedArgs(SOFTWARE_ENCODER), ['-preset', 'ultrafast'])
})

test('probe encodes a few frames in the encoder pixel format', () => {
  const args = getEncoderProbeArgs('h264_qsv')
  assert.deepEqual(args.slice(args.indexOf('-pix_fmt'), args.indexOf('-pix_fmt') + 4), ['-pix_fmt', 'nv12', '-c:v', 'h264_qsv'])
})
