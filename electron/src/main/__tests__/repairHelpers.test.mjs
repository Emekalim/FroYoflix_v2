import assert from 'node:assert/strict'
import {
  parseHandBrakeProgress,
  serializeRepairState,
  shouldPreserveRepairDir
} from '../repair-helpers.js'

// Progress parsing
assert.deepEqual(
  parseHandBrakeProgress('Encoding: task 1 of 1, 42.75 % (29.85 fps, avg 28.10 fps, ETA 00h03m12s)'),
  { progress: 42.75, speed: '29.85 fps', eta: '00h03m12s' }
)

assert.deepEqual(
  parseHandBrakeProgress('Encoding: task 2 of 3, 100.00 % (60.0 fps)'),
  { progress: 100, speed: '60.0 fps', eta: 'Calculating...' }
)

assert.equal(parseHandBrakeProgress('Muxing: this may take awhile...'), null)
assert.equal(parseHandBrakeProgress(''), null)

// Serialization strips non-IPC fields and applies defaults
const serialized = serializeRepairState({
  id: 'abc123',
  name: 'Movie (2026).mkv',
  progress: NaN,
  status: 'starting',
  process: { kill: () => {} }
})
assert.deepEqual(serialized, {
  id: 'abc123',
  name: 'Movie (2026).mkv',
  progress: 0,
  eta: 'Calculating...',
  speed: '0 fps',
  status: 'starting',
  error: null
})
assert.equal('process' in serialized, false)
assert.equal(serializeRepairState(null), null)

// Cache preservation protects both active repairs and active transcodes
assert.equal(shouldPreserveRepairDir('h1', new Set(['h1']), new Set()), true)
assert.equal(shouldPreserveRepairDir('h2', new Set(), new Set(['h2'])), true)
assert.equal(shouldPreserveRepairDir('h3', new Set(['h1']), new Set(['h2'])), false)

console.log('repair helpers tests passed')
