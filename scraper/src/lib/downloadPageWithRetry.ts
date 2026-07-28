import downloadPage from './downloadPage'

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Downloads a page, retrying on an empty response.
 *
 * `downloadPage` returns an empty string for any failure, so a transient error
 * is indistinguishable from a genuinely empty page. Retrying is worth it in
 * both cases the scraper cares about:
 *
 * - The Wayback CDX index is a large single request that intermittently returns
 *   504, which would otherwise abort an entire backfill run.
 * - A one-off failure on an individual playlist page would otherwise be
 *   silently skipped, leaving a hole in the archive.
 *
 * @param url URL to download
 * @param attempts Total attempts, including the first
 * @param backoffMs Base delay, multiplied by the attempt number
 */
export const downloadPageWithRetry = async (
  url: string,
  attempts: number = 3,
  backoffMs: number = 2000
): Promise<string> => {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const body = await downloadPage(url)

    if (body.trim())
      return body

    if (attempt < attempts) {
      const wait = backoffMs * attempt
      console.warn(`Empty response (attempt ${attempt}/${attempts}), retrying in ${wait}ms`)
      await delay(wait)
    }
  }

  return ''
}

export default downloadPageWithRetry
