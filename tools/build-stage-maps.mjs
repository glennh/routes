#!/usr/bin/env node
/*
 * Builds fife-coastal-path/stages.geojson: one LineString per walking day,
 * sliced from the signed Fife Coastal Path geometry on Waymarked Trails / OSM.
 *
 * Recorded walks take precedence: if an actual GPS track for a day is present
 * in fife-coastal-path/actual/ as day-NN-*.gpx, that day's geometry and GPX
 * come from the recorded track instead of the planned line.
 *
 * Stage names, mileages and notes are read from the itinerary Markdown so the
 * table stays the single source of truth. Run from anywhere:
 *
 *   node tools/build-stage-maps.mjs
 */

import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ITINERARY = path.join(ROOT, "fife-coastal-path", "itinerary.md");
const OUT = path.join(ROOT, "fife-coastal-path", "stages.geojson");
const GPX_DIR = path.join(ROOT, "fife-coastal-path", "gpx");
const ACTUAL_DIR = path.join(ROOT, "fife-coastal-path", "actual");
const SITE = "https://glennh.github.io/routes";
const ROUTE_URL = "https://hiking.waymarkedtrails.org/api/v1/details/relation/10841122";
const SIMPLIFY_METRES = 6;

// Stage endpoints. Kingsbarns is the beach (the day's parking point), and
// Newburgh is the signed end of the path at Mugdrum Park.
const WAYPOINTS = {
  Kincardine: [-3.7214, 56.0661],
  Charlestown: [-3.4936, 56.0354],
  Inverkeithing: [-3.3956, 56.0346],
  Burntisland: [-3.2338, 56.0575],
  Kirkcaldy: [-3.1610, 56.1119],
  Leven: [-2.9975, 56.1948],
  Elie: [-2.8266, 56.1902],
  Crail: [-2.6267, 56.2607],
  Kingsbarns: [-2.6454, 56.3044],
  "St Andrews": [-2.8015, 56.3444],
  Leuchars: [-2.8921, 56.3753],
  Tayport: [-2.8807, 56.4491],
  Balmerino: [-3.0413, 56.4099],
  Newburgh: [-3.2491, 56.3494],
  "Ferrytoll Park & Ride": [-3.40618, 56.02263],
};

// Walking links from the signed path to endpoints just off it.
// Ferrytoll Park & Ride is reached from the Inverkeithing end of stage 2 via
// King Street, Bank Street, Queen Street and Hope Street (B981).
const OFFROUTE_CONNECTORS = {
  "Ferrytoll Park & Ride": {
    from: "Inverkeithing",
    points: [
      [-3.39476, 56.03161],
      [-3.39528, 56.03157],
      [-3.39538, 56.03156],
      [-3.39581, 56.03152],
      [-3.39615, 56.03146],
      [-3.39620, 56.03140],
      [-3.39631, 56.03134],
      [-3.39679, 56.03118],
      [-3.39743, 56.03086],
      [-3.39754, 56.03079],
      [-3.39771, 56.03066],
      [-3.39833, 56.03005],
      [-3.39838, 56.02997],
      [-3.39863, 56.02976],
      [-3.39881, 56.02966],
      [-3.39901, 56.02955],
      [-3.39916, 56.02962],
      [-3.39937, 56.02949],
      [-3.39974, 56.02925],
      [-3.39989, 56.02916],
      [-3.40002, 56.02907],
      [-3.40015, 56.02899],
      [-3.40033, 56.02887],
      [-3.40034, 56.02886],
      [-3.40061, 56.02867],
      [-3.40092, 56.02846],
      [-3.40106, 56.02835],
      [-3.40112, 56.02831],
      [-3.40143, 56.02807],
      [-3.40167, 56.02786],
      [-3.40190, 56.02766],
      [-3.40219, 56.02735],
      [-3.40238, 56.02710],
      [-3.40271, 56.02657],
      [-3.40301, 56.02600],
      [-3.40311, 56.02577],
      [-3.40313, 56.02571],
      [-3.40316, 56.02562],
      [-3.40327, 56.02529],
      [-3.40345, 56.02490],
      [-3.40399, 56.02412],
      [-3.40408, 56.02400],
      [-3.40409, 56.02398],
      [-3.40430, 56.02368],
      [-3.40435, 56.02361],
      [-3.40480, 56.02300],
      [-3.40486, 56.02298],
      [-3.40502, 56.02288],
      [-3.40508, 56.02291],
      [-3.40530, 56.02283],
      [-3.40543, 56.02283],
      [-3.40579, 56.02281],
      [-3.40596, 56.02282],
      [-3.40610, 56.02283],
      [-3.40612, 56.02277],
      [-3.40613, 56.02273],
      [-3.40616, 56.02271],
      [-3.40616, 56.02269],
      [-3.40618, 56.02263],
    ],
  },
};

