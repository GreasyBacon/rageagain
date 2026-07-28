import downloadPage from "../../lib/downloadPage"
import { downloadPageWithRetry } from "../../lib/downloadPageWithRetry"

jest.mock('../../lib/downloadPage')

const mockDownloadPage = downloadPage as jest.MockedFunction<typeof downloadPage>

describe('downloadPageWithRetry', () => {
  beforeEach(() => {
    mockDownloadPage.mockReset()
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('returns immediately on success without retrying', async () => {
    mockDownloadPage.mockResolvedValue('<html>ok</html>')

    await expect(downloadPageWithRetry('https://example.test')).resolves.toBe('<html>ok</html>')
    expect(mockDownloadPage).toHaveBeenCalledTimes(1)
  })

  it('retries an empty response and returns the first success', async () => {
    mockDownloadPage
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce('<html>ok</html>')

    await expect(downloadPageWithRetry('https://example.test', 3, 1)).resolves.toBe('<html>ok</html>')
    expect(mockDownloadPage).toHaveBeenCalledTimes(3)
  })

  it('gives up after the configured number of attempts', async () => {
    mockDownloadPage.mockResolvedValue('')

    await expect(downloadPageWithRetry('https://example.test', 4, 1)).resolves.toBe('')
    expect(mockDownloadPage).toHaveBeenCalledTimes(4)
  })

  it('treats a whitespace-only response as a failure', async () => {
    mockDownloadPage
      .mockResolvedValueOnce('   \n  ')
      .mockResolvedValueOnce('<html>ok</html>')

    await expect(downloadPageWithRetry('https://example.test', 2, 1)).resolves.toBe('<html>ok</html>')
    expect(mockDownloadPage).toHaveBeenCalledTimes(2)
  })
})
