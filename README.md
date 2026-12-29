# Memory Lane

Draw the streets of a place you know from memory, then lay the real map over your drawing.

Pick a place, and you get a 1 km square with a pin in the middle and a few landmarks marked. By
default you're asked for up to five of its named streets, one at a time, each checked as you go. Or draw
every street you remember within 500 m at once, then reveal the real map and see which streets
you remembered, which you forgot, and which ones exist only in your head.

A miss tells you what went wrong: which street you drew instead, or how far off the right one was. You
can retry just the streets you missed, and your best score at each place is kept in your browser.
"Challenge a friend" makes a link to the same round with your score to beat.

Play it at https://zeikar.dev/memory-lane/.

## How much help

Every level marks up to 12 landmarks (stations first, then universities, museums, hilltops,
hospitals, parks, schools and so on), plus parks, woods, rivers and railways.

- **One street at a time**: up to five named streets, asked one by one and checked as you go. Each
  answer stays on the sheet, named, to help with the next. Each is scored against that street
  alone, and the round's score is the average. Short side branches that share the street's name
  aren't asked for.
- **Landmarks**: just those; draw every street you remember.
- **Main roads**: plus the big roads (secondary and up), which are left out of the score.
- **Side streets**: plus every street you aren't asked for, so you draw the through roads between
  them. The printed streets are left out of the score.
- **Buildings**: main roads plus every building footprint, so the streets show as gaps.

Whatever the level, the reveal shows every building, so each street sits in its blocks.

## Scoring

You're asked for the key streets: through roads (tertiary up to trunk), and streets with a name
that runs at least 300 m through the square. Korean numbered side streets (와우산로21길 and the
like) are alleys, not key streets, and motorways and their ramps aren't asked for. Where that
leaves too little, the next longest named streets are asked for too. Alleys you draw still count
as real streets; alleys you leave out cost nothing.

Real streets and your lines are cut into short pieces. A real street piece counts as remembered when
one of your lines runs within 18 m of it, in roughly the same direction (within 30°). For the key
streets, a line further off still earns part of it, less the further it is, down to nothing at
40 m. Direction matters: a line that only crosses a street doesn't remember it. Your line's
direction is read over about 15 m either side, so a shaky hand still counts.

- **Streets you remembered**: share of the key street length you drew (partly, for lines further
  off).
- **Your lines on real streets**: share of your drawn length that lies on a real street (likewise).
- **Score**: the harmonic mean of the two, out of 100. Drawing lines everywhere drags the second
  number down, and going over the same line again counts it once.

[docs/scoring.md](docs/scoring.md) has the full rules and the reasons for each.

Streets are OpenStreetMap roads from residential up to motorways, plus pedestrian streets. Service
roads, footways and tunnels are left out.

## Data

The map comes from [OpenFreeMap](https://openfreemap.org)'s vector tiles ([OpenMapTiles](https://openmaptiles.org/)
schema, zoom 14), built from [OpenStreetMap](https://www.openstreetmap.org/copyright) data. Place
search uses [Nominatim](https://nominatim.org), and the font comes from Google Fonts. There is no
server of its own: scoring runs in the browser, and nothing you draw leaves your device unless you
save the image. The published site counts page views with Google Analytics, and no drawing or place is
sent. "Use my location" rounds your position to about 100 m before using it.

The places you've played and your best scores are kept in your browser's local storage; "Forget
them" on the start screen clears them. A challenge link holds the place (rounded to about 100 m),
its district's name, the help level, your score and the streets asked. All of that sits after the
`#`, which browsers don't send to servers, and the page takes it out of the address before analytics
loads.

## Development

```sh
npm install
npm run dev     # http://localhost:5173/memory-lane/
npm test
npx playwright install chromium  # once, for the browser tests
npm run e2e     # whole rounds in a browser
npm run calibrate  # scoring checks against live map data
npm run build
```

## License

MIT
