import { getDefaultAudioTrack, parseAudioTrack } from '../hls-master-playlist.js'

// Segments the receiver needs before playback starts. The playlist keeps
// growing while FFmpeg runs, so the receiver treats it like a live stream and
// needs a few segments past the start position to begin playing.
export const CAST_BUFFER_SECONDS = 18

/**
 * Pick which separate audio rendition (audio_<n>.m3u8) Cast should use.
 *
 * Local playback's video segments already carry the file's default audio track,
 * so for that track (or no choice at all) the segments are served as they are.
 * For any other track, each video segment is remuxed with the matching segment
 * of that track's rendition.
 *
 * @param {Array<object>} audioStreams ffprobe audio streams of the transcode input
 * @param {unknown} selectedAudioTrack audio track index chosen in the player
 * @returns {number | null} rendition index, or null to use the muxed audio
 */
export function getCastAudioRendition (audioStreams, selectedAudioTrack) {
  const selected = parseAudioTrack(selectedAudioTrack)
  if (selected == null || audioStreams.length <= 1 || selected >= audioStreams.length) return null
  const muxed = Math.max(0, getDefaultAudioTrack(audioStreams, null))
  return selected === muxed ? null : selected
}

export function isCastBufferReady (status, startTime = 0) {
  if (status.completed) return true
  const start = Number.isFinite(startTime) && startTime > 0 ? startTime : 0
  return status.segmentCount > 0 && status.playlistDurationSec >= start + CAST_BUFFER_SECONDS
}

/** Paths for remuxing `segment_<k>.ts` with audio rendition `audioIndex`. */
export function getCastAudioSegmentPaths (hlsDirectory, audioIndex, segmentName, join) {
  const match = /^segment_(\d+)\.ts$/.exec(segmentName)
  if (!match || !Number.isSafeInteger(audioIndex) || audioIndex < 0) return null
  const audioName = `audio_${audioIndex}_${match[1]}.ts`
  return {
    videoPath: join(hlsDirectory, segmentName),
    audioName,
    audioPath: join(hlsDirectory, audioName),
    audioPlaylistPath: join(hlsDirectory, `audio_${audioIndex}.m3u8`),
    outputDirectory: join(hlsDirectory, `cast-audio-${audioIndex}`),
    outputPath: join(hlsDirectory, `cast-audio-${audioIndex}`, segmentName)
  }
}

export function getCastAudioRemuxArgs (videoPath, audioPath, outputPath) {
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    // Keep the original timestamps so segments stay continuous on the receiver.
    '-copyts',
    '-i', videoPath,
    '-i', audioPath,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c', 'copy',
    '-muxdelay', '0', '-muxpreload', '0', '-mpegts_copyts', '1',
    '-f', 'mpegts', outputPath
  ]
}
