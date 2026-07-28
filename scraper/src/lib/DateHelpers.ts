/**
 * Formats date as 'yyyy-mm-dd' e.g. '2020-01-01'.
 * @param d Date
 */
export const dateFormat = (d: Date) => {
  const year = d.getFullYear()
  const month = (d.getMonth() + 1).toString().padStart(2, '0')
  const day = (d.getDate()).toString().padStart(2, '0')

  return year + '-' + month + '-' + day
}

/**
 * Parses a 'yyyy-mm-dd' string into a date at LOCAL midnight.
 *
 * `new Date('2024-08-19')` is parsed as UTC midnight, whereas dates derived
 * from playlist slugs and titles are local midnight. Comparing the two silently
 * excludes boundary dates in any timezone ahead of UTC, so date range bounds
 * must be built this way.
 *
 * @param value Date string in 'yyyy-mm-dd' form
 */
export const parseLocalDate = (value: string): Date | null => {
  const parts = value.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)

  if (!parts)
    return null

  const year = +parts[1]
  const month = +parts[2]
  const day = +parts[3]

  const date = new Date(year, month - 1, day, 0, 0, 0, 0)

  // Rejects rolled-over dates such as '2024-02-31'
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day)
    return null

  return date
}

/**
 * Converts AM/PM to 24 hour time.
 * E.g. "2:30 pm" will be converted to "14:30:00"
 * @param time
 * @param date
 */
export const militaryTime = (time: string) => {
  time = time.trim()

  // If time is already in the correct format then return it
  if (/\d+:\d+:\d+/.test(time))
    return time

  const parts = time.match(/(\d+):(\d+)\s?((am|AM)|(pm|PM))/)

  if (!parts)
    return null

  const hours = +parts[1]
  const minutes = +parts[2]
  const period = parts[3].toLowerCase()

  const date = new Date(2020, 1, 1, 0, 0, 0, 0)

  if (hours === 12) {
    if (period === 'am')
      date.setHours(hours - 12, minutes)
    else if (period === 'pm')
      date.setHours(hours, minutes)
  } else {
    if (period === 'am')
      date.setHours(hours, minutes)
    else if (period === 'pm')
      date.setHours(hours + 12, minutes)
  }

  const h = date.getHours().toString().padStart(2, '0')
  const m = date.getMinutes().toString().padStart(2, '0')
  const s = date.getSeconds().toString().padStart(2, '0')

  return `${h}:${m}:${s}`
}