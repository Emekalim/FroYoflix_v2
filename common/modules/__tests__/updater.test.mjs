import assert from 'node:assert/strict'
import {
  UPDATE_PHASES,
  createDefaultUpdaterState,
  getAutoInstallRemainingSeconds,
  getUpdaterPrimaryAction,
  getUpdaterStatusMessage,
  shouldShowUpdateModal
} from '../updater-helpers.js'

const available = createDefaultUpdaterState({
  phase: UPDATE_PHASES.AVAILABLE,
  targetVersion: '1.2.3',
  canDownload: true
})

assert.equal(getUpdaterPrimaryAction(available).action, 'download')
assert.equal(shouldShowUpdateModal(available), true)

const manualDownload = createDefaultUpdaterState({
  phase: UPDATE_PHASES.AVAILABLE,
  targetVersion: '1.2.3',
  canDownload: true,
  manualDownloadOnly: true
})

assert.equal(getUpdaterPrimaryAction(manualDownload).label, 'Download ZIP')

const deferred = createDefaultUpdaterState({
  phase: UPDATE_PHASES.DEFERRED,
  targetVersion: '1.2.3',
  canInstall: true
})

assert.equal(getUpdaterPrimaryAction(deferred).action, 'install')
assert.equal(shouldShowUpdateModal(deferred), false)

const manualError = createDefaultUpdaterState({
  phase: UPDATE_PHASES.ERROR,
  error: { stage: 'check', manual: true, message: 'network' }
})

assert.equal(shouldShowUpdateModal(manualError), true)

const defaultState = createDefaultUpdaterState()
assert.equal(defaultState.autoInstallSupported, false)
assert.equal(defaultState.autoInstallEnabled, false)
assert.equal(defaultState.autoInstallPending, false)
assert.equal(defaultState.autoInstallDeadline, 0)

const autoInstallCountdown = createDefaultUpdaterState({
  phase: UPDATE_PHASES.DOWNLOADED,
  targetVersion: '1.2.3',
  canInstall: true,
  autoInstallSupported: true,
  autoInstallEnabled: true,
  autoInstallPending: true,
  autoInstallDeadline: 10_000
})

assert.equal(getAutoInstallRemainingSeconds(autoInstallCountdown, 2_200), 8)
assert.equal(getAutoInstallRemainingSeconds(autoInstallCountdown, 11_000), 0)
assert.equal(
  getUpdaterStatusMessage(autoInstallCountdown, 2_200),
  'v1.2.3 is ready. Installing automatically in 8s...'
)

const autoInstallDeferred = createDefaultUpdaterState({
  phase: UPDATE_PHASES.DOWNLOADED,
  targetVersion: '1.2.3',
  canInstall: true,
  autoInstallSupported: true,
  autoInstallEnabled: true,
  autoInstallPending: true,
  autoInstallDeadline: 0
})

assert.equal(getAutoInstallRemainingSeconds(autoInstallDeferred, 2_200), 0)
assert.equal(
  getUpdaterStatusMessage(autoInstallDeferred, 2_200),
  'v1.2.3 is ready. It will install automatically once you leave the player.'
)

console.log('renderer updater tests passed')
