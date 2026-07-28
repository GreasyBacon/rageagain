import { load as cheerioLoad } from 'cheerio'
import downloadPage from '../lib/downloadPage'
import { PlaylistTrack } from '../Types'
import { militaryTime } from '../lib/DateHelpers'

/**
 * Extracts the tracklist from playlist page HTML.
 *
 * Page structure is a series of H2 timeslot headings, each followed by a UL of
 * tracks. The first H2 is the "PLAYLIST" page heading and is skipped.
 *
 * Two markup variations exist for a track item:
 *   <strong>ARTIST</strong> <em>Song name</em> (Label)  - song wrapped in <em>
 *   <strong>ARTIST</strong> Song name (Label)           - song is a bare text node
 *
 * The second form is used by the long overnight "ABC TV" playlists.
 */
export const scrapeTracklistHtml = (html: string): PlaylistTrack[] => {
  const $ = cheerioLoad(html)

  const content = $('#content')
  const headers = content.find('h2')

  const timeslots = headers.slice(1)

  return timeslots.toArray().flatMap(s => {
    const $slot = $(s)
    const timeslot = $slot.text().trim()
    const list = $slot.next()

    const tracks = list.children().toArray().map(l => {
      const li = $(l)
      const text = li.text()
      const matches = text.match(/\(([^\(]+)\)$/)
      const label = matches == null ? null : matches[1]

      const artist = li.find('strong').first().text().trim()
      let song = li.find('em').first().text().trim()

      // Recover the song title when it isn't wrapped in <em>: take the item
      // text and strip the artist prefix and the trailing "(Label)".
      if (!song) {
        let remainder = text.trim()

        if (artist && remainder.startsWith(artist))
          remainder = remainder.slice(artist.length)

        if (matches) {
          const labelIndex = remainder.lastIndexOf(matches[0])

          if (labelIndex !== -1)
            remainder = remainder.slice(0, labelIndex)
        }

        song = remainder.trim()
      }

      return {
        artist,
        song,
        label,
        timeslot: militaryTime(timeslot) ?? ''
      }
    })

    // A handful of pages nest their markup such that a timeslot heading is
    // collected as a list item. Those come through with no artist, which no
    // real track ever has.
    return tracks.filter(track => track.artist !== '')
  })
}

export const scrapeTracklist = async (tracklistUrl: string): Promise<PlaylistTrack[]> => {
  const html = await downloadPage(tracklistUrl)

  return scrapeTracklistHtml(html)
}
