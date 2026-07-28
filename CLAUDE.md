# RageAgain — repo notes

Reference doc for working in this repo. Written 2026-07-28 from a full read of the source.

## What it is

Rage (ABC TV music video show) publishes episode playlists online. RageAgain replays those
playlists as YouTube videos, so you can watch a rage episode from any date since 1998.
Live at rageagain.com. Licence: AGPL-3.0. Original author: Patrick Galbraith.

## Architecture in one line

`scraper` (GitHub Action, cron) → writes JSON to `data/` in git → `api` (Cloudflare Worker)
proxies `data/` from raw.githubusercontent.com + searches YouTube → `web` (static Parcel site)
plays videos in a YouTube iframe.

There is no database and no backend server. Git is the datastore.

```
ABC website ──scrape──> data/*.json (committed to master)
                              │
                              ├─ raw.githubusercontent.com
                              │        │
                              │        ▼
web (browser) ──HTTP──> api worker ──> KV cache (GITHUB_DATA, 24h TTL)
      │                     │
      │                     └─ YouTube search scrape ──> KV cache (YOUTUBE_REQUESTS, no TTL)
      ▼
YouTube iframe player
```

## Directory map

| Dir | Purpose | Runtime |
|---|---|---|
| `data/` | 4,574 playlist JSON files + `index.json` + `top200.json`, ~61 MB | committed data |
| `scraper/` | TypeScript scraper, indexer, top-200 generator | Node, GitHub Actions |
| `api/` | Cloudflare Worker: `/api/musicvideosearch`, `/api/data/*` | Workers (service-worker style) |
| `web/` | Static site, TypeScript + jQuery + Bootstrap 2, built with Parcel 2 | browser |
| `scripts/db-migrator/` | One-shot MySQL → JSON migration (historical, not used) | Node |
| `.github/workflows/` | 3 workflows: update-data (cron), scraper-tests, api-tests | GitHub Actions |

## data/

Layout: `data/<YYYY>/<MM>/<DD>[_<timeslot>][_<n>].json`
e.g. `data/2024/08/01_night.json`. Timeslot is `night` or `morning`; `_2`, `_3` suffixes
disambiguate multiple playlists on the same date+timeslot (see `writePlaylistFile.ts`).

Playlist file shape:
```json
{
  "title": "Thursday night 1 August 2024 on ABC Entertains",
  "special": "Charts",
  "timeslot": "night",
  "date": "2024-08-01",
  "url": "https://www.abc.net.au/rage/playlist/.../104148590",
  "tracks": [
    { "artist": "ARTEMAS", "song": "Dirty Little Secret",
      "label": "Independent", "timeslot": "23:30:00" }
  ]
}
```
Note `timeslot` is overloaded: on the playlist it is `night`/`morning`; on a track it is a
24-hour clock time (the on-air block the track played in). Older imported tracks may carry
an optional `countdown` number.

`index.json` (~1 MB) is the manifest the web app loads on boot: one entry per playlist with
`{special, timeslot, date, path, url}`. `url` is the ABC source page and is also the dedupe
key the scraper uses to decide what is missing.

`top200.json` is the 200 most-played artist+song pairs across all playlists.

Coverage: 1998-01-02 → 2024-08-18 (last data commit `de3e44c`, 2024-08-16). The scheduled workflow
stopped running because it pinned Node 12 — see **CI/CD** and **Upstream data availability** below;
part of the missing period is no longer reachable from ABC.

## scraper/

Entry `src/index.ts` runs four steps in order:
1. `reindex()` — rebuild `index.json` by globbing all playlist files
2. `scrapeLatest()` — find and fetch missing playlists
3. `reindex()` again — pick up the new files
4. `generateTop200()` — recompute `top200.json`

Key files:
- `src/Constants.ts` — `DATA_DIRECTORY = path.resolve('../data/')`. **Relative to cwd**, so
  the scraper must be run from inside `scraper/` (`cd scraper && npm start`).
- `src/scraper/findMissingPlaylistsNew.ts` — current discovery path. Pages ABC's JSON API
  (`core-next/api/collection/rage/playlist?collectionId=13642802&offset=&size=16`) and keeps
  paging while every page still yields unseen URLs. Parses the date out of the human-readable
  title with `chrono-node` after stripping `night`/`morning`/`on ABC…`. Contains a hardcoded
  special case for one Dec 2023 playlist whose title has no year, and a hardcoded reference
  date of `2024-01-01` — that reference date will misparse titles once a new year rolls over
  with no year in the title.
