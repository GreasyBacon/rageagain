import fs from 'fs'
import { promisify } from 'util'
import downloadPageWithRetry from '../lib/downloadPageWithRetry'
import { DATA_INDEX_PATH } from '../Constants'
import { DataIndex } from '../Types'

const readFile = promisify(fs.readFile)

/**
 * Wayback Machine CDX index. Used purely to *enumerate* playlist URLs — the
 * pages themselves are still live on abc.net.au and are fetched from there, so
 * no archived HTML is ever parsed.
 *
 * ABC's own collection API only exposes a rolling window of 250 playlists, and
 * the legacy month-by-month archive endpoint now 404s, so this is the only way
 * to discover playlists published outside that window.
 */
const CDX_URL =
  'https://web.archive.org/cdx/search/cdx' +
  '?url=abc.net.au/rage/playlist*' +
  '&output=text&fl=timestamp,original&collapse=urlkey&filter=statuscode:200&limit=50000'

const MONTH_NAMES = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december'
]

const MONTHS: Record<string, number> = {}

MONTH_NAMES.forEach((name, i) => {
  MONTHS[name] = i + 1
  // ABC slugs use both full and abbreviated month names, e.g.
  // ".../friday-night-1-jan-2021-on-abc-1/13005084"
  MONTHS[name.slice(0, 3)] = i + 1
})

// A handful of slugs contain a typo. Correcting them here is cheaper and more
// predictable than fuzzy-matching every month name.
MONTHS['febrary'] = 2
MONTHS['febuary'] = 2

const MONTH_PATTERN = Object.keys(MONTHS).join('|')

export type ArchivedPlaylistRef = {
  url: string
  /** Air date from the slug, or null when the slug has no usable date. */
  date: Date | null
  /** When the Wayback Machine first captured the page. */
  captureDate: Date
}

/**
 * Normalises a CDX result to the URL form stored in index.json, so that
 * already-scraped playlists can be recognised. CDX returns a mix of
 * "http://www.abc.net.au:80/..." and "https://www.abc.net.au/...".
 */
export const normalizeUrl = (url: string) =>
  url.replace(/^http:\/\//, 'https://')
     .replace(/^https:\/\/abc\.net\.au/, 'https://www.abc.net.au')
     .replace(/:80\//, '/')
     .replace(/\/$/, '')

/**
 * True when the URL is a playlist article rather than an index or promo page.
 *
 * Article slugs are always hyphenated prose ("saturday-morning-5-july-2025-on-abc-tv")
 * followed by a long numeric id. Both guards are needed: without the hyphen
 * check, the old year-index pages such as "/rage/playlist/archive/1998" look
 * like an article with id 1998.
 */
export const isPlaylistArticleUrl = (url: string) =>
  /\/rage\/playlist\/[^\/]*-[^\/]*\/\d{6,}$/.test(normalizeUrl(url))

/**
 * Extracts the air date from a playlist URL slug, so dates are known without
 * fetching anything. Handles the slug forms ABC has used over the years:
 *
 *   saturday-morning-5-july-2025-on-abc-tv   day, full month, year
 *   friday-night-june-21-2024-on-abc-tv      month before day
 *   friday-night-1-jan-2021-on-abc-1         abbreviated month
 *   31st-january-2009-on                     ordinal day suffix
 *
 * Returns null when the slug has no year, which is resolved from the page
 * title instead.
 */
export const parseSlugDate = (url: string): Date | null => {
  const normalized = normalizeUrl(url)

  // day before month, e.g. "5-july-2025" or "31st-january-2009"
  const dayFirst = normalized.match(
    new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?-(${MONTH_PATTERN})-(\\d{4})`)
  )

  // month before day, e.g. "june-21-2024"
  const monthFirst = normalized.match(
    new RegExp(`(${MONTH_PATTERN})-(\\d{1,2})(?:st|nd|rd|th)?-(\\d{4})`)
  )

  const parsed = dayFirst
    ? { day: +dayFirst[1], month: MONTHS[dayFirst[2]], year: +dayFirst[3] }
    : monthFirst
      ? { day: +monthFirst[2], month: MONTHS[monthFirst[1]], year: +monthFirst[3] }
      : null

  if (!parsed || !parsed.month || parsed.day < 1 || parsed.day > 31)
    return null

  const date = new Date(parsed.year, parsed.month - 1, parsed.day, 0, 0, 0, 0)

  // Guards against overflow such as "31-february", which Date would roll over
  if (date.getMonth() !== parsed.month - 1 || date.getDate() !== parsed.day)
    return null

  return date
}

/** Parses a CDX 14-digit timestamp, e.g. "20250706031500". */
export const parseCdxTimestamp = (timestamp: string): Date | null => {
  const parts = timestamp.match(/^(\d{4})(\d{2})(\d{2})/)

  if (!parts)
    return null

  return new Date(+parts[1], +parts[2] - 1, +parts[3], 0, 0, 0, 0)
}

/**
 * Returns playlists present in the Wayback CDX index but missing from
 * index.json, optionally restricted to a date range.
 */
export const findArchivedPlaylists = async (
  from?: Date,
  to?: Date
): Promise<ArchivedPlaylistRef[]> => {
  const index: DataIndex = JSON.parse(await readFile(DATA_INDEX_PATH, 'utf8'))

  if (!index || !index.playlists.length)
    throw new Error('No playlists found in index.json at ' + DATA_INDEX_PATH)

  const known = new Set(index.playlists.map(p => normalizeUrl(p.url ?? '')))

  // A single large request that archive.org intermittently answers with 504,
  // so it gets more attempts and a longer backoff than a page fetch.
  const body = await downloadPageWithRetry(CDX_URL, 5, 5000)

  if (!body.trim())
    throw new Error('Wayback CDX returned an empty response after 5 attempts')

  const lines = body.split('\n').map(l => l.trim()).filter(Boolean)

  console.log(`CDX returned ${lines.length} rows`)

  const seen = new Set<string>()
  const result: ArchivedPlaylistRef[] = []
  let notArticles = 0
  let undatedSlugs = 0

  for (const line of lines) {
    const [timestamp, original] = line.split(/\s+/)

    if (!original || !isPlaylistArticleUrl(original)) {
      notArticles++
      continue
    }

    const url = normalizeUrl(original)

    if (seen.has(url) || known.has(url))
      continue

    const captureDate = parseCdxTimestamp(timestamp ?? '')

    if (!captureDate)
      continue

    const date = parseSlugDate(url)

    if (!date)
      undatedSlugs++

    // Range filtering is applied here only when the slug gave us a date.
    // Undated slugs are always carried through and filtered by the caller
    // once the date has been resolved from the page title.
    if (date && from && date < from)
      continue

    if (date && to && date > to)
      continue

    seen.add(url)
    result.push({ url, date, captureDate })
  }

  console.log(`Ignored ${notArticles} rows that are not playlist articles`)

  if (undatedSlugs)
    console.log(`${undatedSlugs} slugs have no date - will resolve from the page title`)

  // Oldest first, so a partial run still leaves a contiguous archive.
  // Undated entries sort by capture date, which is close enough for ordering.
  const sortKey = (ref: ArchivedPlaylistRef) => (ref.date ?? ref.captureDate).getTime()

  return result.sort((a, b) => sortKey(a) - sortKey(b))
}

export default findArchivedPlaylists
