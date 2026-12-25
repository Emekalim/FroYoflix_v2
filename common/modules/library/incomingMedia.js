import { writable } from 'simple-store-svelte'
import { resolveDumpVideo } from '@/modules/library/dumpResolver.js'

// Torrent metadata for downloads that cannot be imported yet. This lets an
// active download appear under Movies or Shows without moving its files or
// writing a durable library record. Keyed by lowercase infoHash; null means
// the name has no unique catalog match.
export const incomingMedia = writable({})

const requested = new Set()
const videoExtension = /\.(?:mkv|mp4|avi|mov|wmv|webm|m4v|mpe?g|ts)$/i

export function resolveIncomingMedia(torrents) {
  for (const torrent of torrents) {
    const infoHash = torrent?.infoHash?.toLowerCase()
    if (!infoHash || !torrent.name || requested.has(infoHash)) continue
    requested.add(infoHash)
    lookup(torrent.name)
      .then(result => incomingMedia.update(map => ({ ...map, [infoHash]: result })))
      .catch(error => {
        // Allow the next store update to try again after a provider outage.
        requested.delete(infoHash)
        console.warn('[Library] Could not resolve download metadata', torrent.name, error)
      })
  }
}

async function lookup(name) {
  const { getProvider } = await import('@/modules/providers/index.js')
  // The dump resolver strips a file extension. Folder names such as
  // "Title (2026) [YTS.BZ]" need a placeholder so their tail is not cut.
  const fileName = videoExtension.test(name) ? name : name + '.mkv'
  return resolveDumpVideo({ path: fileName, name: fileName }, getProvider('tmdb'))
}
