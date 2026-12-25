// H.264 encoder selection and per-encoder FFmpeg options.
//
// Hardware encoders are tried in order; the first one that passes a probe
// encode wins, otherwise libx264 (software) is used.

const HARDWARE_ENCODERS = {
  darwin: ['h264_videotoolbox'],
  // NVIDIA, then Intel Quick Sync, then AMD.
  win32: ['h264_nvenc', 'h264_qsv', 'h264_amf'],
  linux: ['h264_vaapi']
}

export const SOFTWARE_ENCODER = 'libx264'

export function getEncoderCandidates (platform = process.platform) {
  return [...(HARDWARE_ENCODERS[platform] || [])]
}

// Pixel format for the encoder input. Output must be 8-bit 4:2:0 because
// Chromecast rejects 10-bit H.264; Quick Sync only accepts NV12 for that.
export function getEncoderPixelFormat (encoder) {
  return encoder === 'h264_qsv' ? 'nv12' : 'yuv420p'
}

// Encoder-specific options that go right after `-c:v <encoder>`.
export function getEncoderSpeedArgs (encoder) {
  switch (encoder) {
    case SOFTWARE_ENCODER:
      return ['-preset', 'ultrafast']
    case 'h264_videotoolbox':
      // VideoToolbox-only option: fall back to its software path if the GPU is busy.
      return ['-allow_sw', '1']
    case 'h264_qsv':
      // Forced keyframes must be IDR so HLS segments start on a decodable frame.
      return ['-preset', 'veryfast', '-forced_idr', '1']
    case 'h264_amf':
      return ['-quality', 'speed']
    default:
      return []
  }
}

// Arguments for a short test encode that proves the encoder works on this machine.
export function getEncoderProbeArgs (encoder) {
  return [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'nullsrc=s=256x256:d=1',
    '-frames:v', '5',
    '-pix_fmt', getEncoderPixelFormat(encoder),
    '-c:v', encoder,
    '-f', 'null', '-'
  ]
}
