import assert from 'node:assert/strict'

import { buildHlsMasterPlaylist, getDefaultAudioTrack, parseAudioTrack } from '../hls-master-playlist.js'

{
  const streams = [{ disposition: { default: 0 } }, { disposition: { default: 1 } }]
  const absent = new URLSearchParams().get('audioTrack')
  assert.equal(parseAudioTrack(absent), null)
  assert.equal(parseAudioTrack(''), null)
  assert.equal(parseAudioTrack('1.5'), null)
  assert.equal(getDefaultAudioTrack(streams, absent), 1)
  assert.equal(getDefaultAudioTrack(streams, parseAudioTrack('0')), 0)
  assert.equal(getDefaultAudioTrack(streams, parseAudioTrack('9')), 1)
  assert.equal(getDefaultAudioTrack([{}], null), -1)
  const master = buildHlsMasterPlaylist({
    videoUri: 'video.m3u8',
    audioRenditions: [{ uri: 'audio_0.m3u8', language: 'eng' }, { uri: 'audio_1.m3u8', language: 'jpn' }]
  })
  assert.ok(!master.includes('DEFAULT=YES'))
}

{
  const master = buildHlsMasterPlaylist({
    videoUri: 'video.m3u8?file=%2Ftmp%2Fmovie.mkv'
  })

  assert.ok(master.includes('#EXTM3U'))
  assert.ok(master.includes('video.m3u8?file=%2Ftmp%2Fmovie.mkv'))
  assert.ok(!master.includes('#EXT-X-MEDIA:TYPE=AUDIO'))
}

{
  const master = buildHlsMasterPlaylist({
    videoUri: 'video.m3u8?file=%2Ftmp%2Fmovie.mkv',
    audioRenditions: [
      { uri: 'audio_0.m3u8?file=%2Ftmp%2Fmovie.mkv', name: 'English - Stereo', language: 'eng' },
      { uri: 'audio_1.m3u8?file=%2Ftmp%2Fmovie.mkv', name: 'Japanese - Stereo', language: 'jpn', isDefault: true }
    ]
  })

  assert.ok(master.includes('#EXT-X-MEDIA:TYPE=AUDIO'))
  assert.ok(master.includes('LANGUAGE="eng"'))
  assert.ok(master.includes('LANGUAGE="jpn"'))
  assert.ok(master.includes('DEFAULT=YES'))
  // only one default
  assert.equal((master.match(/DEFAULT=YES/g) || []).length, 1)
  assert.ok(master.includes('AUDIO="audio"'))
  assert.ok(master.includes('video.m3u8?file=%2Ftmp%2Fmovie.mkv'))
}

console.log('hls master playlist tests passed')

