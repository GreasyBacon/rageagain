import fs from 'fs'
import path from 'path'
import { dateFormat } from "../../lib/DateHelpers"
import { parseTitleDate, scrapeArchivedPlaylistHtml } from "../../scraper/scrapeArchivedPlaylist"

const FIXTURE = 'tracklist-new-variation-2_saturday-night-13-june-2026-on-abc-tv'

const readFixture = (fileName: string) =>
  fs.readFileSync(path.join(__dirname, `../fixtures/${fileName}.html`), 'utf8')

describe('scrapeArchivedPlaylistHtml', () => {
  it('extracts the same fields the collection API would supply', () => {
    const page = scrapeArchivedPlaylistHtml(readFixture(FIXTURE))

    // The fixture is a trimmed #content subtree, so page-level <h1>/<meta> are
    // absent - what matters here is that the tracks still come through and the
    // metadata fields degrade to safe values rather than throwing.
    expect(page.tracks.length).toBeGreaterThan(0)
    expect(page.tracks.filter(t => !t.artist || !t.song)).toEqual([])
    expect(page.special).toBeNull()
  })

  it('derives title, special and timeslot from page metadata', () => {
    const html = `
      <html>
        <head><meta name="description" content="Charts, The VAULT, Best New Music Videos&#10; "></head>
        <body>
          <h1>Saturday morning 5 July 2025 on ABC TV</h1>
          <div id="content">
            <h2>PLAYLIST</h2>
            <h2>6:00am</h2>
            <ul><li><span></span><strong>LEWIS CAPALDI</strong> <em>Survive</em> (Vertigo)</li></ul>
          </div>
        </body>
      </html>`

    const page = scrapeArchivedPlaylistHtml(html)

    expect(page.title).toBe('Saturday morning 5 July 2025 on ABC TV')
    expect(page.timeslot).toBe('morning')
    expect(page.special).toBe('Charts, The VAULT, Best New Music Videos')
    expect(dateFormat(page.date!)).toBe('2025-07-05')
    expect(page.tracks).toEqual([
      { artist: 'LEWIS CAPALDI', song: 'Survive', label: 'Vertigo', timeslot: '06:00:00' }
    ])
  })

  describe('parseTitleDate', () => {
    it('resolves a date from a title that includes the year', () => {
      expect(dateFormat(parseTitleDate('Saturday morning 5 July 2025 on ABC TV')!))
        .toBe('2025-07-05')
      expect(dateFormat(parseTitleDate('Friday night 1 August 2025 on ABC Entertains')!))
        .toBe('2025-08-01')
    })

    it('uses the reference date to resolve a title with no year', () => {
      // This is the case slugs like "friday-night-22-december-on-abc-tv" hit:
      // the Wayback capture date supplies the missing year.
      expect(dateFormat(parseTitleDate('Friday night 22 December on ABC TV', new Date(2023, 11, 26))!))
        .toBe('2023-12-22')
      expect(dateFormat(parseTitleDate('Saturday morning 17 June on ABC TV', new Date(2023, 5, 20))!))
        .toBe('2023-06-17')
    })

    it('returns null when there is no date to find', () => {
      expect(parseTitleDate('')).toBeNull()
      expect(parseTitleDate('rage playlist')).toBeNull()
    })
  })

  it('treats a broadcast time range as a timeslot, not a special', () => {
    const html = `
      <html>
        <head><meta name="description" content="11:30pm - 6:00am"></head>
        <body><h1>Friday night 1 August 2025 on ABC TV</h1><div id="content"></div></body>
      </html>`

    const page = scrapeArchivedPlaylistHtml(html)

    expect(page.special).toBeNull()
    expect(page.timeslot).toBe('night')
  })
})
