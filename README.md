# Harbor Watch

A real-time vessel track picture in the browser. AIS-style position reports are parsed, correlated into tracks and checked for collision risk (CPA/TCPA) and geofence violations **inside a Web Worker**. The React UI gets a compact snapshot four times a second and draws it on a canvas, with a sortable track table as the accessible equivalent.

> **Everything shown is synthetic.** Vessel names, MMSIs, routes and both zones are invented by a seeded simulator. The zones are labelled "illustrative" and are not charted areas. No real AIS data is used, and nothing here is fit for navigation.

![Desktop view: map with tracks, CPA lines and zones; alert list and track table on the right](docs/screenshot-desktop.png)

## What it does

- **Feed → tracks.** Each report is validated, including AIS "not available" sentinels (lat 91, lon 181, SOG 102.3, COG 360). Late reports are dropped so they can't move a track backwards. Duplicates and GPS jumps (implied speed > 60 kn) are rejected. Every rejection is counted by reason and shown under the map.
- **Track lifecycle.** A track is *live*, *stale* (drawn hollow, still dead-reckoned) or *lost* (no extrapolation, info alert), and lost tracks are dropped later. The thresholds scale with the **AIS class A reporting interval** for the vessel's speed: a ship at anchor reports every 3 min, so 2 min of silence from it is normal, while 2 min from a ship doing 18 kn is not.
- **Collision risk.** A pairwise CPA/TCPA uses the relative-motion solution on dead-reckoned positions. A *warning* fires when CPA < 0.5 nm within 12 min, and *danger* when CPA < 0.25 nm within 6 min. Hysteresis stops alerts from flickering: an active alert clears only above 0.6 nm. A range prefilter skips pairs that can't close in time.
- **Geofences.** A restricted zone raises an alert while a vessel is inside it. A watch zone (anchorage) only logs enter/exit. Both are edge-triggered, so each crossing logs one event.
- **UI.** The canvas shows course/speed vectors (6 min ahead), trails, dashed CPA lines to the closest-approach points and the selected-vessel ring. You can pick a vessel on the map (16 px radius) or in the table. The table sorts by risk first. Controls offer pause and 1×/4×/16×/60× speed. A polite live region announces each newly raised CPA/zone alert once, not every 250 ms snapshot. The layout works on phones and in light and dark themes.

## Design decisions

| Decision | Why |
|---|---|
| Worker owns the feed, the store and the alert engine | Parsing and an O(n²) CPA pass don't block input or paint. The main thread only renders. `Engine` has no DOM, so the same code runs in the worker and in Node tests. |
| `FeedSource` interface (`workerSource` / `inlineSource`) | Component tests drive time synchronously (`advance(120)`) without a worker or timers. The app uses the real worker. |
| Canvas for the picture, `<table>` for interaction and screen readers | Canvas handles hundreds of moving symbols cheaply. The `role="img"` summary plus the table is what assistive tech gets. |
| Spherical haversine and great-circle dead reckoning; equirectangular plane for CPA | Simple and well under 0.5% error at harbor scale (tested against haversine). |
| Deterministic seeded simulator with scripted situations | Tests and the demo always see the same crossing pair, the tug entering the restricted area and the transmitter that goes silent. Random traffic fills in around them. |
| Faults built into the feed | 4% dropped, 3% delayed (out of order), 1% SOG not available, plus GPS noise. These paths are tested rather than assumed. |

## How it was tested

- **59 unit/component tests (Vitest + Testing Library)**
  - Geo math against known values, plus fast-check properties: dead-reckoned distance equals speed × time with bearing equal to course, and CPA is symmetric with dcpa ≤ range.
  - CPA for head-on, crossing, parallel and opening geometry.
  - Point-in-polygon, including a concave shape.
  - Validation sentinels, out-of-order/duplicate/jump rejection, interval-aware stale/lost, prune.
  - Alert severity, hysteresis, zone edge events, lost tracks, ordering.
  - A 12-minute simulated scenario that checks the scripted alerts fire.
  - UI tests: sorting with `aria-sort`, keyboard selection, the live region announcing once, pause/speed wiring.
- **8 Playwright runs (4 tests × desktop Chrome and Pixel 7)**
  - The real worker advances the clock, and the scripted CPA alert appears.
  - Pause freezes the clock.
  - Selecting on the map: the test projects the vessel's position with the same projection and clicks the canvas there.
  - No horizontal scroll, and no serious/critical axe violations.
- **Deliberate breaks, each caught by the tests:** flipping the CPA time sign (12 failures), removing the out-of-order guard (2), removing hysteresis (1), removing the live-region dedupe (1), and stopping the worker from posting (2 e2e failures).
  - The last two first got through. The dedupe break exposed a gap in the tests, and the worker break showed the e2e never proved that time moved. The tests were strengthened before this commit.
- CI runs lint, typecheck, tests and build on Node 22 and 24, plus the Playwright job.

```bash
npm ci
npm run dev        # http://localhost:5207  (?seed=42 for other traffic)
npm test
npx playwright install chromium && npm run e2e
```

## Honest limits

- **No real feed.** There is no NMEA/AIVDM decoding, no static/voyage data (message 5) and no class B. The worker → UI boundary is where a WebSocket feed would plug in, but none was built.
- **No basemap.** The picture shows a lat/lon graticule only, with no coastline or tiles. The area is roughly San Pedro Bay, but there is no land, so ships may "sail" where land would be.
- **CPA assumes straight-line motion.** Vessels that are turning get wrong predictions until they steady up. There is no COLREGs logic, and the thresholds are illustrative, not operational.
- **The O(n²) CPA pass with a prefilter** is fine for the ~20–200 tracks of a harbor, not for a coastline-wide picture (that would need a spatial grid).
- Track correlation is keyed by MMSI only. Duplicate or spoofed MMSIs are not detected.
- **Not tested with a real screen reader.** The accessibility checks are automated (axe) plus keyboard tests.
