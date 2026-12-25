// The inbox may contain trailers, samples and release-group adverts next to a movie.
export function isExtraVideo(file) {
  return /(?:^|[^a-z0-9])(?:samples?|trailers?)(?:[^a-z0-9]|$)/i.test(file.path.split(/[\\/]/).slice(-2).join('/')) ||
    /^(?:rarbg\.com|etrg)\./i.test(file.name)
}

const numerals = 'i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx'.split(' ')
const numbers = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ')

function titleKey(title) {
  return (title || '').toLowerCase().normalize('NFKD').replace(/&/g, 'and')
    .replace(/\b(?:the|a|an)\b/g, '')
    .replace(/\b[a-z]+\b/g, word => {
      const index = Math.max(numbers.indexOf(word), numerals.indexOf(word))
      return index < 0 ? word : String(index + 1)
    }).replace(/[^\p{L}\p{N}]+/gu, '')
}

function parseName(text) {
  const name = text.replace(/[._]/g, ' ').trim()
  const episode = name.match(/\bS(\d{1,2})E(\d{1,3})(?:-?E(\d{1,3}))?\b/i)
  const year = [...name.matchAll(/\b(?:19|20)\d{2}\b/g)].find(match => match.index > 0)
  const quality = name.match(/\b(?:480p|720p|1080p|2160p|[bh]d?rip|bluray|web-?dl|dvdrip|xvid|[xh]26[45])\b/i)
  const marker = [episode, year, quality].filter(Boolean).sort((a, b) => a.index - b.index)[0]
  const title = name.slice(0, marker?.index).replace(/\[.*?\]/g, '')
    .trim().replace(/[\s([._-]+$/, '')
    .replace(/\b(?:unrated|extended|ext|\d+th anniversary edition)\s*$/i, '')
    .replace(/[\s([._-]+$/, '').trim()
  return { title, year: marker && marker === year ? Number(year[0]) : undefined, episode }
}

// Releases sometimes include a franchise name or installment number that
// the catalog omits. Only accept those variations with a matching year.
function matchesTitle(title, candidate, year) {
  const key = titleKey(candidate)
  if (key === titleKey(title)) return true
  if (!year || !key) return false
  const simplified = title.replace(/\bepisode\s+(?:[ivx]+|[0-9]+)\b/i, '')
    .replace(/\bpart\s+(?:1|i)$/i, '')
    .replace(/\s+\d{1,2}\s+(?=\D)/, ' ')
  if (titleKey(simplified) === key || titleKey(simplified) === titleKey(candidate.replace(/\band\b/i, ''))) return true
  // Require at least three whole words, including a distinctive subtitle.
  const words = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
  const suffix = (long, short) => words(short).length >= 3 && titleKey(short).length >= 10 &&
    words(long).join(' ').endsWith(' ' + words(short).join(' '))
  return suffix(title, candidate) || suffix(candidate, title)
}

// Require a unique title match. A weak provider guess must never rename a real file.
export async function resolveDumpVideo(file, provider) {
  const folder = file.path.split(/[\\/]/).at(-2)
  const source = parseName(file.name.replace(/\.[^.]+$/, ''))
  const parent = parseName(folder || '')
  const hints = [source]
  if (parent.year && !source.episode && !parent.episode &&
      (!source.year || (parent.year === source.year && titleKey(parent.title) !== titleKey(source.title)))) hints.push(parent)
  for (const { title, year, episode } of hints) {
    if (!titleKey(title)) continue
    const mediaType = episode ? 'tv' : 'movie'
    const results = await provider.search(title, { type: mediaType, year })
    const matches = results.filter(media => matchesTitle(title, media.title?.userPreferred, year) &&
      (!year || Number(media.releaseDate?.slice(0, 4)) === year))
    if (matches.length !== 1) continue
    const media = matches[0]
    return {
      provider: 'tmdb', mediaType, media: { ...media, year: year || Number(media.releaseDate?.slice(0, 4)) || null },
      season: episode ? Number(episode[1]) : null,
      episode: episode ? Number(episode[2]) : null,
      ...(episode?.[3] && { parseObject: { episodeRange: { first: Number(episode[2]), last: Number(episode[3]) } } })
    }
  }
  return null
}
