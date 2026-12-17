// Builds the relief map of the coast between Levanto and La Spezia from open data, and the lines the start page draws on it.
//
//   node scripts/map/build.js <data dir> <out dir> [width]        (needs the Chromium of Playwright: npx playwright install chromium)
//
// <data dir>/tiles/12-<x>-<y>.png   elevation, 20 "Terrarium" tiles of the Terrain Tiles open data set (x 2156 to 2160, y 1485 to 1488):
//                                   https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/<x>/<y>.png
// <data dir>/osm/qa.json            OpenStreetMap: the answer of an Overpass API server to scripts/map/query.overpassql
//                                   (coastline, railway, stations, places, beaches, rivers, main roads)
// <data dir>/osm/qb.json, qc.json   optional: building outlines and built-up land (ways with their geometry); without them
//                                   the settlements are soft patches around the place points
//
// It writes <out dir>/coast.png and <out dir>/overlay.json. The page uses the picture 2700 wide, a small copy of it and a
// finer one, 3600 wide, that shows the same land, as WebP in public/img/levanto/map/:
//   cwebp -q 82 -m 6 coast.png -o coast.webp;  cwebp -q 80 -m 6 -resize 1500 0 coast.png -o coast-1500.webp
// The finer picture is a second run with width 3600 into another folder (its overlay.json is in pixels of that picture: not for the page):
//   node scripts/map/build.js <data dir> <other dir> 3600;  cwebp -q 80 -m 6 <other dir>/coast.png -o coast-3600.webp
// overlay.json holds what public/levanto.html carries in its map block: the railway as paths and every stop's position
// (pixels of the 2700 picture) and its place along the line. The painting itself is scripts/map/paint.js, in a blank page of
// a headless browser; its colours and light are in scripts/map/look.json. Nothing is loaded from the network.
// Credits the page must show: (c) OpenStreetMap contributors (ODbL), and for the elevation the sources of Terrain Tiles
// (Copernicus EU-DEM, NOAA ETOPO1, USGS SRTM): https://github.com/tilezen/joerd/blob/master/docs/attribution.md
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
const here = path.dirname(fileURLToPath(import.meta.url));
const [dataDir, outDir, width] = process.argv.slice(2);
if (!dataDir || !outDir) { console.error("usage: node scripts/map/build.js <data dir> <out dir> [width]"); process.exit(1); }

