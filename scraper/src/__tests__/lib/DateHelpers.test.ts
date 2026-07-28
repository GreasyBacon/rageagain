import { dateFormat, militaryTime, parseLocalDate } from "../../lib/DateHelpers"

describe('parseLocalDate', () => {
  it('parses to local midnight, not UTC midnight', () => {
    const date = parseLocalDate('2024-08-19')!

    expect(date.getFullYear()).toBe(2024)
    expect(date.getMonth()).toBe(7)
    expect(date.getDate()).toBe(19)
    expect(date.getHours()).toBe(0)
  })

  it('compares equal to a date built the way slugs are parsed', () => {
    // Guards the bug where `new Date('2024-08-19')` (UTC) was compared against
    // slug dates (local), silently dropping playlists on the boundary date.
    expect(parseLocalDate('2024-08-19')!.getTime())
      .toBe(new Date(2024, 7, 19, 0, 0, 0, 0).getTime())
  })

  it('round-trips through dateFormat', () => {
    expect(dateFormat(parseLocalDate('2026-03-05')!)).toBe('2026-03-05')
  })

  it('rejects malformed and impossible dates', () => {
    expect(parseLocalDate('')).toBeNull()
    expect(parseLocalDate('19-08-2024')).toBeNull()
    expect(parseLocalDate('2024-02-31')).toBeNull()
    expect(parseLocalDate('2024-13-01')).toBeNull()
  })
})

describe('dateFormat', () => {
  it('correctly formats date', () => {
    expect(dateFormat(new Date(2020, 0, 1))).toBe('2020-01-01')
    expect(dateFormat(new Date(2020, 11, 15))).toBe('2020-12-15')
  })
})

describe('militaryTime', () => {
  it('correctly formats time', () => {
    expect(militaryTime('2:30 pm')).toBe('14:30:00')
    expect(militaryTime('2:30 PM')).toBe('14:30:00')
    expect(militaryTime('2:30PM')).toBe('14:30:00')
    expect(militaryTime('12:00 am')).toBe('00:00:00')
    expect(militaryTime('12:00 pm')).toBe('12:00:00')
    expect(militaryTime('1:00 am')).toBe('01:00:00')
  })
})