function parseStages(markdown) {
  const stages = [];
  for (const line of markdown.split(/\r?\n/)) {
    const idMatch = /^\|\s*(\d+[a-z]?)\s*\|/.exec(line);
    if (!idMatch) continue;
    const cells = line.split("|").map((c) => c.trim());
    // ["", id, stage, miles, cumulative, est. time, car, morning, map, photos, ""]
    const id = idMatch[1];
    const day = Number(id.match(/^\d+/)[0]);
    if (!Number.isInteger(day) || day < 1) continue;
    // Other tables in the document also start rows with numbers; only the
    // walking-stage table has an arrow in the Stage column.
    if (!cells[2] || !cells[2].includes("→")) continue;
    const [from, to] = cells[2].split("→").map((s) => s.trim());
    const mileage = /^(\d+(?:\.\d+)?)(?:\s+\((\d+(?:\.\d+)?) planned\))?$/.exec(
      cells[3],
    );
    if (!mileage) {
      throw new Error(`Invalid mileage for day ${id}: "${cells[3]}"`);
    }
    const cumulative = Number(cells[4]);
    if (!Number.isFinite(cumulative)) {
      throw new Error(`Invalid cumulative mileage for day ${id}: "${cells[4]}"`);
    }
    stages.push({
      id,
      day,
      alt: id !== String(day),
      from,
      to,
      miles: Number(mileage[2] ?? mileage[1]),
      cumulative,
      estTime: cells[5],
      car: cells[6],
      morning: cells[7],
    });
  }
  if (!stages.length) throw new Error("No stage rows found in itinerary.md");
  stages.sort(
    (a, b) =>
      a.day - b.day ||
      Number(a.alt) - Number(b.alt) ||
      a.id.localeCompare(b.id),
  );
  return stages;
}

const toRad = (deg) => (deg * Math.PI) / 180;

function haversineMetres(a, b) {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(s));
}

function flattenRoute(route) {
  // Waymarked Trails returns Web Mercator [x, y]; convert to [lon, lat].
  const R = 6378137;
  const points = [];
  for (const segment of route.route.main) {
    for (const way of segment.ways) {
      for (const [x, y] of way.geometry.coordinates) {
        points.push([
          (x / R) * (180 / Math.PI),
          (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI),
        ]);
      }
    }
  }
  return points;
}

function parseGpxTrack(xml) {
  // OS Maps exports a <trk>; fall back to route points if a track is absent.
  const blocks =
    xml.match(/<trkpt\b[^>]*>/g) ?? xml.match(/<rtept\b[^>]*>/g) ?? [];
  const points = [];
  for (const block of blocks) {
    const lat = /\blat="([^"]+)"/.exec(block);
    const lon = /\blon="([^"]+)"/.exec(block);
    if (lat && lon) points.push([Number(lon[1]), Number(lat[1])]);
  }
  return points.filter(
    ([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat),
  );
}

async function actualTracks() {
  const files = new Map();
  let entries;
  try {
    entries = await readdir(ACTUAL_DIR);
  } catch {
    return files;
  }
  for (const file of entries.sort()) {
    const match = /^day-(\d{2})-.+\.gpx$/i.exec(file);
    if (!match) continue;
    const day = Number(match[1]);
    if (files.has(day)) {
      throw new Error(`More than one actual GPX for day ${day} in ${ACTUAL_DIR}`);
    }
    files.set(day, path.join(ACTUAL_DIR, file));
  }
  return files;
}

function dedupe(points, toleranceMetres = 0.5) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (haversineMetres(out[out.length - 1], points[i]) > toleranceMetres) {
      out.push(points[i]);
    }
  }
  return out;
}

