# Darts WK 2027 – live agenda

Live iCal feed for the 2027 PDC World Darts Championship (Alexandra Palace, 11 Dec 2026 – 3 Jan 2027).
Data comes from the Wikipedia schedule section and is refreshed every 15 minutes by GitHub Actions.

Subscribe: `webcal://reelgroove-labs.github.io/darts-wk-2027/darts-wk-2027.ics`

Dutch matches only (separate calendar, give it its own colour):
`webcal://reelgroove-labs.github.io/darts-wk-2027/darts-wk-2027-nl.ics`

## Cloudflare Worker (preferred)
`worker/` builds the same two feeds on every request straight from Wikipedia (cached 60 s),
falling back to the GitHub Pages copy if Wikipedia fails or the page layout changes.
Deploy with `cd worker && npx wrangler deploy`.
