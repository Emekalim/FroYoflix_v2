import { UPDATE_PHASES } from './state.js'

export function canAutoInstallPlatform({
  platform = process.platform,
  portableExecutableFile = process.env.PORTABLE_EXECUTABLE_FILE
} = {}) {
  return platform === 'win32' && !portableExecutableFile
}

export function shouldAutoInstallOnDownload({
  supported = false,
  enabled = false,
  phase = '',
  canInstall = false,
  installRequested = false,
  cancelledVersion = '',
  targetVersion = ''
} = {}) {
  if (!supported || !enabled || !canInstall || installRequested) return false
  if (phase !== UPDATE_PHASES.DOWNLOADED) return false
  if (targetVersion && targetVersion === cancelledVersion) return false
  return true
}

export function resolveAvailablePhase({ targetVersion, manual = false, skippedVersion = '', deferredVersion = '' }) {
  if (!manual && targetVersion && targetVersion === skippedVersion) return UPDATE_PHASES.SKIPPED
  if (!manual && targetVersion && targetVersion === deferredVersion) return UPDATE_PHASES.DEFERRED
  return UPDATE_PHASES.AVAILABLE
}

export function resurfaceDismissedState(state) {
  return state?.canInstall ? UPDATE_PHASES.DOWNLOADED : UPDATE_PHASES.AVAILABLE
}