- `src/scraper/scrapeTracklistsNew.ts` — current track parser for the modern ABC page: `#content`,
  skip first `h2`, each remaining `h2` is a timeslot whose next sibling list holds the `<li>` track
  items with a trailing `(Label)`. Two markup variations exist and **both must be handled**:
  `<strong>ARTIST</strong> <em>Song</em> (Label)` on the short "ABC Entertains" playlists, and
  `<strong>ARTIST</strong> Song (Label)` — song as a bare text node — on the long overnight
  "ABC TV" playlists. Exposes a pure `scrapeTracklistHtml(html)` plus a `scrapeTracklist(url)`
  wrapper, so the parser is testable without network.
- `src/scraper/findMissingPlaylists.ts` + `scrapeMonthlyArchives.ts` + `scrapeTracklists.ts` —
  the **older** archive-pagination scrapers (v1/v2 HTML variants). Still present and still the
  only ones covered by tests, but not wired into `src/scraper/index.ts`.
- `src/lib/` — `downloadPage` (node-fetch, returns `''` on non-OK), `DateHelpers`
  (`dateFormat`, `militaryTime`), `StringParsers` (`stripParens`, `parseTrackString` heuristic
  that splits ALLCAPS artist from Title Case song), `writePlaylistFile`, `ParserTestHelper`.

Tests: Jest + ts-jest. Golden-file style — `ParserTestHelper.testParser` reads an HTML fixture
and compares against a committed `.json`. To regenerate a fixture, uncomment the `writeFileSync`
line in `src/lib/ParserTestHelper.ts:11`.

Commands (from `scraper/`): `npm start` (tsc + run), `npm test`, `npm run debug`.

## api/

Cloudflare Worker, old service-worker style (`addEventListener('fetch', …)`), bundled by
webpack 4 via `wrangler` v1 (`type = "webpack"` in `wrangler.toml`).

Routes (`src/handler.ts`):
- `GET /api/musicvideosearch?artist=&song=` → scrapes YouTube search for
  `"<artist> - <song> music video"`, returns `[{source, host, url, title}]`.
- `GET /api/data/<path>` → proxies `data/<path>` from raw.githubusercontent.com.
- `OPTIONS` → CORS preflight. Other methods → 405. Unknown paths → 404.

CORS allowlist: `rageagain.com`, `www.rageagain.com`, `localhost` (any port).

KV namespaces (ids in `wrangler.toml`):
- `GITHUB_DATA` — cached playlist JSON, 24h TTL. Shared between dev and production envs.
- `YOUTUBE_REQUESTS` — cached YouTube search results keyed by query string, **no expiry**,
  wrapped as `{v, ts, data}`. Separate id per env.

`src/third-party/youtube-scrape.js` is a vendored copy of HermanFassett/youtube-scrape with
the `request` package swapped for a `fetch`-based shim (`request-shim.js`), because Workers
have no `request`. This is the fragile part of the system: it parses YouTube's HTML/`ytInitialData`
and breaks whenever YouTube changes its markup.

Deploy: `wrangler publish --env production` (worker name `rageagain`; dev name `rageagain-dev`).
Tests: `npm test` → tsc into `transpiled/` then mocha with `service-worker-mock`. Only three
smoke tests on `handleRequest`.

Toolchain here is dated: TypeScript 3.9, webpack 4, mocha 8, `@cloudflare/workers-types` 2.
A move to wrangler v2+/module-syntax worker would need `wrangler.toml` and `src/index.ts` rewritten.

## web/

Static site, no framework. Entry `index.html` loads jQuery 1.12.4 and Simrou (hash router)
from CDN/`static/lib`, then `src/index.ts` as a module. Parcel 2 builds it.

- `src/App.ts` — everything: routes, DOM wiring, keyboard shortcuts, tab switching. Explicitly
  documented as ported from the ~2010 original without refactoring. Waits in a `setInterval`
  poll for `window.$` and `window.Simrou` before init.
- Routes: `#/home`, `#/episode/:year/:month/:day/:track`, `#/episode/top200/:track`.
- `src/lib/Player.ts` — wrapper over the YouTube IFrame API, queues calls until `ready`.
- `src/lib/TrackList.ts` — playlist cursor (next/prev/skip/remove), emits `change`/`finished`.
- `src/lib/SourceList.ts` — per-track list of candidate YouTube URLs from the API; on a player
  error the app advances to the next source, and if all fail the track is dropped from the
  tracklist and skipped.
