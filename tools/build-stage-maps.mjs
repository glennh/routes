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

// Alternate walking routes that replace a stage with a direct route to an
// alternative endpoint. Day 2a goes directly from Charlestown to Ferrytoll
// Park & Ride rather than following the coastal path to Inverkeithing.
// Traced with OpenStreetMap foot routing (GraphHopper).
const ALT_ROUTES = {
  "Ferrytoll Park & Ride": {
    from: "Charlestown",
    points: [
      [-3.493543, 56.035335],
      [-3.491902, 56.035048],
      [-3.491126, 56.034923],
      [-3.490884, 56.034898],
      [-3.490574, 56.034868],
      [-3.490018, 56.034835],
      [-3.489596, 56.034817],
      [-3.48848, 56.034778],
      [-3.488293, 56.034839],
      [-3.48801, 56.034862],
      [-3.487772, 56.034863],
      [-3.487293, 56.034823],
      [-3.486835, 56.034775],
      [-3.486515, 56.034744],
      [-3.486213, 56.0347],
      [-3.485824, 56.034632],
      [-3.48558, 56.034573],
      [-3.485485, 56.034581],
      [-3.485414, 56.03458],
      [-3.48488, 56.034569],
      [-3.483981, 56.034528],
      [-3.483536, 56.034498],
      [-3.483275, 56.034472],
      [-3.483031, 56.03444],
      [-3.482905, 56.034414],
      [-3.482798, 56.034376],
      [-3.482404, 56.034169],
      [-3.482282, 56.034072],
      [-3.482099, 56.033907],
      [-3.481999, 56.033905],
      [-3.48179, 56.033905],
      [-3.48159, 56.033935],
      [-3.481364, 56.033972],
      [-3.481227, 56.033995],
      [-3.480056, 56.034202],
      [-3.479719, 56.034261],
      [-3.47936, 56.034316],
      [-3.479194, 56.034327],
      [-3.478681, 56.034309],
      [-3.478458, 56.034339],
      [-3.478268, 56.034384],
      [-3.478061, 56.034466],
      [-3.477521, 56.034712],
      [-3.477356, 56.03479],
      [-3.47727, 56.034832],
      [-3.477094, 56.034919],
      [-3.476829, 56.035027],
      [-3.476521, 56.035113],
      [-3.475815, 56.035245],
      [-3.475688, 56.035271],
      [-3.475439, 56.035315],
      [-3.474439, 56.035489],
      [-3.474018, 56.035564],
      [-3.473152, 56.035719],
      [-3.472921, 56.035703],
      [-3.472288, 56.035801],
      [-3.472118, 56.035831],
      [-3.471795, 56.03592],
      [-3.471611, 56.035996],
      [-3.471405, 56.036142],
      [-3.471335, 56.036237],
      [-3.471287, 56.036263],
      [-3.470995, 56.036446],
      [-3.470776, 56.036601],
      [-3.470556, 56.036774],
      [-3.470147, 56.037114],
      [-3.469727, 56.03749],
      [-3.469446, 56.037701],
      [-3.469202, 56.037827],
      [-3.46897, 56.037945],
      [-3.468884, 56.03798],
      [-3.468437, 56.03773],
      [-3.46781, 56.037422],
      [-3.467061, 56.037147],
      [-3.465407, 56.036688],
      [-3.464465, 56.036485],
      [-3.46394, 56.036389],
      [-3.460834, 56.035946],
      [-3.460859, 56.035896],
      [-3.460816, 56.035835],
      [-3.459283, 56.035566],
      [-3.458362, 56.035441],
      [-3.458221, 56.035416],
      [-3.458126, 56.035363],
      [-3.458098, 56.035287],
      [-3.457916, 56.035276],
      [-3.457784, 56.035264],
      [-3.457732, 56.03531],
      [-3.457657, 56.035354],
      [-3.457565, 56.035375],
      [-3.457492, 56.035384],
      [-3.456965, 56.035357],
      [-3.455308, 56.035354],
      [-3.45291, 56.035335],
      [-3.452323, 56.035338],
      [-3.451857, 56.035377],
      [-3.451064, 56.035476],
      [-3.450697, 56.035505],
      [-3.450233, 56.035525],
      [-3.449524, 56.035553],
      [-3.448219, 56.035598],
      [-3.446895, 56.035642],
      [-3.446424, 56.035663],
      [-3.445585, 56.035752],
      [-3.444197, 56.035905],
      [-3.441863, 56.036149],
      [-3.43938, 56.036408],
      [-3.439324, 56.036265],
      [-3.439299, 56.036238],
      [-3.43926, 56.036218],
      [-3.439199, 56.036201],
      [-3.439106, 56.036177],
      [-3.438917, 56.036138],
      [-3.438891, 56.036122],
      [-3.438872, 56.036098],
      [-3.438868, 56.036074],
      [-3.438845, 56.035578],
      [-3.438842, 56.03553],
      [-3.43884, 56.035472],
      [-3.438627, 56.035471],
      [-3.438484, 56.03546],
      [-3.438337, 56.035442],
      [-3.438228, 56.035421],
      [-3.438164, 56.035405],
      [-3.438116, 56.035376],
      [-3.438101, 56.035342],
      [-3.438117, 56.035294],
      [-3.438135, 56.035244],
      [-3.43816, 56.035176],
      [-3.438181, 56.035065],
      [-3.438195, 56.034981],
      [-3.438236, 56.034646],
      [-3.43824, 56.034614],
      [-3.438247, 56.034459],
      [-3.438251, 56.0344],
      [-3.438217, 56.034315],
      [-3.438119, 56.034188],
      [-3.437914, 56.034196],
      [-3.437864, 56.034189],
      [-3.437819, 56.034176],
      [-3.437315, 56.033501],
      [-3.437314, 56.03348],
      [-3.437309, 56.033399],
      [-3.437123, 56.033075],
      [-3.436584, 56.032121],
      [-3.436482, 56.032033],
      [-3.435987, 56.031208],
      [-3.435954, 56.031177],
      [-3.435869, 56.03114],
      [-3.435809, 56.031117],
      [-3.435789, 56.031099],
      [-3.435779, 56.031078],
      [-3.435777, 56.031055],
      [-3.435791, 56.031026],
      [-3.435728, 56.031013],
      [-3.435465, 56.03083],
      [-3.435015, 56.030604],
      [-3.435087, 56.03055],
      [-3.435131, 56.030499],
      [-3.435288, 56.030266],
      [-3.4353, 56.030194],
      [-3.435275, 56.03012],
      [-3.435136, 56.029887],
      [-3.434906, 56.029505],
      [-3.434679, 56.029141],
      [-3.434653, 56.029094],
      [-3.43447, 56.028767],
      [-3.434469, 56.028737],
      [-3.434533, 56.028596],
      [-3.434321, 56.028566],
      [-3.434105, 56.028535],
      [-3.433892, 56.028517],
      [-3.433794, 56.028509],
      [-3.433784, 56.028462],
      [-3.433637, 56.0284],
      [-3.432907, 56.028429],
      [-3.432884, 56.028287],
      [-3.432884, 56.028199],
      [-3.432509, 56.028159],
      [-3.432461, 56.028125],
      [-3.432396, 56.028102],
      [-3.432248, 56.028022],
      [-3.432208, 56.028002],
      [-3.432106, 56.02796],
      [-3.431906, 56.027885],
      [-3.431642, 56.027828],
      [-3.431331, 56.027759],
      [-3.428794, 56.027083],
      [-3.428818, 56.027051],
      [-3.428026, 56.026815],
      [-3.425866, 56.026192],
      [-3.424917, 56.025908],
      [-3.421477, 56.024877],
      [-3.420843, 56.024456],
      [-3.420655, 56.024352],
      [-3.420445, 56.024274],
      [-3.420257, 56.024221],
      [-3.418932, 56.023906],
      [-3.417614, 56.02354],
      [-3.416994, 56.023289],
      [-3.416738, 56.023133],
      [-3.416304, 56.022848],
      [-3.416016, 56.022626],
      [-3.416012, 56.022602],
      [-3.416024, 56.022583],
      [-3.416046, 56.022567],
      [-3.415959, 56.022487],
      [-3.415905, 56.022497],
      [-3.415852, 56.022499],
      [-3.415799, 56.022494],
      [-3.415731, 56.022476],
      [-3.415611, 56.022422],
      [-3.41489, 56.022056],
      [-3.414742, 56.021948],
      [-3.414313, 56.02167],
      [-3.414178, 56.021565],
      [-3.413801, 56.02121],
      [-3.413774, 56.021147],
      [-3.413658, 56.021155],
      [-3.413587, 56.02117],
      [-3.413529, 56.02113],
      [-3.413469, 56.02116],
      [-3.413396, 56.021195],
      [-3.413307, 56.021162],
      [-3.413224, 56.021149],
      [-3.413122, 56.021151],
      [-3.41254, 56.021215],
      [-3.412216, 56.021262],
      [-3.411972, 56.021275],
      [-3.410994, 56.021355],
      [-3.410894, 56.021359],
      [-3.410757, 56.021381],
      [-3.410692, 56.021409],
      [-3.410648, 56.021437],
      [-3.410616, 56.02147],
      [-3.410601, 56.021516],
      [-3.410524, 56.021518],
      [-3.410463, 56.02152],
      [-3.410458, 56.021467],
      [-3.410344, 56.021477],
      [-3.410227, 56.021488],
      [-3.410176, 56.021468],
      [-3.410098, 56.021445],
      [-3.410001, 56.021436],
      [-3.409652, 56.021461],
      [-3.409413, 56.021486],
      [-3.409195, 56.02155],
      [-3.40907, 56.02162],
      [-3.409007, 56.021681],
      [-3.40896, 56.021756],
      [-3.408873, 56.021838],
      [-3.408762, 56.021924],
      [-3.408653, 56.022029],
      [-3.40862, 56.022099],
      [-3.408632, 56.022194],
      [-3.408523, 56.022201],
      [-3.408431, 56.02221],
      [-3.408391, 56.022051],
      [-3.408338, 56.022018],
      [-3.408064, 56.022015],
      [-3.407231, 56.022041],
      [-3.40717, 56.022072],
      [-3.407084, 56.0221],
      [-3.406996, 56.022117],
      [-3.407056, 56.022169],
      [-3.406998, 56.022189],
      [-3.406945, 56.022207],
      [-3.406854, 56.022155],
      [-3.40682, 56.022189],
      [-3.406854, 56.022225],
      [-3.406879, 56.022294],
      [-3.406877, 56.022362],
      [-3.406848, 56.022435],
      [-3.406761, 56.022543],
      [-3.406685, 56.022588],
      [-3.406626, 56.022602],
      [-3.406559, 56.022607],
      [-3.406485, 56.022598],
      [-3.406493, 56.02257],
      [-3.406368, 56.022592],
      [-3.406189, 56.0226],
      [-3.406181, 56.02263],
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
    : p.alt
      ? `Fife Coastal Path, ${stageNote}: ${p.from} to ${p.to}, ` +
        `${p.miles} planned miles. Direct walking route to the alternative ` +
        `endpoint through OpenStreetMap (ODbL); the walked line may differ ` +
        `slightly from the planned mileage. Stage map: ${SITE}/map.html?day=${id}`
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
    const altRoute = stage.alt ? ALT_ROUTES[stage.to] : null;
    if (stage.alt && !altRoute) {
      throw new Error(`No alternate route for day ${stage.id} to "${stage.to}"`);
    }
    if (altRoute && altRoute.from !== stage.from) {
      throw new Error(
        `Day ${stage.id} alternate route starts at "${altRoute.from}", not "${stage.from}"`,
      );
    }
    if (!stage.alt && expectedFrom && stage.from !== expectedFrom) {
      throw new Error(
        `Day ${stage.id} starts at "${stage.from}" but previous day ended at "${expectedFrom}"`,
      );
    }

    let slice;
    let lengthKm;
    let startOffset = 0;
    let endOffset = 0;
    let startIndex = null;
    let endIndex = null;
    const actualFile = stage.alt ? null : actualFiles.get(stage.day);

    if (altRoute) {
      slice = dedupe(altRoute.points);
      if (slice.length < 2) {
        throw new Error(`Day ${stage.id}: no points in alternate route`);
      }
      lengthKm = 0;
      for (let i = 1; i < slice.length; i++) {
        lengthKm += haversineMetres(slice[i - 1], slice[i]) / 1000;
      }
    } else {
      const startPoint = WAYPOINTS[stage.from];
      const endPoint = WAYPOINTS[stage.to];
      if (!startPoint) throw new Error(`No waypoint for "${stage.from}"`);
      if (!endPoint) throw new Error(`No waypoint for "${stage.to}"`);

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
        throw new Error(`Day ${stage.id}: empty slice`);
      }

      startOffset = haversineMetres(all[startIndex], startPoint);
      endOffset = haversineMetres(all[endIndex], endPoint);
      slice = dedupe(all.slice(startIndex, endIndex + 1));
      lengthKm = (cumulative[endIndex] - cumulative[startIndex]) / 1000;

      // A recorded walk replaces the planned line for that day.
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