/* ---- the frame: Web Mercator like the tiles, north up ---- */
const Z = 12, X0 = 2156, Y0 = 1485, NX = 5, NY = 4;
const BBOX = { w: 9.515, e: 9.885, s: 44.035, n: 44.225 }, W = +width || 2700;
const mx = lon => ((lon + 180) / 360 * 2 ** Z - X0) * 256;
const my = lat => ((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** Z - Y0) * 256;
const x0 = mx(BBOX.w), y0 = my(BBOX.n), S = W / (mx(BBOX.e) - x0), H = Math.round((my(BBOX.s) - y0) * S);
const px = (lon, lat) => [(mx(lon) - x0) * S, (my(lat) - y0) * S];
const cell = 156543.03392 * Math.cos(((BBOX.s + BBOX.n) / 2) * Math.PI / 180) / 2 ** Z / S; // metres per pixel of the picture
const r1 = v => Math.round(v * 10) / 10;

/* ---- OpenStreetMap ---- */
const read = f => { try { const d = JSON.parse(fs.readFileSync(path.join(dataDir, "osm", f), "utf8")); return d.elements || []; } catch { return []; } };
const els = read("qa.json"), blds = read("qb.json"), uses = read("qc.json");
const flat = geom => { const a = []; for (const p of geom) { const [x, y] = px(p.lon, p.lat); a.push(r1(x), r1(y)); } return a; };
const near = l => { for (let i = 0; i < l.length; i += 2) if (l[i] > -60 && l[i] < W + 60 && l[i + 1] > -60 && l[i + 1] < H + 60) return true; return false; };
const ways = els.filter(e => e.type === "way" && e.geometry), tag = (e, k) => (e.tags || {})[k];
const coast = ways.filter(e => tag(e, "natural") === "coastline").map(e => flat(e.geometry));
const beaches = ways.filter(e => tag(e, "natural") === "beach").map(e => flat(e.geometry)).filter(near);
const rivers = ways.filter(e => tag(e, "waterway") === "river").map(e => flat(e.geometry)).filter(near);
const roadsOf = kinds => ways.filter(e => kinds.includes(tag(e, "highway")) && tag(e, "tunnel") !== "yes" && !tag(e, "covered")).map(e => flat(e.geometry)).filter(near);
const roads = { motorway: roadsOf(["motorway", "trunk"]), primary: roadsOf(["primary"]), secondary: roadsOf(["secondary"]), tertiary: roadsOf(["tertiary"]) };
const buildings = blds.filter(e => e.type === "way" && e.geometry).map(e => flat(e.geometry)).filter(near);
// place points with the radius of their built-up patch: wider for more people, a small one where the number is unknown
const places = els.filter(e => e.type === "node" && ["city", "town", "village"].includes(tag(e, "place"))).map(e => { const [x, y] = px(e.lon, e.lat), pop = +tag(e, "population") || 0;
  return [r1(x), r1(y), Math.round((pop ? 160 + 9 * Math.sqrt(pop) : 300) / cell)]; }).filter(([x, y, r]) => x > -r && y > -r && x < W + r && y < H + r);
const towns = uses.filter(e => e.type === "way" && e.geometry && ["residential", "industrial", "commercial", "retail"].includes(tag(e, "landuse"))).map(e => flat(e.geometry)).filter(near);

/* ---- the railway from Deiva Marina to La Spezia: the shortest way through the tracks ---- */
const node = name => els.find(e => e.type === "node" && (e.tags || {}).railway === "station" && e.tags.name === name);
const place = name => els.find(e => e.type === "node" && (e.tags || {}).place && e.tags.name === name);
const rails = ways.filter(e => tag(e, "railway") === "rail" && !["yard", "siding", "spur"].includes(tag(e, "service")));
const pos = new Map(), adj = new Map();
const metres = (a, b) => { const R = 6371000, f = Math.PI / 180, dLat = (b.lat - a.lat) * f, dLon = (b.lon - a.lon) * f * Math.cos((a.lat + b.lat) / 2 * f); return R * Math.hypot(dLat, dLon); };
for (const w of rails) {
  const tunnel = tag(w, "tunnel") === "yes" || tag(w, "covered") === "yes", cost = tag(w, "service") ? 3 : tag(w, "usage") === "main" ? 1 : 1.3;
  for (let i = 0; i < w.nodes.length; i++) {
    pos.set(w.nodes[i], w.geometry[i]);
    if (!i) continue;
    const a = w.nodes[i - 1], b = w.nodes[i], d = metres(w.geometry[i - 1], w.geometry[i]);
    for (const [u, v] of [[a, b], [b, a]]) { if (!adj.has(u)) adj.set(u, []); adj.get(u).push({ to: v, d, w: d * cost, tunnel }); }
  }
}
const nearestNode = p => { let best = null, bd = 1e9; for (const [id, q] of pos) { const d = metres(p, q); if (d < bd) { bd = d; best = id; } } return { id: best, d: bd }; };
function route(from, to) {
  const dist = new Map([[from, 0]]), prev = new Map(), done = new Set(), heap = [[0, from]];
  while (heap.length) {
    let bi = 0; for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[bi][0]) bi = i;
    const [d, u] = heap.splice(bi, 1)[0]; if (done.has(u)) continue; done.add(u); if (u === to) break;
    for (const e of adj.get(u) || []) { const nd = d + e.w; if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, { u, e }); heap.push([nd, e.to]); } }
  }
  if (!prev.has(to)) throw new Error("no railway route");
  const out = []; for (let v = to; v !== from; v = prev.get(v).u) out.push({ id: v, tunnel: prev.get(v).e.tunnel, d: prev.get(v).e.d });
  out.push({ id: from, tunnel: false, d: 0 }); return out.reverse();
}
const STOPS = [["levanto", "Levanto", "Levanto"], ["monterosso", "Monterosso", "Monterosso al Mare"], ["vernazza", "Vernazza", "Vernazza"], ["corniglia", "Corniglia", "Corniglia"],
  ["manarola", "Manarola", "Manarola"], ["riomaggiore", "Riomaggiore", "Riomaggiore"], ["laspezia", "La Spezia Centrale", "La Spezia"]];
const first = nearestNode(node("Deiva Marina")), last = nearestNode(node("La Spezia Migliarina") || node("La Spezia Centrale"));
const whole = route(first.id, last.id);
// where along it each station lies
let run = 0; const along = whole.map(p => (run += p.d));
const at = st => { let bi = 0, bd = 1e9; whole.forEach((p, i) => { const d = metres(st, pos.get(p.id)); if (d < bd) { bd = d; bi = i; } }); return { i: bi, off: bd }; };
const stops = STOPS.map(([id, station, town]) => { const st = node(station), pl = place(town), a = at(st); return { id, station, town, i: a.i, off: Math.round(a.off), m: along[a.i], st, pl }; });
const iA = stops[0].i, iB = stops[stops.length - 1].i, mA = along[iA], mB = along[iB];
const xy = p => { const [x, y] = px(pos.get(p.id).lon, pos.get(p.id).lat); return [x, y]; };
// Douglas-Peucker on pixel coordinates
function thin(pts, tol) {
  if (pts.length < 3) return pts; const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1; const todo = [[0, pts.length - 1]];
  while (todo.length) { const [a, b] = todo.pop(); let bi = -1, bd = tol; const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > bd) { bd = d; bi = i; } }
    if (bi > 0) { keep[bi] = 1; todo.push([a, bi], [bi, b]); } }
  return pts.filter((_, i) => keep[i]);
}
const d = pts => pts.map(([x, y], i) => (i ? "L" : "M") + r1(x) + " " + r1(y)).join("");
const piece = (a, b) => thin(whole.slice(a, b + 1).map(xy), 0.7);
// runs in the open and runs in tunnels, for the two ways the quiet line is drawn
const runs = { open: [], tunnel: [] };
for (let a = 0; a < whole.length - 1;) {   // edge i joins point i-1 and point i, and whole[i].tunnel says what it is
  const flag = whole[a + 1].tunnel; let b = a + 1;
  while (b + 1 < whole.length && whole[b + 1].tunnel === flag) b++;
  runs[flag ? "tunnel" : "open"].push(d(piece(a, b)));
  a = b;
}
const tunnelShare = whole.slice(iA, iB + 1).reduce((s, p) => s + (p.tunnel ? p.d : 0), 0) / (mB - mA);

