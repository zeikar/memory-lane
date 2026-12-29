# CLAUDE.md

Guidance for Claude Code in this repository.

## What this is

Memory Lane: a browser game. Pick a place, draw the streets within 500 m of it from memory on a
1 km sheet, then reveal the real OpenStreetMap street network over the drawing and get scored.
Live at https://zeikar.dev/memory-lane/. It is one of the projects on the owner's site
(zeikar/zeikar.github.io), which is a separate repo with its own conventions.

Static site: Vite + TypeScript, no framework, no backend. Canvas for the sheet, plain DOM for the
rest.

## Commands

- `npm run dev`: dev server at http://localhost:5173/memory-lane/ (the base path is `/memory-lane/`)
- `npm test`: unit tests (Vitest, `src/**/*.test.ts`)
- `npm run e2e`: whole rounds on the production build in Chromium, at desktop and phone size
  (Playwright, `e2e/`). Needs `npx playwright install chromium` once, and again when Playwright's
  version changes
- `npm run calibrate`: scoring checks against live map data; run after touching scoring. Needs the
  network, so it isn't in `npm test` or CI
- `npm run build`: typecheck, then production build to `dist/`

## Layout

- `src/geo.ts`: local projection (metres, x east, y north, around the play area's centre),
  clipping, distances. `HALF` = 500 m.
- `src/osm.ts`: map data (vector tiles to `MapData`), landmarks, place search (Nominatim).
- `src/score.ts`: scoring and the verdict line. Read [docs/scoring.md](docs/scoring.md) before
  changing it.
- `src/quiz.ts`: the one-street-at-a-time level: picking the questions, working out what a missed
  answer was instead (`findSlip`), the answer and round verdict lines, and combining the answers into
  one result.
- `src/challenge.ts`: challenge links: encoding a round into one, and checking one that comes in.
- `src/history.ts`: places played and best scores, in local storage.
- `src/sheet.ts`: everything drawn on the canvas, for the drawing screen and the reveal. `INK`
  holds the canvas colours.
- `src/card.ts`: the 1200×675 share image. `public/og.png`, the link preview, is one of these.
- `src/main.ts`: screens (start, loading, draw, result), pointer input, undo, reveal animation.
- `src/style.css`: page styles. Colour tokens on `:root`; the legend colours mirror `INK`.
- `e2e/round.spec.ts`: the rounds the browser tests play, on the made-up town in `e2e/town.ts`, with
  search and map data canned so nothing touches the network.

## Non-obvious decisions

### Map data is OpenFreeMap vector tiles, not Overpass

The first version queried Overpass, and a single request sat in its queue for about 36 s. The
tiles (OpenMapTiles schema, z14, the deepest level) are CDN-cached and CORS-open, and the one to
four tiles a square needs load in under a second. The tile URL names the current planet build, so it
is read from the TileJSON at runtime (`tileTemplate`), never hard-coded.

Tiles repeat features in a buffer around their edges. Lines are clipped to their own tile's
bounds before the play square, or streets near a seam would be counted twice. POIs are kept only
inside their own tile. Polygons aren't clipped: they are opaque fills, so overlap doesn't show.

Street names live on separate lines (`transportation_name`), so they are matched to the network
(`transportation`) by geometry, not id. Places astride the antimeridian are handled: longitudes
wrap in `bboxAround`, `tilesFor` and `makeProjection`.

The footer attribution (OpenStreetMap, OpenFreeMap, OpenMapTiles) is required; keep it.

### What counts as a street

Roads from residential up to motorway, plus pedestrian streets. Service roads, footways and paths
are out (`roadClass` in `osm.ts`); tunnels are dropped by the `brunnel` check in `collectTile`.
Street names come on separate lines without `brunnel`, so `score.ts` counts a name only where it
lies on the network, or underpass names would pass as streets. Recall asks only for key streets
(through roads and long named streets, never motorways or ramps); docs/scoring.md has the rule
and why.

### Help levels

`Mode` is `quiz` | `landmarks` | `roads` | `alleys` | `buildings`. `quiz` (One street at a time, the
default) asks for up to five key named streets one by one (`pickQuestions`: at random from the
eight longest that span at least 200 m, longest first; fewer than three and the round won't start), scores each with `scoreStreet` against that street alone, and prints
each checked street on the base for the next. The others ask for every street at once. Every level shows the landmarks, parks, woods, water
and railways.

- Landmarks: up to 12, from an allowlist of POI class/subclass pairs (`LANDMARK_TIERS`), plus
  named mountain tops. The classes alone are too broad: `hospital` includes clinics, `library`
  bookshops, `town_hall` community centres. `pickLandmarks` sorts by tier, then the tiles' `rank`,
  takes at most 3 per class, keeps them 120 m apart (stations 250 m), and keeps all but stations
  off the pin, since a station is often what the player searched for.
- Parks and woods come from `landcover` (grass, wood). The `park` layer is protected areas and
  historic districts, which painted all of Prague's old town green.

`roads` adds the major roads (secondary and up) as dashed hints, which are left out of the score,
names and all. `alleys` (Side streets) prints every street that isn't key instead, so the player
draws the key streets between them; only scoring knows which those are, so `main.ts` gets them
from `scoreDrawing(..., 'alleys').printed` when the round starts. `printedFor` maps a level to what
`scoreDrawing` treats as printed. `buildings` adds building footprints to `roads`. The reveal (and the share card, which draws it)
shows the buildings on every level. There used to be a "Blank sheet" level with only
the pin; a player found it impossible, which is why landmarks are on every level.

### Scoring has been attacked, and hardened against it

The matching constants in `score.ts` (`TOLERANCE`, `FADE`, `MIN_ALIGNMENT`, `RETRACE`, `SMOOTHING`,
`STEP`) each close a specific exploit or trade one off against fairness. docs/scoring.md lists each
one with numbers. A change that looks like a harmless loosening (a wider tolerance, a longer fade,
fading alleys too, a finer printed grid, dropping the dedupe) has reopened one before. The key-street constants (`NAME_MATCH`, `KEY_NAME_LENGTH`, `SIDE_STREET`,
`MIN_KEY_SHARE`, `MIN_STREET_LENGTH`) are fairness tuning and fine to adjust; re-run calibrate
after, since `MIN_KEY_SHARE` also stops one street from being the whole game.

### Privacy

"Use my location" rounds the position to 3 decimals (about 100 m) before using it. The share image
names the district (`areaLabel`, never a street), but its map still shows the area around the pin,
and the start screen's fine print says so. If data handling changes, keep that fine print and the
README's Data section accurate.

Search results and the Start button show the name searched for (`Place.name`), which can be an
address; anything that leaves the browser uses the district (`Place.label`).

A challenge link carries its round after the `#`, base64url JSON, and its location is rounded like
"Use my location". So the friend's sheet can sit up to about 50 m off the sender's; the landmarks
move with it, and quiz streets are matched by name. GA4 records the full address, on load and on
history changes, so the inline script in `index.html` moves the payload into `history.state` both at
load and on `popstate` (which is what a link opened in the same tab fires), and is registered before
the analytics script. Keep that order. main.ts reads it from the history entry (`syncChallenge`), so
Back and a reload show the right challenge. A link is untrusted input: `decodeChallenge` checks
every field, and its text only ever goes in as `textContent`.

### Best scores and retries

`recordScore` runs once per finished round. "Retry missed" asks only the questions scored under
`MISSED`, so its score isn't one for the place: it isn't recorded, and can't be sent as a challenge.
Storage can be blocked, and then the game just doesn't remember.

### Input and accessibility

- One pointer draws at a time (`pointerId` in main.ts); a second finger or a palm is ignored.
- Pointer events are taken on `#sheet-wrap`, whose `::after` reaches 14 px past the sheet while
  drawing: a stroke begun a pixel outside used to be lost, and most streets run off the edge. What
  runs over the edge is clipped when the stroke ends, or it would count as imaginary.
- Undo, Clear and Reveal are ignored mid-stroke.
- A round has its own history entry, so the browser's Back (a phone's back gesture) and the
  header's Change both return to the start screen, with the place and help level still picked.
  Leaving a drawing that hasn't been revealed asks first, and so does a reload.
- What the start screen has to say goes in `#note`, right under the search box. Below the Start button
  it was off the screen, on desktop too, and a failed search looked like a dead button.
- Checking an answer swaps the drawing tools for the colour legend in the same cell of the toolbar,
  and the prompt keeps room for a second line, so the button stays under the pointer (unless a long
  street name wraps too).
- A search or location reply that arrives after a place was picked or a round began is dropped
  (`lookup`), or it would rename the round and file its score under the wrong place.
- The count-up score isn't a live region. The final result is announced once through `#announce`,
  and focus moves with `preventScroll: true`, or phones scroll the sheet away during the reveal.
- `prefers-reduced-motion` skips the reveal animation.

### Look

A green self-healing cutting mat (page background) under an engineering pad (the sheet): pale green
grid every 100 m, graphite strokes, one tomato red for the pin, score and primary buttons. The
reveal colours are blue (remembered), grey (forgotten; faint for non-key alleys) and orange
highlighter (imaginary). On the one-street-at-a-time level, earlier answers are printed in the hint
grey with their names, and a checked answer's missed stretches use the darker label grey so they
stand out from them. Its final reveal draws the rest of the network underneath in `INK.network`,
paler than forgotten, since those streets weren't asked for. The other levels' reveal names the
streets the panel lists (`highlights`). Street names (`labelRoads`) are placed last, on whichever
straight stretch is clear of the landmarks, the pin and each other. The UI copy is English; place
and street names come out in the local language. In page copy, keep the tone plain and a little dry,
like the verdict lines in `score.ts`.

## Verifying a change

- Unit tests and `npm run build` for everything. `npm run calibrate` for scoring or street rules.
- `npm run e2e` for `main.ts`, `index.html` or anything a round goes through. It checks the flow and
  the score, not how the sheet looks.
- UI: run the dev server and drive it. If the Playwright MCP browser is busy in another session, a
  Node script using Playwright's `chromium` works the same way. In a page served by the dev
  server, `await import('/memory-lane/src/osm.ts')` gives live `fetchMap` for ad-hoc checks.
- Check phone width (390 px) as well as desktop: the toolbar wraps, and the result panel moves
  under the sheet.

## Deploy

Push to `main`: `.github/workflows/deploy.yml` runs the unit tests, builds, runs the browser tests,
and publishes to GitHub Pages (source: GitHub Actions). The custom domain comes from the owner's user
site, so there is no CNAME here.
