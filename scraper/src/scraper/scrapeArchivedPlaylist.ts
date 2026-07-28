import { load as cheerioLoad } from 'cheerio'
import * as chrono from 'chrono-node'
import { scrapeTracklistHtml } from './scrapeTracklistsNew'
import { PlaylistTrack } from '../Types'

export type ScrapedPlaylistPage = {
  title: string
  special: string | null
  timeslot: string | null
  date: Date | null
  tracks: PlaylistTrack[]
}

/**
 * Strips the parts of a title that confuse date parsing, matching the
 * behaviour of the live scraper.
 * E.g. "Saturday morning 5 July 2025 on ABC TV" -> "saturday 5 july 2025"
 */
const cleanTitle = (title: string) => {
  let str = title.toLowerCase()
    .replace(/ ?night ?/, ' ')
    .replace(/ ?morning ?/, ' ')

  if (str.includes(' on'))
    str = str.substring(0, str.indexOf(' on'))

  return str.trim()
}

/**
 * Resolves the air date from a page title.
 *
 * Some slugs carry no year at all, so `referenceDate` (the Wayback capture
 * date) anchors the parse. Pages are archived close to publication, so this
 * resolves the year correctly for titles that omit it.
 */
export const parseTitleDate = (title: string, referenceDate?: Date): Date | null => {
  const cleaned = cleanTitle(title)

  if (!cleaned)
    return null

  return chrono.parseDate(cleaned, referenceDate) ?? null
}

/**
 * Extracts a complete playlist record from a live playlist page.
 *
 * The regular scraper takes the title, teaser and timeslot from ABC's
 * collection API, which does not cover playlists outside its rolling window.
 * The same values are available on the page itself:
 *
 *   <h1>                     -> "Saturday morning 5 July 2025 on ABC TV"
 *   <meta name="description">-> "Charts, The VAULT, Best New Music Videos, ..."
 *
 * which match the API's `cardTitle` and `description` respectively, so records
 * built this way have the same shape as normally-scraped ones.
 */
export const scrapeArchivedPlaylistHtml = (
  html: string,
  referenceDate?: Date
): ScrapedPlaylistPage => {
  const $ = cheerioLoad(html)

  const title = $('h1').first().text().trim()
  const description = ($('meta[name="description"]').attr('content') ?? '').trim()

  const lowerTitle = title.toLowerCase()

  const timeslot =
    lowerTitle.includes('night') ? 'night' :
    lowerTitle.includes('morning') ? 'morning' : null

  // Same rule as the live scraper: a teaser that is really just a broadcast
  // time range is not a "special".
  const special = !description || /am|pm$/gi.test(description) ? null : description

  return {
    title,
    special,
    timeslot,
    date: title ? parseTitleDate(title, referenceDate) : null,
    tracks: scrapeTracklistHtml(html)
  }
}
