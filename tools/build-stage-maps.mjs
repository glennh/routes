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
};

function parseStages(markdown) {
  const stages = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (!/^\|\s*\d+\s*\|/.test(line)) continue;
    const cells = line.split("|").map((c) => c.trim());
    // ["", day, stage, miles, cumulative, car, morning, map, ""]
    const day = Number(cells[1]);
    if (!Number.isInteger(day) || day < 1) continue;
    // Other tables in the document also start rows with numbers; only the
    // walking-stage table has an arrow in the Stage column.
    if (!cells[2] || !cells[2].includes("→")) continue;
    const [from, to] = cells[2].split("→").map((s) => s.trim());
    const mileage = /^(\d+(?:\.\d+)?)(?:\s+\((\d+(?:\.\d+)?) planned\))?$/.exec(
      cells[3],
    );
    if (!mileage) {
      throw new Error(`Invalid mileage for day ${day}: "${cells[3]}"`);
    }
    stages.push({
      day,
      from,
      to,
      miles: Number(mileage[2] ?? mileage[1]),
      cumulative: Number(cells[4]),
      car: cells[5],
      morning: cells[6],
    });
  }
  if (!stages.length) throw new Error("No stage rows found in itinerary.md");
  stages.sort((a, b) => a.day - b.day);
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
  const day = String(p.day).padStart(2, "0");
  return `day-${day}-${slug(p.from)}-to-${slug(p.to)}.gpx`;
}

function buildGpx(feature) {
  const p = feature.properties;
  const name = `Day ${p.day} · ${p.from} → ${p.to}`;
  const desc = p.actual
    ? `Fife Coastal Path, stage ${p.day} of 13: ${p.from} to ${p.to}, ` +
      `actual walked track (${p.geometryMiles} miles; ${p.miles} planned). ` +
      `Recorded on the walk, so it may include detours from the planned line. ` +
      `Stage map: ${SITE}/map.html?day=${p.day}`
    : `Fife Coastal Path, stage ${p.day} of 13: ${p.from} to ${p.to}, ` +
      `${p.miles} planned miles. Route traced from the signed path in ` +
      `OpenStreetMap (ODbL); the walked line may differ slightly from the ` +
      `planned mileage. Stage map: ${SITE}/map.html?day=${p.day}`;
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
    if (expectedFrom && stage.from !== expectedFrom) {
      throw new Error(
        `Day ${stage.day} starts at "${stage.from}" but previous day ended at "${expectedFrom}"`,
      );
    }
    const startPoint = WAYPOINTS[stage.from];
    const endPoint = WAYPOINTS[stage.to];
    if (!startPoint) throw new Error(`No waypoint for "${stage.from}"`);
    if (!endPoint) throw new Error(`No waypoint for "${stage.to}"`);

    let startIndex;
    let endIndex;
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
    if (endIndex <= startIndex) {
      throw new Error(`Day ${stage.day}: empty slice`);
    }

    const startOffset = haversineMetres(all[startIndex], startPoint);
    const endOffset = haversineMetres(all[endIndex], endPoint);
    let slice = dedupe(all.slice(startIndex, endIndex + 1));
    let lengthKm = (cumulative[endIndex] - cumulative[startIndex]) / 1000;

    // A recorded walk replaces the planned line for that day.
    const actualFile = actualFiles.get(stage.day);
    if (actualFile) {
      const track = dedupe(parseGpxTrack(await readFile(actualFile, "utf8")));
      if (track.length < 2) {
        throw new Error(`Day ${stage.day}: no track points in ${actualFile}`);
      }
      slice = track;
      lengthKm = 0;
      for (let i = 1; i < track.length; i++) {
        lengthKm += haversineMetres(track[i - 1], track[i]) / 1000;
      }
    }

    const simplified = simplify(slice, SIMPLIFY_METRES);
    const gpxFile = gpxFilename({
      properties: { day: stage.day, from: stage.from, to: stage.to },
    });

    features.push({
      type: "Feature",
      properties: {
        day: stage.day,
        from: stage.from,
        to: stage.to,
        miles: stage.miles,
        cumulative: stage.cumulative,
        car: stage.car,
        morning: stage.morning,
        start: slice[0].map(round5),
        end: slice[slice.length - 1].map(round5),
        geometryMiles: Math.round((lengthKm * 0.621371) * 10) / 10,
        gpx: "fife-coastal-path/gpx/" + gpxFile,
        ...(actualFile ? { actual: true } : {}),
      },
      geometry: {
        type: "LineString",
        coordinates: simplified.map(([lon, lat]) => [round5(lon), round5(lat)]),
      },
    });

    console.log(
      `Day ${String(stage.day).padStart(2)} ${stage.from} -> ${stage.to}: ` +
        `${stage.miles} mi` +
        (actualFile
          ? `, actual track ${(lengthKm * 0.621371).toFixed(1)} mi, ${simplified.length} points`
          : ` (geometry ${(lengthKm * 0.621371).toFixed(1)} mi), ` +
            `${simplified.length} points, endpoints ` +
            `${startOffset.toFixed(0)}/${endOffset.toFixed(0)} m off`),
    );
    boundary = endIndex;
    expectedFrom = stage.to;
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
