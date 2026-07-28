import { reindex } from '../indexer'
import { generateTop200 } from '../top200'
import { findArchivedPlaylists } from '../scraper/findArchivedPlaylists'
import { scrapeArchivedPlaylistHtml } from '../scraper/scrapeArchivedPlaylist'
import downloadPageWithRetry from '../lib/downloadPageWithRetry'
import writePlaylistFile from '../lib/writePlaylistFile'
import { dateFormat, parseLocalDate } from '../lib/DateHelpers'

/**
 * One-off backfill for playlists that ABC no longer links from any index.
 *
 * This is deliberately NOT part of the scheduled scrape - it exists to close
 * the 2024-08 to 2026-03 hole left by the data pipeline being broken, and to
 * be re-runnable if another hole ever opens up.
 *
 * Usage:
 *   npm run backfill
 *   npm run backfill -- --from=2024-08-19 --to=2026-03-05
 *   npm run backfill -- --dry-run
 */

const parseArgs = () => {
  const args = process.argv.slice(2)
  const get = (name: string) =>
    args.find(a => a.startsWith(`--${name}=`))?.split('=')[1]

  const parseDate = (value: string | undefined, label: string) => {
    if (!value)
      return undefined

    // Must be local midnight to match the dates parsed from slugs and titles
    const date = parseLocalDate(value)

    if (!date)
      throw new Error(`Invalid --${label} date: "${value}" (expected yyyy-mm-dd)`)

    return date
  }

  return {
    from: parseDate(get('from'), 'from'),
    to: parseDate(get('to'), 'to'),
    dryRun: args.includes('--dry-run'),
    includeCoveredDates: args.includes('--include-covered-dates')
  }
}

const backfill = async () => {
  const { from, to, dryRun, includeCoveredDates } = parseArgs()

  console.log('Backfill started' + (dryRun ? ' (dry run)' : ''))

  if (from || to)
    console.log(`Date range: ${from ? dateFormat(from) : 'any'} -> ${to ? dateFormat(to) : 'any'}`)

  // Make sure index.json reflects what is actually on disk before diffing
  const index = await reindex()

  /**
   * Dates that already have at least one playlist, captured BEFORE the run so
   * that it does not shift as files are written.
   *
   * ABC has re-published many pre-2010 playlists as modern articles, so the
   * same broadcast exists under both a legacy "/rage/playlist/archive/..." URL
   * and a modern "/<slug>/<id>" one. Deduping on URL alone does not catch
   * those, and deduping on date+timeslot would be wrong too - a single night
   * legitimately has separate ABC TV and ABC Entertains playlists.
   *
   * Skipping dates that are already covered is the conservative choice: the
   * backfill exists to fill holes, not to add playlists to covered dates.
   * Because this set is a snapshot, several playlists for the same *new* date
   * are all still written within one run.
   */
  const coveredDates = new Set(index.playlists.map(p => p.date))

  const candidates = await findArchivedPlaylists(from, to)

  console.log(`Found ${candidates.length} playlists missing from the index`)

  if (!includeCoveredDates)
    console.log(`${coveredDates.size} dates already have data and will be skipped`)

  if (dryRun) {
    let shown = 0

    candidates.forEach(c => {
      if (!includeCoveredDates && c.date && coveredDates.has(dateFormat(c.date)))
        return

      // Undated slugs only get a date once the page title is read, so show the
      // capture date as an approximation here.
      const when = c.date
        ? dateFormat(c.date)
        : `~${dateFormat(c.captureDate)}?`

      console.log(`  ${when.padEnd(12)} ${c.url}`)
      shown++
    })

    console.log(`Dry run - ${shown} would be written, nothing written`)
    return
  }

  if (!candidates.length)
    return

  let written = 0
  const skipped: string[] = []
  const failed: string[] = []
  const unresolved: string[] = []
  const outOfRange: string[] = []
  const alreadyCovered: string[] = []

  for (const [i, candidate] of candidates.entries()) {
    const position = `[${i + 1}/${candidates.length}]`

    // When the slug supplied a date we can discard the candidate without
    // fetching anything. ABC's pre-2010 re-publications make up several hundred
    // of these, so checking first avoids as many pointless requests.
    if (candidate.date && !includeCoveredDates && coveredDates.has(dateFormat(candidate.date))) {
      alreadyCovered.push(candidate.url)
      continue
    }

    try {
      // Fetched from the live site, not from the Wayback snapshot. Retried so a
      // transient failure does not silently leave a hole in the archive.
      const html = await downloadPageWithRetry(candidate.url)

      if (!html.trim()) {
        console.warn(`${position} No page content: ${candidate.url}`)
        skipped.push(candidate.url)
        continue
      }

      const page = scrapeArchivedPlaylistHtml(html, candidate.captureDate)

      // Slugs without a date fall back to the page title, anchored to the
      // Wayback capture date for titles that omit the year.
      const date = candidate.date ?? page.date

      if (!date) {
        console.warn(`${position} Could not resolve a date: ${candidate.url} ("${page.title}")`)
        unresolved.push(candidate.url)
        continue
      }

      // Undated candidates bypass the range filter in findArchivedPlaylists,
      // so apply it here now that the date is known.
      if ((from && date < from) || (to && date > to)) {
        outOfRange.push(candidate.url)
        continue
      }

      // Repeated for undated candidates, whose date is only known now
      if (!includeCoveredDates && coveredDates.has(dateFormat(date))) {
        alreadyCovered.push(candidate.url)
        continue
      }

      if (!page.tracks.length) {
        console.warn(`${position} No tracks found: ${candidate.url}`)
        skipped.push(candidate.url)
        continue
      }

      await writePlaylistFile(date, {
        title: page.title,
        special: page.special,
        timeslot: page.timeslot,
        date: dateFormat(date),
        url: candidate.url,
        tracks: page.tracks
      })

      written++
      console.log(`${position} ${dateFormat(date)} - ${page.tracks.length} tracks`)
    } catch (e) {
      console.error(`${position} Failed: ${candidate.url} - ${e}`)
      failed.push(candidate.url)
    }
  }

  await reindex()

  // Track counts have changed, so the cached top 200 is now stale
  if (written) {
    console.log('Regenerating top 200...')
    await generateTop200()
  }

  console.log('')
  console.log(
    `Backfill finished. Written: ${written}, skipped: ${skipped.length}, ` +
    `date already covered: ${alreadyCovered.length}, ` +
    `unresolved dates: ${unresolved.length}, out of range: ${outOfRange.length}, ` +
    `failed: ${failed.length}`
  )

  const report = (label: string, urls: string[]) => {
    if (!urls.length)
      return

    console.log(label)
    urls.forEach(url => console.log('  ' + url))
  }

  report('Skipped (no content or no tracks):', skipped)
  report('Unresolved date (needs manual review):', unresolved)
  report('Failed:', failed)
}

backfill().catch(e => {
  console.error(e)
  process.exit(1)
})