function pointSegmentDistanceM(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function simplify(points, toleranceMetres) {
  if (points.length < 3) return points;
  const lat0 = toRad(points[0][1]);
  const kx = 111320 * Math.cos(lat0);
  const ky = 110540;
  const xy = points.map(([lon, lat]) => [lon * kx, lat * ky]);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxDistance = -1;
    let index = -1;
    for (let i = a + 1; i < b; i++) {
      const d = pointSegmentDistanceM(xy[i], xy[a], xy[b]);
      if (d > maxDistance) {
        maxDistance = d;
        index = i;
      }
    }
    if (maxDistance > toleranceMetres && index !== -1) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function nearestIndex(points, target, fromIndex) {
  let best = { distance: Infinity, index: fromIndex };
  for (let i = fromIndex; i < points.length; i++) {
    const d = haversineMetres(points[i], target);
    if (d < best.distance) best = { distance: d, index: i };
  }
  return best;
}

const round5 = (n) => Math.round(n * 1e5) / 1e5;

function slug(value) {
  return String(value)
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function gpxFilename(feature) {
  const p = feature.properties;
  const id = String(p.id ?? p.day).padStart(2, "0");
  return `day-${id}-${slug(p.from)}-to-${slug(p.to)}.gpx`;
}

function buildGpx(feature) {
  const p = feature.properties;
  const id = p.id ?? p.day;
  const name = `Day ${id} · ${p.from} → ${p.to}`;
  const stageNote = p.alt
    ? `alternative to stage ${p.day}`
    : `stage ${id} of 13`;
  const desc = p.actual
    ? `Fife Coastal Path, ${stageNote}: ${p.from} to ${p.to}, ` +
      `actual walked track (${p.geometryMiles} miles; ${p.miles} planned). ` +
      `Recorded on the walk, so it may include detours from the planned line. ` +
      `Stage map: ${SITE}/map.html?day=${id}`
    : `Fife Coastal Path, ${stageNote}: ${p.from} to ${p.to}, ` +
      `${p.miles} planned miles. Route traced from the signed path in ` +
      `OpenStreetMap (ODbL); the walked line may differ slightly from the ` +
      `planned mileage. Stage map: ${SITE}/map.html?day=${id}`;
  const points = feature.geometry.coordinates
    .map(
      ([lon, lat]) =>
        `    <rtept lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}" />`,
    )
    .join("\n");

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<gpx version="1.1" creator="glennh/routes" ` +
    `xmlns="http://www.topografix.com/GPX/1/1" ` +
    `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ` +
    `xsi:schemaLocation="http://www.topografix.com/GPX/1/1 ` +
    `http://www.topografix.com/GPX/1/1/gpx.xsd">\n` +
    `  <metadata>\n` +
    `    <name>${xmlEscape(name)}</name>\n` +
    `    <desc>${xmlEscape(desc)}</desc>\n` +
    `  </metadata>\n` +
    `  <rte>\n` +
    `    <name>${xmlEscape(name)}</name>\n` +
    `    <type>hiking</type>\n` +
    `${points}\n` +
    `  </rte>\n` +
    `</gpx>\n`
  );
}

async function main() {
  const markdown = await readFile(ITINERARY, "utf8");
  const stages = parseStages(markdown);
  console.log(`Parsed ${stages.length} stages from itinerary.md`);

  const response = await fetch(ROUTE_URL, {
    headers: { "User-Agent": "glennh-routes-map-builder/1.0" },
  });
  if (!response.ok) throw new Error(`Waymarked Trails ${response.status}`);
  const route = await response.json();

  const all = dedupe(flattenRoute(route));
  const cumulative = [0];
  for (let i = 1; i < all.length; i++) {
    cumulative.push(cumulative[i - 1] + haversineMetres(all[i - 1], all[i]));
  }
  console.log(
    `Route: ${all.length} points, ${(cumulative.at(-1) / 1000).toFixed(1)} km`,
  );

  const actualFiles = await actualTracks();
  if (actualFiles.size) {
    console.log(
      `Actual tracks: day ${[...actualFiles.keys()].sort((a, b) => a - b).join(", ")}`,
    );
  }

  const features = [];
  let boundary = 0;
  let expectedFrom = null;

  for (let s = 0; s < stages.length; s++) {
    const stage = stages[s];
    const connector = OFFROUTE_CONNECTORS[stage.to];
    if (!stage.alt && expectedFrom && stage.from !== expectedFrom) {
      throw new Error(
        `Day ${stage.id} starts at "${stage.from}" but previous day ended at "${expectedFrom}"`,
      );
    }
    const startPoint = WAYPOINTS[stage.from];
    const routeEndName = connector ? connector.from : stage.to;
    const endPoint = WAYPOINTS[routeEndName];
    if (!startPoint) throw new Error(`No waypoint for "${stage.from}"`);
    if (!endPoint) throw new Error(`No waypoint for "${routeEndName}"`);

    let startIndex;
    let endIndex;
    if (stage.alt) {
      const start = nearestIndex(all, startPoint, 0).index;
      startIndex = start;
      endIndex = nearestIndex(all, endPoint, startIndex + 1).index;
    } else {
      if (s === 0) {
        startIndex = 0;
      } else {
        startIndex = nearestIndex(all, startPoint, boundary).index;
      }
      if (s === stages.length - 1) {
        endIndex = all.length - 1;
      } else {
        endIndex = nearestIndex(all, endPoint, startIndex + 1).index;
      }
    }
    if (endIndex <= startIndex) {
      throw new Error(`Day ${stage.id}: empty slice`);
    }

    const startOffset = haversineMetres(all[startIndex], startPoint);
    const endOffset = haversineMetres(all[endIndex], endPoint);
    let slice = dedupe(all.slice(startIndex, endIndex + 1));
    let lengthKm = (cumulative[endIndex] - cumulative[startIndex]) / 1000;

    if (connector) {
      const linkPoints = dedupe([slice[slice.length - 1], ...connector.points]);
      for (let i = 1; i < linkPoints.length; i++) {
        lengthKm += haversineMetres(linkPoints[i - 1], linkPoints[i]) / 1000;
      }
      slice = dedupe(slice.concat(linkPoints));
    }

    // A recorded walk replaces the planned line for that day.
    const actualFile = stage.alt ? null : actualFiles.get(stage.day);
    if (actualFile) {
      const track = dedupe(parseGpxTrack(await readFile(actualFile, "utf8")));
      if (track.length < 2) {
        throw new Error(`Day ${stage.id}: no track points in ${actualFile}`);
      }
      slice = track;
      lengthKm = 0;
      for (let i = 1; i < track.length; i++) {
        lengthKm += haversineMetres(track[i - 1], track[i]) / 1000;
      }
    }

    const simplified = simplify(slice, SIMPLIFY_METRES);
    const gpxFile = gpxFilename({
      properties: { id: stage.id, day: stage.day, from: stage.from, to: stage.to },
    });

    features.push({
      type: "Feature",
      properties: {
        id: stage.id,
        day: stage.day,
        from: stage.from,
        to: stage.to,
        miles: stage.miles,
        cumulative: stage.cumulative,
        estTime: stage.estTime,
        car: stage.car,
        morning: stage.morning,
        start: slice[0].map(round5),
        end: slice[slice.length - 1].map(round5),
        geometryMiles: Math.round((lengthKm * 0.621371) * 10) / 10,
        gpx: "fife-coastal-path/gpx/" + gpxFile,
        ...(stage.alt ? { alt: true } : {}),
        ...(actualFile ? { actual: true } : {}),
      },
      geometry: {
        type: "LineString",
        coordinates: simplified.map(([lon, lat]) => [round5(lon), round5(lat)]),
      },
    });

    console.log(
      `Day ${String(stage.id).padEnd(3)} ${stage.from} -> ${stage.to}: ` +
        `${stage.miles} mi` +
        (actualFile
          ? `, actual track ${(lengthKm * 0.621371).toFixed(1)} mi, ${simplified.length} points`
          : ` (geometry ${(lengthKm * 0.621371).toFixed(1)} mi), ` +
            `${simplified.length} points, endpoints ` +
            `${startOffset.toFixed(0)}/${endOffset.toFixed(0)} m off`),
    );
    if (!stage.alt) {
      boundary = endIndex;
      expectedFrom = stage.to;
    }
  }

  const geojson = {
    type: "FeatureCollection",
    metadata: {
      name: "Fife Coastal Path — daily stage tracks",
      source: "OpenStreetMap contributors, via Waymarked Trails",
      license: "ODbL 1.0",
      route: "https://hiking.waymarkedtrails.org/#route?id=10841122",
      actualStages: features
        .filter((f) => f.properties.actual)
        .map((f) => f.properties.day),
    },
    features,
  };
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(geojson) + "\n");
  console.log(`Wrote ${path.relative(ROOT, OUT)} (${features.length} features)`);

  // Clean, schema-valid GPX 1.1 routes for importing into OS Maps/AllTrails.
  // OS Maps imports <rte> route points and ignores <trk> tracks ("no routes
  // found"). Deliberately no <wpt> elements: the official FCCT file includes
  // waypoints with empty lat/lon, which strict importers reject as invalid GPX.
  await mkdir(GPX_DIR, { recursive: true });
  const written = new Set();
  for (const feature of features) {
    const file = gpxFilename(feature);
    await writeFile(path.join(GPX_DIR, file), buildGpx(feature));
    written.add(file);
  }
  for (const file of await readdir(GPX_DIR)) {
    if (file.endsWith(".gpx") && !written.has(file)) {
      await unlink(path.join(GPX_DIR, file));
    }
  }
  console.log(
    `Wrote ${written.size} GPX files in ${path.relative(ROOT, GPX_DIR)}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
