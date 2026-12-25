// A loaded torrent is reserved for the player even after the last piece arrives.
// Keep this transient state separate from durable library/watch records.
// `media` maps infoHash to a resolver result so a download can be listed with
// its movie or show while it stays protected as an incoming item.
export function incomingItems(current, staging, seeding, media = {}) {
  const items = new Map()
  for (const torrent of [current, ...staging, ...seeding]) {
    const infoHash = torrent?.infoHash?.toLowerCase()
    if (!infoHash || items.has(infoHash)) continue
    const streaming = torrent === current && torrent.streaming
    const downloading = torrent.progress < 1 || torrent.incomplete
    if (torrent.seeding && !downloading && torrent !== current) continue
    const resolved = media[infoHash]
    items.set(infoHash, {
      itemId: `incoming:${infoHash}`,
      infoHash,
      canonicalTitle: torrent.name || infoHash,
      mediaType: 'unknown',
      statusSummary: 'incoming',
      streaming: !!streaming,
      downloading: !!downloading,
      progress: torrent.progress,
      preferredFile: null,
      subtitles: [],
      watch: null,
      ...(resolved?.media && {
        canonicalTitle: resolved.media.title?.userPreferred || torrent.name || infoHash,
        releaseName: torrent.name,
        mediaType: resolved.mediaType,
        provider: resolved.provider,
        mediaId: resolved.media.id,
        media: resolved.media,
        season: resolved.season,
        episode: resolved.episode
      })
    })
  }
  return [...items.values()]
}

// Every torrent the client still holds. Their files must not be offered for
// matching, moving or deletion.
export function activeInfoHashes(current, staging, seeding) {
  return new Set([current, ...staging, ...seeding]
    .map(torrent => torrent?.infoHash?.toLowerCase()).filter(Boolean))
}

export function canImportTorrent(torrent) {
  return !!torrent?.infoHash && torrent.progress === 1 && torrent.persisted !== false &&
    !torrent.incomplete && !torrent.missing && !torrent.missing_pieces &&
    !torrent.current && !torrent.streaming && !torrent.staging && !torrent.seeding
}

export function downloadLabel(item) {
  if (item.streaming) return item.downloading ? 'Streaming while downloading' : 'Streaming'
  return item.downloading ? 'Downloading' : 'Incoming'
}