- `src/lib/EventEmitter.ts` — small typed pub/sub used by Player/TrackList/SourceList.
- `src/lib/API.ts` and `src/lib/PlaylistData.ts` — jQuery `$.ajax` calls to the worker. **The
  API base URL is hardcoded** to `https://rageagain.pjgalbraith.workers.dev/api/`, with the
  localhost URL commented out directly above it. Switching to local dev means editing both files.
- `src/components/` — `EpisodeList` (grouped by year, descending), `SpecialList` (alphabetical,
  hides `New Music *`), `YearDropdown` (1999 → current year).
- `static/` — Bootstrap 2 (cyborg theme), Font Awesome 3, Roboto + androidclock webfonts,
  `index.css` (289 lines), and a pile of unused vendored libs (backbone, underscore, requirejs,
  sammy, modernizr, three jQuery copies, spin.js).

Commands (from `web/`): `npm start` (Parcel dev server), `npm run build`.
No deploy workflow in the repo — the site build is published to rageagain.com by some means
not captured here.

## CI/CD

- `update-data.yml` — cron `0 12 * * 0,1,3` (Sun/Mon/Wed noon UTC) + manual dispatch. Runs
  `npm ci && npm start` in `scraper/`, then commits and pushes `data/` back to master as
  `github-actions[bot]`.
- `scraper-tests.yml` / `api-tests.yml` — run on push/PR to master when `scraper/**` or `api/**`
  (or the workflow itself) changes.

All three previously pinned **Node 12** with `actions/checkout@v2` / `actions/setup-node@v1`.
Node 12 is no longer installable on `ubuntu-latest`, which is why data updates stopped after
Aug 2024. Fixed 2026-07-28:

- Node 22.x for the data job; matrix `['20.x', '22.x']` for the two test jobs.
- `checkout@v4`, `setup-node@v4`, npm caching keyed on each `package-lock.json`.
- Replaced the unpinned third-party `ad-m/github-push-action@master` with a plain `git push`.
  That required `permissions: contents: write` and dropping `persist-credentials: false`.
- Added `concurrency: update-data` so two scrape runs cannot race to push.
- Added `npx tsc --noEmit` to the scraper job. The old `npm run build --if-present` step was a
  no-op (there is no `build` script), so type errors were never caught in CI.

## Testing the data pipeline

Four tiers, cheapest first.

**1. Offline** — fixture tests and type check, no network:
```bash
cd scraper && npm ci && npx tsc --noEmit && npm test
cd ../api  && npm ci && npm test
```

**2. Is upstream alive?** Fixture tests cannot tell you this:
```bash
curl -s "https://www.abc.net.au/core-next/api/collection/rage/playlist?collectionId=13642802&offset=0&size=4" \
  | jq '.collection.items[] | {cardTitle, description, articleLink}'
```
Those three fields are what `findMissingPlaylistsNew.ts` destructures. If they disappear or get
renamed, discovery silently returns nothing.

**3. Live parse of one page:**
```bash
cd scraper && npx tsc && node -e "
require('./dist/scraper/scrapeTracklistsNew.js')
  .scrapeTracklist('<playlist URL>')
  .then(t => console.log(t.length, t.filter(x => !x.artist || !x.song).length))"
```
Always check the malformed count, not just the track count. The `<em>`-less regression produced
full-length tracklists with every song set to `''`.

**4. Full pipeline, sandboxed.** `DATA_DIRECTORY` is `path.resolve('../data/')` — resolved against
**cwd**, not the module path. So running the compiled entrypoint from a different directory
redirects the whole pipeline at a throwaway copy:
```bash
rm -rf /tmp/rage-test && mkdir -p /tmp/rage-test/run
cp -R data /tmp/rage-test/data
cd /tmp/rage-test/run && node /path/to/repo/scraper/dist/index.js
```
`../data` now resolves to `/tmp/rage-test/data`, so reindex → scrape → reindex → top200 all run
end to end with the repo untouched. Diff the sandbox against `data/` to review what it *would*
commit. A full run is ~250 sequential HTTP requests, roughly 10 minutes.

### Expected output shape (measured 2026-07-28)

Baseline for judging whether a future run looks healthy. From a sandbox run over the 250
playlists ABC currently exposes:

| Metric | Value |
|---|---|
| Playlists written | 250 (2026-03-06 → 2026-07-30) |
| Tracks | ~9,037 |
| Tracks missing artist or song | 0 |
| Avg tracks per episode | ~36 (short "Entertains" ~15, overnight "ABC TV" ~80-120) |
| Tracks with `label: null` | ~5.9% |

