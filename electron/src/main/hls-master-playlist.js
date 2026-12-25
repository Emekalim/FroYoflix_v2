function escapeAttribute(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
}

function truthy(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'yes'
}

export function parseAudioTrack(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value)
  return Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function getDefaultAudioTrack(streams, selectedTrack) {
  selectedTrack = parseAudioTrack(selectedTrack)
  if (selectedTrack != null && selectedTrack < streams.length) return selectedTrack
  const declaredDefault = streams.findIndex(stream => truthy(stream.disposition?.default))
  return declaredDefault >= 0 ? declaredDefault : 0
}

/**
 * Build an HLS master playlist that supports alternate audio renditions.
 *
 * @param {Object} opts
 * @param {string} opts.videoUri - URI to the video media playlist (may include query params).
 * @param {Array<{ uri: string, name: string, language?: string | null, isDefault?: boolean }>} [opts.audioRenditions]
 * @returns {string}
 */
export function buildHlsMasterPlaylist({ videoUri, audioRenditions = [] }) {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3']

  const audios = (audioRenditions || []).filter((a) => a?.uri)
  if (!audios.length) {
    lines.push('#EXT-X-STREAM-INF:BANDWIDTH=8000000,CODECS="avc1.640028,mp4a.40.2"')
    lines.push(String(videoUri))
    return lines.join('\n') + '\n'
  }

  const defaultIndex = (() => {
    const explicit = audios.findIndex((a) => truthy(a.isDefault))
    return explicit >= 0 ? explicit : 0
  })()

  for (let index = 0; index < audios.length; index += 1) {
    const audio = audios[index]
    const isDefault = index === defaultIndex
    const attrs = [
      'TYPE=AUDIO',
      'GROUP-ID="audio"',
      audio.language ? `LANGUAGE="${escapeAttribute(audio.language)}"` : null,
      `NAME="${escapeAttribute(audio.name || audio.language || `Track ${index + 1}`)}"`,
      `DEFAULT=${isDefault ? 'YES' : 'NO'}`,
      'AUTOSELECT=YES',
      `URI="${escapeAttribute(audio.uri)}"`
    ].filter(Boolean)
    lines.push(`#EXT-X-MEDIA:${attrs.join(',')}`)
  }

  lines.push('#EXT-X-STREAM-INF:BANDWIDTH=8000000,CODECS="avc1.640028,mp4a.40.2",AUDIO="audio"')
  lines.push(String(videoUri))
  return lines.join('\n') + '\n'
}
