import { dateFormat } from "../../lib/DateHelpers"
import {
  isPlaylistArticleUrl,
  normalizeUrl,
  parseCdxTimestamp,
  parseSlugDate
} from "../../scraper/findArchivedPlaylists"

describe('normalizeUrl', () => {
  it('normalises the URL forms CDX returns to the form stored in index.json', () => {
    const expected = 'https://www.abc.net.au/rage/playlist/friday-night-1-august-2025-on-abc-tv/105601158'

    expect(normalizeUrl('http://www.abc.net.au:80/rage/playlist/friday-night-1-august-2025-on-abc-tv/105601158'))
      .toBe(expected)
    expect(normalizeUrl('http://www.abc.net.au/rage/playlist/friday-night-1-august-2025-on-abc-tv/105601158'))
      .toBe(expected)
    expect(normalizeUrl('https://abc.net.au/rage/playlist/friday-night-1-august-2025-on-abc-tv/105601158'))
      .toBe(expected)
    expect(normalizeUrl(expected + '/'))
      .toBe(expected)
  })
})

describe('isPlaylistArticleUrl', () => {
  it('accepts dated playlist articles', () => {
    expect(isPlaylistArticleUrl('https://www.abc.net.au/rage/playlist/saturday-morning-5-july-2025-on-abc-tv/105496758'))
      .toBe(true)
    // No year in the slug, but still a playlist article
    expect(isPlaylistArticleUrl('https://www.abc.net.au/rage/playlist/saturday-morning-17-june-on-abc-tv/102490168'))
      .toBe(true)
  })

  it('rejects index, pagination and non-playlist pages', () => {
    const rejected = [
      'https://www.abc.net.au/rage/playlist/',
      'https://www.abc.net.au/rage/playlist',
      'https://www.abc.net.au/rage/playlist/archive/1998',
      'https://www.abc.net.au/rage/playlist/saturday-morning-5-july-2025-on-abc-tv',
      'https://www.abc.net.au/rage/guest/promo-budjerah-guest-programs-rage/106941876',
    ]

    rejected.forEach(url => expect(isPlaylistArticleUrl(url)).toBe(false))
  })
})

describe('parseSlugDate', () => {
  it('parses day-before-month slugs', () => {
    expect(dateFormat(parseSlugDate('https://www.abc.net.au/rage/playlist/saturday-morning-5-july-2025-on-abc-tv/105496758')!))
      .toBe('2025-07-05')
    expect(dateFormat(parseSlugDate('https://www.abc.net.au/rage/playlist/31st-january-2009-on/9650123')!))
      .toBe('2009-01-31')
  })

  it('parses month-before-day slugs', () => {
    expect(dateFormat(parseSlugDate('https://www.abc.net.au/rage/playlist/friday-night-june-21-2024-on-abc-tv/104008836')!))
      .toBe('2024-06-21')
    expect(dateFormat(parseSlugDate('https://www.abc.net.au/rage/playlist/monday-night-december-17-2018-on-abc3/10628414')!))
      .toBe('2018-12-17')
  })

  it('parses abbreviated month names', () => {
    expect(dateFormat(parseSlugDate('https://www.abc.net.au/rage/playlist/friday-night-1-jan-2021-on-abc-1/13005084')!))
      .toBe('2021-01-01')
  })

  it('parses known month-name typos', () => {
    expect(dateFormat(parseSlugDate('https://www.abc.net.au/rage/playlist/monday-night-14-febrary-2022-on-abc-tv/13751060')!))
      .toBe('2022-02-14')
  })

  it('returns null when the slug has no year', () => {
    expect(parseSlugDate('https://www.abc.net.au/rage/playlist/saturday-morning-17-june-on-abc-tv/102490168'))
      .toBeNull()
    expect(parseSlugDate('https://www.abc.net.au/rage/playlist/friday-night-22-december-on-abc-tv/103241478'))
      .toBeNull()
  })

  it('rejects impossible dates rather than letting Date roll them over', () => {
    expect(parseSlugDate('https://www.abc.net.au/rage/playlist/night-31-february-2020-on-abc/123'))
      .toBeNull()
    expect(parseSlugDate('https://www.abc.net.au/rage/playlist/night-0-march-2020-on-abc/123'))
      .toBeNull()
  })
})

describe('parseCdxTimestamp', () => {
  it('parses a 14-digit CDX timestamp', () => {
    expect(dateFormat(parseCdxTimestamp('20250706031500')!)).toBe('2025-07-06')
  })

  it('returns null for junk', () => {
    expect(parseCdxTimestamp('')).toBeNull()
    expect(parseCdxTimestamp('original')).toBeNull()
  })
})