That null-label rate is **not** a defect, and is worth remembering because it looks like one — it
was 1.8% in 2023 and 2.2% in 2024. ABC now frequently publishes a literal empty `()` in the source
(`"JPEGMAFIA babygirl ()"`), and the label regex `\(([^\(]+)\)$` requires at least one character
inside the parens, so it correctly yields `null`.

## Upstream data availability

Important constraint, measured 2026-07-28:

| | |
|---|---|
| Repo data ends | 2024-08-18 |
| ABC API window reaches back only to | 2026-03-06 (hard cap of 250 items) |
| Gap | ~18 months, ~250 episodes |

The API's `pagination.total` is 250 and offset 249 is the last item — there is no deeper history
through this endpoint. The legacy archive endpoint used by the retired `scrapeMonthlyArchives.ts`
(`/rage/playlist/pagination/search/archive/9471432?month=…`) now returns **404**.

So restarting CI recovers 2026-03-06 onward plus all future episodes, but not the gap through the
normal discovery path.

### The gap IS recoverable — discovery and content are separate problems

Key realisation: **individual playlist pages from the gap period are still live**, they are just no
longer linked from any index. Verified 2026-07-28 — a July 2025 page parsed to 60 tracks, 0
malformed, with the current parser. So the only missing piece is a list of URLs.

Best enumeration source is the **Wayback CDX API** (no key, no auth, one request):

```bash
curl -sS "http://web.archive.org/cdx/search/cdx?url=abc.net.au/rage/playlist*&output=text&fl=original&collapse=urlkey&filter=statuscode:200&limit=20000"
```

Returns ~4,900 distinct playlist URLs across all years. The slug carries the date
(`saturday-morning-5-july-2025-on-abc-tv/105496758`), so dates can be parsed without fetching.

Measured coverage of the 2024-08-19 → 2026-03-05 gap:

| Metric | Value |
|---|---|
| Playlist URLs found in gap | 894 |
| Distinct dates covered | 520 of 564 |
| Dates with nothing found | 44 |
| Of those, one contiguous run | 25 days, 2026-02-09 → 2026-03-05 (Wayback lag on recent pages) |

So ~19 scattered missing dates (many likely genuine non-air nights) plus one real 25-day hole
immediately before the live API window opens.

**Use Wayback only for URL discovery, then fetch the live ABC pages for content.** That keeps data
quality identical to a normal scrape — no parsing of archived HTML, no snapshot artefacts.

Dead ends already ruled out, so they are not re-investigated:
- **ABC's own sitemap** (`sitemap-rage-0.xml.gz`, linked from `robots.txt`) has 320 URLs but only
  **one** playlist — it is mostly `/rage/guest/` promos. Useless for enumeration.
- **The legacy archive endpoint** in `scrapeMonthlyArchives.ts` returns 404 for every month.
- **Google** can surface gap-period playlist URLs, but it is a poor bulk enumerator: the
  Programmable Search JSON API caps at 100 results per query, offers no completeness guarantee,
  and SERP scraping is blocked and against ToS. Reasonable only as a spot-fill for specific known
  missing dates.

Prior art: commit `a9ac52e` added a webarchive scraper and `f9ae319` removed it.

### The backfill (`npm run backfill`)

Built 2026-07-28. Deliberately **not** part of the scheduled scrape — it is a one-off, re-runnable
if another hole opens up. It feeds the existing `writePlaylistFile` → `reindex` chain, so
backfilled records are indistinguishable from normally-scraped ones.

```bash
cd scraper
npm run backfill -- --dry-run                          # list candidates, write nothing
npm run backfill -- --from=2024-08-19 --to=2026-03-05  # the known gap
npm run backfill                                       # everything CDX knows about
```

- `src/scraper/findArchivedPlaylists.ts` — one CDX request, parses dates from slugs, normalises
  URL forms, dedupes against `index.json`, returns oldest-first.
