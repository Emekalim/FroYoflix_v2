function fallbackRows({ media, episodeCount, seasonFilter = 1, localAvailability }) {
  if (media.format === 'MOVIE' && !(media.episodes > 1 || episodeCount > 1)) {
    const { title, startDate } = media
    const date = startDate?.day && startDate.month && startDate.year
      ? new Date(startDate.year, startDate.month - 1, startDate.day)
      : media.releaseDate
    return [{
      episode: 1,
      title: title?.userPreferred || title?.english || title?.romaji || media.name || (typeof title === 'string' ? title : 'Movie'),
      length: media.duration || media.runtime,
      image: media.bannerImage || media.coverImage?.large || media.posterImage,
      summary: media.description?.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').trim(),
      airdate: date
    }]
  }

  // TMDB's total covers all seasons. Never treat it as a season's episode count.
  const available = localAvailability?.[seasonFilter]?.availableEpisodes || []
  const count = Math.max(media.source === 'TMDB' ? 0 : episodeCount || 0, ...available)
  return Array.from({ length: count }, (_, index) => ({
    episode: index + 1, seasonNumber: seasonFilter, length: media.duration
  }))
}

// The desktop and mobile views share a single publication. A slow provider can
// enrich it later, but must never replace rows belonging to a different title.
export function loadEpisodeDetails(options, fetchRows, publish) {
  const fallback = fallbackRows(options)
  const movie = options.media.format === 'MOVIE'
  const initial = movie || options.localAvailability ? fallback : null
  publish(initial)
  let active = true
  const timer = initial ? null : setTimeout(() => publish(fallback), 8000)
  function finish(rows) {
    clearTimeout(timer)
    if (!active) return
    if (rows?.length) publish(rows)
    else if (!initial) publish(fallback)
  }
  fetchRows(options).then(finish, () => finish(null))
  return () => {
    active = false
    clearTimeout(timer)
  }
}
