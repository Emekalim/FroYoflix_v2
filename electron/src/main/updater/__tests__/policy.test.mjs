import assert from 'node:assert/strict'
import {
  canAutoInstallPlatform,
  resolveAvailablePhase,
  resurfaceDismissedState,
  shouldAutoInstallOnDownload
} from '../policy.js'
import { UPDATE_PHASES } from '../state.js'

assert.equal(
  resolveAvailablePhase({
    targetVersion: '1.2.3',
    manual: false,
    skippedVersion: '1.2.3',
    deferredVersion: ''
  }),
  UPDATE_PHASES.SKIPPED
)

assert.equal(
  resolveAvailablePhase({
    targetVersion: '1.2.3',
    manual: false,
    skippedVersion: '',
    deferredVersion: '1.2.3'
  }),
  UPDATE_PHASES.DEFERRED
)

assert.equal(
  resolveAvailablePhase({
    targetVersion: '1.2.3',
    manual: true,
    skippedVersion: '1.2.3',
    deferredVersion: '1.2.3'
  }),
  UPDATE_PHASES.AVAILABLE
)

assert.equal(
  resurfaceDismissedState({ canInstall: false }),
  UPDATE_PHASES.AVAILABLE
)

assert.equal(
  resurfaceDismissedState({ canInstall: true }),
  UPDATE_PHASES.DOWNLOADED
)

assert.equal(
  canAutoInstallPlatform({ platform: 'win32', portableExecutableFile: '' }),
  true
)

assert.equal(
  canAutoInstallPlatform({ platform: 'win32', portableExecutableFile: 'C:\\FroYo-portable.exe' }),
  false
)

assert.equal(
  canAutoInstallPlatform({ platform: 'darwin', portableExecutableFile: '' }),
  false
)

assert.equal(
  shouldAutoInstallOnDownload({
    supported: true,
    enabled: true,
    phase: UPDATE_PHASES.DOWNLOADED,
    canInstall: true,
    installRequested: false,
    cancelledVersion: '',
    targetVersion: '1.2.3'
  }),
  true
)

assert.equal(
  shouldAutoInstallOnDownload({
    supported: true,
    enabled: false,
    phase: UPDATE_PHASES.DOWNLOADED,
    canInstall: true,
    installRequested: false,
    cancelledVersion: '',
    targetVersion: '1.2.3'
  }),
  false
)

assert.equal(
  shouldAutoInstallOnDownload({
    supported: true,
    enabled: true,
    phase: UPDATE_PHASES.DOWNLOADED,
    canInstall: true,
    installRequested: false,
    cancelledVersion: '1.2.3',
    targetVersion: '1.2.3'
  }),
  false
)

assert.equal(
  shouldAutoInstallOnDownload({
    supported: true,
    enabled: true,
    phase: UPDATE_PHASES.DOWNLOADED,
    canInstall: true,
    installRequested: false,
    cancelledVersion: '1.2.2',
    targetVersion: '1.2.3'
  }),
  true
)

assert.equal(
  shouldAutoInstallOnDownload({
    supported: true,
    enabled: true,
    phase: UPDATE_PHASES.AVAILABLE,
    canInstall: false,
    installRequested: false,
    cancelledVersion: '',
    targetVersion: '1.2.3'
  }),
  false
)

console.log('electron updater policy tests passed')