- `src/scraper/scrapeArchivedPlaylist.ts` — reads `<h1>` for title and `<meta name="description">`
  for special (the page equivalents of the API's `cardTitle` / `description`), reusing
  `scrapeTracklistHtml` for tracks.
- `src/backfill/index.ts` — the runner. Reports written / skipped / unresolved-date /
  out-of-range / failed at the end.

Re-running is safe: candidates are deduped against `index.json`, and the run re-indexes when it
finishes. Do **not** interrupt it and re-run without re-indexing first — `writePlaylistFile`
appends `_2`, `_3` suffixes when a file already exists, so an un-indexed partial run would produce
duplicates rather than being skipped.

**Slug date forms** — all four are in use, and the first version of the parser only handled the
first, silently dropping 48 real playlists:

| Form | Example |
|---|---|
| day, full month, year | `saturday-morning-5-july-2025-on-abc-tv` |
| month before day | `friday-night-june-21-2024-on-abc-tv` |
| abbreviated month | `friday-night-1-jan-2021-on-abc-1` |
| no year at all | `saturday-morning-17-june-on-abc-tv` |

Plus two misspellings in the wild (`febrary`, `febuary`) that are mapped explicitly rather than
fuzzy-matched. Slugs with no year fall back to `parseTitleDate` on the page `<h1>`, anchored to the
Wayback capture date — pages are archived close to publication, so the year resolves correctly.

Traps worth remembering, all of which bit during development:

- **ABC re-published pre-2010 playlists as modern articles**, so the same broadcast exists under
  both a legacy `/rage/playlist/archive/2007/20070105.htm` URL and a modern `/<slug>/<id>` one.
  The index is ~2,550 legacy + ~2,023 modern URLs, so **URL dedupe alone does not catch these** —
  an unrestricted run would have written ~510 duplicate playlists for episodes already held.
  Deduping on date+timeslot would be wrong too: a single night legitimately has separate ABC TV
  and ABC Entertains playlists. Hence the date-coverage guard: skip dates that already have data,
  using a set snapshotted *before* the run so multiple playlists for the same new date still all
  get written. Override with `--include-covered-dates`.
- **`new Date('2024-08-19')` is UTC midnight**, but slug and title dates are local midnight. In any
  timezone ahead of UTC the boundary date compares as *earlier* than the bound and is silently
  dropped — this cost 2 playlists on the gap's first day. Range bounds must go through
  `parseLocalDate`.
- `/rage/playlist/archive/1998` parses as slug `archive` + id `1998` under a naive
  `<slug>/<digits>` test. `isPlaylistArticleUrl` requires a hyphenated slug and a 6+ digit id
  (real article ids are 7-9 digits).
- Guard against `Date` rolling over impossible slug dates (`31-february`) into the next month.

### Data restored 2026-07-28

Committed on branch `restore-data-pipeline`, from two runs:

| Metric | Value |
|---|---|
| Playlists added | 1,149 — 250 from the collection API, 899 from the backfill |
| Date range | 2022-05-08 → 2026-07-30 |
| Tracks added | 41,277 |
| Malformed / empty / bad timeslot / missing title | 0 |
| Duplicate URLs / path-date mismatches | 0 |
| Index | 4,574 → 5,723 playlists |
| Null label rate | 3.8% (in line with the ~2-6% norm) |

**Pre-existing data issue, not caused by the backfill:** the index already contains 15 URLs mapped
to more than one playlist file, left over from the original MySQL migration. Some are plausible
(`2004/12/31.json` + `_2`), but at least one is a genuine error — `2007/01/26.json` and
`2013/03/16_night.json` share `.../rage/archive/s1975168.htm`. Left alone deliberately.

### Still missing: 2026-02-09 to 2026-03-05

25 dates, roughly 40 playlists. Deliberately left open. **When the Wayback Machine eventually
archives those pages, `npm run backfill` will pick them up with no new code.**

Everything below has already been ruled out — do not spend time re-checking:

| Approach | Outcome |
|---|---|
| Wayback CDX, with and without `filter=statuscode:200` | No gap URLs at all |
| Wayback snapshot of `/rage/playlist` (2026-03-09) | An `iview` JS shell; the playlist list loads client-side, so the archived HTML contains nothing |
| Wayback captures of the collection API | Only 2026-02-08 and 2026-04-04+, and only page 1 (no `offset` params captured) |
| ABC first-party search | `search.abc.net.au` redirects to the `discover.abc.net.au` SPA; no reachable JSON endpoint |
| ABC sitemap | `sitemap-rage-0.xml.gz` has 320 URLs but only one playlist |
| Keyless metasearch (3 SearxNG instances) | JSON output disabled / 403 / 429 |

A genuinely useful capability found along the way: **`https://www.abc.net.au/<any-path>/<id>` returns
a 308 to the canonical URL**, so an article id alone reveals its full slug and date. Handy for
repairing a known id, but *not* a way to enumerate the gap — the id span across it is 111,382
(106312548 → 106423930) and rage playlists are ~0.04% of ABC's article ids, so finding them would
take thousands of requests.

The remaining route is a web search index. Google Programmable Search would need ~10-15
site-restricted queries, well inside its 100/day free tier, but requires an API key and a `cx`.

## Known rough edges

Recorded from reading the code, not from reported bugs:

1. ~~**CI is on Node 12 + deprecated actions**~~ — fixed 2026-07-28, see CI/CD above.
   The scraper code itself was never broken; it runs clean on Node 20/22/23.
2. **Hardcoded 2024 reference date** in `findMissingPlaylistsNew.ts:83` for titles without a year.
   Latent, not currently breaking: every current title contains an explicit year, so chrono never
   consults the reference date. It will misparse the first year-less title ABC publishes.
3. **Two generations of scraper coexist.** The retired ones (`findMissingPlaylists.ts`,
   `scrapeMonthlyArchives.ts`, `scrapeTracklists.ts`) are still in the tree and still tested;
   only `*New.ts` is wired into `src/scraper/index.ts`. The live tracklist parser now has tests
   (`scrapeTracklistsNew.test.ts`); `findMissingPlaylistsNew.ts` still has none. The retired
   archive scraper's upstream endpoint is dead (404), so it is safe to delete.
4. **`top200` counts start at 0**, so the first play of a track is not counted
   (`top200/index.ts:33`), and its exclude glob is `'!**.top200.json'` (a typo for
   `'!**/top200.json'`), so `top200.json` is re-read as input on the next run.
5. **`handleDataRequest` path handling** — `pathname.replace('..', '')` only strips the first
   `..`, and it uses `pathParts[0]` (the whole match including `/data/`) rather than the
   captured group; it happens to work because `githubDataProvider` strips a leading `/data/`.
6. **Path traversal surface** — `/api/data/<path>` is concatenated onto a raw.githubusercontent
   base URL with only that weak `..` filter.
7. **`web` API URLs are hardcoded** in two files with localhost alternatives commented out.
8. **`data/index.json` is ~1 MB** and downloaded in full on every page load.
9. **`YOUTUBE_REQUESTS` KV entries never expire**, so a dead or wrong video match is cached
   permanently.
10. **Aging front-end stack** — Bootstrap 2, jQuery 1.12, `target: ES5`, plus ~15 unused
    vendored libraries in `web/static/lib/`.
11. **`api` toolchain will not survive a webpack run on modern Node** — webpack 4 uses the md4
    hash, removed from OpenSSL 3. `npm test` is unaffected (tsc + mocha only), but
    `npm run build` / `wrangler publish` will need webpack 5 or a wrangler v2+ migration.

Fixed on 2026-07-28, recorded so the reasoning is not lost:

- **`scrapeTracklistsNew.ts` silently produced empty song titles** for the `<em>`-less markup
  variation. It destructured `const [_bullet, artist, song] = li.children()`, which yields
  `undefined` for `song` when the title is a bare text node. Affected 41 of 250 pages and 1,354
  of 9,038 tracks — files were full-length and well-formed JSON, so nothing failed loudly. The
  retired `scraperV2` had a `parseTrackString` fallback for this; the rewrite dropped it.
  Now handled explicitly, with a test asserting zero tracks are missing artist or song.
  A second, tiny variant of the same class: a few pages nest markup so a timeslot heading is
  collected as a list item (arriving as `{artist: '', song: '3:00am'}`). Items with no artist are
  now filtered out.
- **`api/test/_setup.ts` threw on Node ≥21.** `service-worker-mock` does
  `Object.assign(global, env)`, but `globalThis.navigator` is a getter-only accessor from Node 21
  on. Now uses `Object.defineProperty` (the descriptor is `configurable: true`). Would have passed
  on Node 20 and failed on 22.
- **`scraper/jest.config.js` collected tests twice.** `npm start` compiles into `dist/`, so jest
  ran both `src/` and the stale compiled copy — 18 tests reported where there are 13, and green
  runs were possible against outdated output. Added `testPathIgnorePatterns: ['/dist/']`.

## Quick reference

```bash
# Run the scraper (writes into ../data)
cd scraper && npm ci && npm start

# Scraper tests
cd scraper && npm test

# API worker locally (http://localhost:8787)
cd api && npm ci && npm start

# API tests
cd api && npm test

# Web dev server
cd web && npm ci && npm start

# Deploy worker
cd api && npx wrangler publish --env production
```
