# Routes

Personal walking route plans and itineraries.

**Read online:** https://glennh.github.io/routes/ — a phone-friendly page that renders the Markdown below. Each day's Map link opens a stage-only interactive map, e.g. https://glennh.github.io/routes/map.html?day=2.

## Contents

- [`fife-coastal-path/itinerary.md`](fife-coastal-path/itinerary.md) - Fife Coastal Path walking itinerary (Kincardine to Newburgh), staged plan with transport, hazards, parking, and route links.
- [`fife-coastal-path/stages.geojson`](fife-coastal-path/stages.geojson) - one track per walking day, sliced from the signed OSM route. Regenerate with `node tools/build-stage-maps.mjs` after changing stage boundaries in the itinerary.
- [`fife-coastal-path/actual/`](fife-coastal-path/actual/) - recorded GPS tracks from days actually walked (`day-NN-*.gpx`). When present, a recorded track replaces that day's planned line in the map and generated GPX.
- [`fife-coastal-path/gpx/`](fife-coastal-path/gpx/) - clean GPX 1.1 route per stage, generated alongside the GeoJSON and downloadable from each stage map. Regenerate with the same script.
