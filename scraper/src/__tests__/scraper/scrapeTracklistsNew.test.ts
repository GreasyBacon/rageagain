import fs from 'fs'
import path from 'path'
import { testParser } from "../../lib/ParserTestHelper"
import { scrapeTracklistHtml } from "../../scraper/scrapeTracklistsNew"

const VARIATIONS = [
  // Song title wrapped in <em> - the short "ABC Entertains" playlists
  'tracklist-new-variation-1_thursday-night-30-july-2026-on-abc-entertains',
  // Song title as a bare text node - the long overnight "ABC TV" playlists
  'tracklist-new-variation-2_saturday-night-13-june-2026-on-abc-tv',
]

const readFixture = (fileName: string) =>
  fs.readFileSync(
    path.join(__dirname, `../fixtures/${fileName}.html`),
    'utf8'
  )

describe('scrapeTracklistHtml', () => {
  it.each(VARIATIONS)('correctly scrapes %s', fileName => {
    testParser(fileName, html => scrapeTracklistHtml(html))
  })

  // Guards the regression where the <em>-less markup variation parsed every
  // song as an empty string, silently writing thousands of unusable tracks.
  it.each(VARIATIONS)('extracts an artist and song for every track in %s', fileName => {
    const tracks = scrapeTracklistHtml(readFixture(fileName))

    expect(tracks.length).toBeGreaterThan(0)
    expect(tracks.filter(track => !track.artist || !track.song)).toEqual([])
  })
})
