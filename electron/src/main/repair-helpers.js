const PROGRESS_REGEX = /Encoding: task \d+ of \d+, (\d+(?:\.\d+)?) % \(([\d.]+ fps).*?(?:ETA ([^)]+))?\)/

export function parseHandBrakeProgress(line) {
  const match = String(line || '').match(PROGRESS_REGEX)
  if (!match) return null
  return {
    progress: parseFloat(match[1]),
    speed: match[2],
    eta: match[3]?.trim() || 'Calculating...'
  }
}

export function serializeRepairState(state) {
  if (!state) return null
  return {
    id: state.id,
    name: state.name,
    progress: Number.isFinite(state.progress) ? state.progress : 0,
    eta: state.eta || 'Calculating...',
    speed: state.speed || '0 fps',
    status: state.status || 'queued',
    error: state.error || null
  }
}

export function shouldPreserveRepairDir(hash, activeRepairHashes, activeTranscodeHashes) {
  return !!(activeRepairHashes?.has(hash) || activeTranscodeHashes?.has(hash))
}