const linePts = piece(iA, iB), cum = [0]; for (let i = 1; i < linePts.length; i++) cum.push(cum[i - 1] + Math.hypot(linePts[i][0] - linePts[i - 1][0], linePts[i][1] - linePts[i - 1][1]));
const onLine = ([qx, qy]) => { let best = 0, bd = 1e9; for (let i = 1; i < linePts.length; i++) { const [ax, ay] = linePts[i - 1], [bx, by] = linePts[i], L2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
  const u = Math.max(0, Math.min(1, ((qx - ax) * (bx - ax) + (qy - ay) * (by - ay)) / L2)), d = Math.hypot(ax + u * (bx - ax) - qx, ay + u * (by - ay) - qy); if (d < bd) { bd = d; best = cum[i - 1] + u * Math.sqrt(L2); } }
  return best / cum[cum.length - 1]; };
const overlay = {
  w: W, h: H, bbox: BBOX, metresPerPixel: +cell.toFixed(3),
  stops: stops.map(s => { const [sx, sy] = xy(whole[s.i]); const [px_, py_] = s.pl ? px(s.pl.lon, s.pl.lat) : [sx, sy];
    return { id: s.id, name: s.town, x: r1(px_), y: r1(py_), sx: r1(sx), sy: r1(sy), t: +onLine([sx, sy]).toFixed(4), km: +((s.m - mA) / 1000).toFixed(1) }; }),
  line: d(piece(iA, iB)), before: d(piece(0, iA)), after: d(piece(iB, whole.length - 1)), open: runs.open.join(""), tunnel: runs.tunnel.join(""),
  tunnelShare: +tunnelShare.toFixed(2),
};

/* ---- the picture ---- */
const tiles = [];
for (let tx = 0; tx < NX; tx++) for (let ty = 0; ty < NY; ty++) tiles.push({ tx, ty, b64: fs.readFileSync(path.join(dataDir, "tiles", `${Z}-${X0 + tx}-${Y0 + ty}.png`)).toString("base64") });
const params = JSON.parse(fs.readFileSync(path.join(here, "look.json"), "utf8"));
const data = { W, H, S, x0, y0, NX, NY, cell, tiles, params, coast, beaches, rivers, roads, buildings, towns, places,
  seaSeeds: [px(9.53, 44.05), px(9.60, 44.10), px(9.70, 44.06), px(9.858, 44.078), px(9.87, 44.045)], seaLabel: px(9.688, 44.082),
  probes: [...stops.map(s => [s.town, ...px(s.pl ? s.pl.lon : s.st.lon, s.pl ? s.pl.lat : s.st.lat)]), ["sea SW", ...px(9.53, 44.05)], ["gulf", ...px(9.858, 44.078)], ["M. Malpertuso area", ...px(9.705, 44.155)]] };
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on("console", m => console.log("[page]", m.text())); page.on("pageerror", e => console.log("[page error]", String(e)));
  await page.addScriptTag({ path: path.join(here, "paint.js") });
  const res = await page.evaluate(D => render(D), data);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "coast.png"), Buffer.from(res.png, "base64"));
  fs.writeFileSync(path.join(outDir, "overlay.json"), JSON.stringify(overlay, null, 1));
  console.log(`picture ${W}x${H}, ${cell.toFixed(1)} m per pixel; coast ${coast.length} lines, beaches ${beaches.length}, rivers ${rivers.length}, roads ${Object.values(roads).map(r => r.length).join("/")}, buildings ${buildings.length}, built-up ${towns.length}`);
  console.log("railway:", whole.length, "points,", ((mB - mA) / 1000).toFixed(1), "km Levanto to La Spezia Centrale,", Math.round(tunnelShare * 100) + "% in tunnels; start", Math.round(first.d), "m and end", Math.round(last.d), "m from their stations");
  for (const s of overlay.stops) console.log("  ", s.id.padEnd(12), "t", s.t, "km", s.km, "pin", s.x, s.y, "station", s.sx, s.sy, "off", stops.find(q => q.id === s.id).off, "m");
  console.log(res.log.join(" | ")); console.log("heights (m) and land share at:", res.probe.map(p => p.join(" ")).join("; "));
} finally { await browser.close(); }
