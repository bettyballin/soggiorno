// Runs in a blank Chromium page: paints the relief map from the elevation mosaic and the projected OpenStreetMap lines.
// render(D) returns the picture as a PNG (base64). Nothing here reads the network.
/* global OffscreenCanvas, createImageBitmap */
async function render(D) {
  const { W, H, S, x0, y0, NX, NY, cell } = D, P = D.params;
  const t0 = performance.now(), log = [], lap = what => log.push(what + " " + Math.round(performance.now() - t0) + " ms");
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), mix = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

  /* ---- 1. the elevation mosaic (Terrarium tiles: metres = R*256 + G + B/256 - 32768) ---- */
  const MW = NX * 256, MH = NY * 256, dem = new Float32Array(MW * MH);
  { const c = new OffscreenCanvas(256, 256), g = c.getContext("2d", { willReadFrequently: true });
    for (const t of D.tiles) {
      const bin = Uint8Array.from(atob(t.b64), ch => ch.charCodeAt(0));
      const bm = await createImageBitmap(new Blob([bin], { type: "image/png" }), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      g.clearRect(0, 0, 256, 256); g.drawImage(bm, 0, 0);
      const d = g.getImageData(0, 0, 256, 256).data;
      for (let i = 0; i < 65536; i++) dem[(t.ty * 256 + (i >> 8)) * MW + t.tx * 256 + (i & 255)] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
    } }
  lap("mosaic");

  /* ---- 2. upsampled with a cubic B-spline: smooth first derivatives, so the shading shows no grid ---- */
  // Mitchell-Netravali weights (B = C = 1/3): sharper than a B-spline, still smooth enough for the shading to show no grid
  const mn = x => { x = Math.abs(x); return x < 1 ? (7 * x * x * x - 12 * x * x + 16 / 3) / 6 : x < 2 ? (-7 / 3 * x * x * x + 12 * x * x - 20 * x + 32 / 3) / 6 : 0; };
  const w3 = t => [mn(t + 1), mn(t), mn(1 - t), mn(2 - t)];
  const tmp = new Float32Array(W * MH), E = new Float32Array(W * H);
  for (let x = 0; x < W; x++) {
    const sx = x0 + (x + 0.5) / S - 0.5, ix = Math.floor(sx), w = w3(sx - ix);
    for (let y = 0; y < MH; y++) { let v = 0; for (let k = 0; k < 4; k++) v += w[k] * dem[y * MW + clamp(ix - 1 + k, 0, MW - 1)]; tmp[y * W + x] = v; }
  }
  for (let y = 0; y < H; y++) {
    const sy = y0 + (y + 0.5) / S - 0.5, iy = Math.floor(sy), w = w3(sy - iy);
    const r = [0, 1, 2, 3].map(k => clamp(iy - 1 + k, 0, MH - 1) * W);
    for (let x = 0; x < W; x++) E[y * W + x] = w[0] * tmp[r[0] + x] + w[1] * tmp[r[1] + x] + w[2] * tmp[r[2] + x] + w[3] * tmp[r[3] + x];
  }
  lap("upsampled");

  // box blur, run three times it is close to a Gaussian
  const blur = (src, r, times = 3) => {
    let a = Float32Array.from(src), b = new Float32Array(W * H);
    for (let n = 0; n < times; n++) {
      for (let y = 0; y < H; y++) { let s = 0; const o = y * W;
        for (let x = -r; x <= r; x++) s += a[o + clamp(x, 0, W - 1)];
        for (let x = 0; x < W; x++) { b[o + x] = s / (2 * r + 1); s += a[o + clamp(x + r + 1, 0, W - 1)] - a[o + clamp(x - r, 0, W - 1)]; } }
      for (let x = 0; x < W; x++) { let s = 0;
        for (let y = -r; y <= r; y++) s += b[clamp(y, 0, H - 1) * W + x];
        for (let y = 0; y < H; y++) { a[y * W + x] = s / (2 * r + 1); s += b[clamp(y + r + 1, 0, H - 1) * W + x] - b[clamp(y - r, 0, H - 1) * W + x]; } }
    }
    return a;
  };

  /* ---- 3. land and sea from the coastline: drawn at twice the size, the sea filled in from points known to be water ---- */
  const land = new Float32Array(W * H);
  { const K = 2, c = new OffscreenCanvas(W * K, H * K), g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff"; g.fillRect(0, 0, W * K, H * K); g.strokeStyle = "#000"; g.lineWidth = 2.2; g.lineJoin = "round"; g.lineCap = "round";
    for (const l of D.coast) { g.beginPath(); for (let i = 0; i < l.length; i += 2) i ? g.lineTo(l[i] * K, l[i + 1] * K) : g.moveTo(l[i] * K, l[i + 1] * K); g.stroke(); }
    const im = g.getImageData(0, 0, W * K, H * K).data, WW = W * K, HH = H * K, sea = new Uint8Array(WW * HH), stack = new Int32Array(WW * HH);
    let top = 0;
    for (const [sx, sy] of D.seaSeeds) { const p = Math.round(sy * K) * WW + Math.round(sx * K); if (im[p * 4] > 128 && !sea[p]) { sea[p] = 1; stack[top++] = p; } }
    while (top) {
      const p = stack[--top], x = p % WW, y = (p - x) / WW;
      if (x > 0 && !sea[p - 1] && im[(p - 1) * 4] > 128) { sea[p - 1] = 1; stack[top++] = p - 1; }
      if (x < WW - 1 && !sea[p + 1] && im[(p + 1) * 4] > 128) { sea[p + 1] = 1; stack[top++] = p + 1; }
      if (y > 0 && !sea[p - WW] && im[(p - WW) * 4] > 128) { sea[p - WW] = 1; stack[top++] = p - WW; }
      if (y < HH - 1 && !sea[p + WW] && im[(p + WW) * 4] > 128) { sea[p + WW] = 1; stack[top++] = p + WW; }
    }
    let seaPx = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = (y * K) * WW + x * K, s = sea[q] + sea[q + 1] + sea[q + WW] + sea[q + WW + 1]; land[y * W + x] = 1 - s / 4; seaPx += s / 4; }
    log.push("sea share " + (seaPx / (W * H)).toFixed(3)); }
  lap("land/sea");

  // distance to the coast in pixels, on both sides (two-pass chamfer)
  const dist = inside => {
    const d = new Float32Array(W * H), BIG = 1e9, A = 1, B = Math.SQRT2;
    for (let i = 0; i < W * H; i++) d[i] = inside(i) ? BIG : 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; let v = d[i]; if (!v) continue;
      if (x > 0) v = Math.min(v, d[i - 1] + A); if (y > 0) { v = Math.min(v, d[i - W] + A); if (x > 0) v = Math.min(v, d[i - W - 1] + B); if (x < W - 1) v = Math.min(v, d[i - W + 1] + B); } d[i] = v; }
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const i = y * W + x; let v = d[i]; if (!v) continue;
      if (x < W - 1) v = Math.min(v, d[i + 1] + A); if (y < H - 1) { v = Math.min(v, d[i + W] + A); if (x < W - 1) v = Math.min(v, d[i + W + 1] + B); if (x > 0) v = Math.min(v, d[i + W - 1] + B); } d[i] = v; }
    return d;
  };
  const seaDist = dist(i => land[i] < 0.5), landDist = dist(i => land[i] >= 0.5);
  lap("distances");

  /* ---- 5. texture: value noise in a few octaves ---- */
  const hash = (x, y, s) => { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
  const vnoise = (x, y, s) => { const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    return mix(mix(hash(xi, yi, s), hash(xi + 1, yi, s), u), mix(hash(xi, yi + 1, s), hash(xi + 1, yi + 1, s), u), v); };
  const fbm = (x, y, s, oct = 4) => { let a = 0, amp = 0.5, f = 1, n = 0; for (let o = 0; o < oct; o++) { a += amp * vnoise(x * f, y * f, s + o); n += amp; amp *= 0.5; f *= 2.03; } return a / n; };

  /* ---- 4. light: slope shading, the shape of ridges and valleys, and soft cast shadows ---- */
  // the land's own heights only: under the sea the tiles carry coarse depths that must not tilt the shore
  const Eland = new Float32Array(W * H); for (let i = 0; i < W * H; i++) Eland[i] = land[i] > 0.5 ? Math.max(E[i], 0.5) : 0;
  const Eb = blur(Eland, 1, 1), Es = new Float32Array(W * H);
  // the ground is never as smooth as a 30 m grid: a fine grain, stronger on slopes, that the light can catch (trees, terraces, rock)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (land[i] <= 0.5) { Es[i] = Eb[i]; continue; }
    const xl = x > 0 ? i - 1 : i, xr = x < W - 1 ? i + 1 : i, yu = y > 0 ? i - W : i, yd = y < H - 1 ? i + W : i;
    const sl = Math.min(1, Math.hypot(Eb[xr] - Eb[xl], Eb[yd] - Eb[yu]) / (2 * cell) / 0.5);
    Es[i] = Eb[i] + ((fbm(x / 7.5, y / 7.5, 131, 3) - 0.5) * P.grain * 2.4 + (fbm(x / 2.6, y / 2.6, 151, 2) - 0.5) * P.grain) * (0.35 + 0.65 * sl); }
  const relNear = blur(Es, Math.round(110 / cell)), relFar = blur(Es, Math.round(600 / cell));
  const az = P.lightAz * Math.PI / 180, alt = P.lightAlt * Math.PI / 180;
  const Lx = Math.sin(az) * Math.cos(alt), Ly = -Math.cos(az) * Math.cos(alt), Lz = Math.sin(alt); // x east, y south (image), z up
  // cast shadows on a half-size grid
  const hw = W >> 1, hh = H >> 1, Eh = new Float32Array(hw * hh), sh = new Float32Array(hw * hh);
  for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) Eh[y * hw + x] = Es[(y * 2) * W + x * 2];
  { const salt = P.shadowAlt * Math.PI / 180, dx = Math.sin(az), dy = -Math.cos(az), stepPx = 1.5, rise = Math.tan(salt) * stepPx * cell * 2, N = 150;
    for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
      const e0 = Eh[y * hw + x]; let s = 0;
      for (let k = 1; k <= N; k++) {
        const px = x + dx * stepPx * k, py = y + dy * stepPx * k; if (px < 0 || py < 0 || px >= hw - 1 || py >= hh - 1) break;
        const over = Eh[(py | 0) * hw + (px | 0)] - (e0 + rise * k); if (over > 0) { const v = over / (8 + k * 1.2); if (v > s) s = v; if (s >= 1) break; }
      }
      sh[y * hw + x] = Math.min(1, s);
    } }
  const shadow = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) shadow[y * W + x] = sh[Math.min(hh - 1, y >> 1) * hw + Math.min(hw - 1, x >> 1)];
  const shadowS = blur(shadow, 3, 2);
  lap("light");

  /* ---- 5b. where people live: a soft patch around every place point of the map data, as wide as the place is big ---- */
  const town = new Float32Array(W * H);
  { const c = new OffscreenCanvas(W, H), g = c.getContext("2d", { willReadFrequently: true }); g.globalCompositeOperation = "lighter";
    for (const [px, py, r] of D.places) { const gr = g.createRadialGradient(px, py, 0, px, py, r); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.25, "rgba(255,255,255,0.62)"); gr.addColorStop(0.55, "rgba(255,255,255,0.22)"); gr.addColorStop(0.8, "rgba(255,255,255,0.05)"); gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr; g.beginPath(); g.arc(px, py, r, 0, 7); g.fill(); }
    const d = g.getImageData(0, 0, W, H).data; for (let i = 0; i < W * H; i++) town[i] = d[i * 4 + 3] / 255; }   // the alpha: the colour of a faint white pixel reads as full white
  const ROOFS = P.colors.roofs.map(hex);

  /* ---- 6. colour ---- */
  const C = Object.fromEntries(Object.entries(P.colors).map(([k, v]) => [k, hex(v)]));
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, xl = x > 0 ? x - 1 : x, xr = x < W - 1 ? x + 1 : x, yu = y > 0 ? y - 1 : y, yd = y < H - 1 ? y + 1 : y;
    const l = land[i]; let r, g, b;
    // --- land ---
    let lr = 0, lg = 0, lb = 0;
    if (l > 0) {
      const h = Es[i], gx = (Es[y * W + xr] - Es[y * W + xl]) / ((xr - xl) * cell) * P.zFactor, gy = (Es[yd * W + x] - Es[yu * W + x]) / ((yd - yu) * cell) * P.zFactor;
      const nl = 1 / Math.sqrt(gx * gx + gy * gy + 1), nx = -gx * nl, ny = -gy * nl, nz = nl;
      const slope = Math.atan(Math.sqrt(gx * gx + gy * gy) / P.zFactor) * 180 / Math.PI;
      const lambert = Math.max(0, nx * Lx + ny * Ly + nz * Lz) / Lz;                         // 1 on flat ground
      const fill = Math.max(0, nx * -0.35 + ny * 0.45 + nz * 0.82) / 0.82;                   // a weak second light from the south-west sky
      const ao = clamp(1 + (h - relNear[i]) / 26 * 0.5 + (h - relFar[i]) / 150 * 0.5, 0.55, 1.35);
      let f = (0.50 + 0.42 * lambert + 0.10 * fill) * (0.72 + 0.28 * ao) * (1 - P.shadow * shadowS[i]);
      // what grows there, guessed from height, steepness and the side of the hill
      const n1 = fbm(x / 46, y / 46, 11), n2 = fbm(x / 9, y / 9, 23, 3), n3 = vnoise(x / 2.3, y / 2.3, 41);
      const hh2 = h + (n1 - 0.5) * 90;
      let c = mix3(C.coast, C.low, smooth(8, 90, hh2));
      c = mix3(c, C.mid, smooth(120, 330, hh2));
      c = mix3(c, C.high, smooth(380, 640, hh2));
      c = mix3(c, C.top, smooth(620, 820, hh2));
      const south = clamp(-ny * 2.2, 0, 1);                                                   // slopes that fall to the south are drier
      c = mix3(c, C.dry, south * 0.34 * smooth(4, 16, slope) * (1 - smooth(350, 700, h)));
      c = mix3(c, C.wood, clamp(ny * 2.4, 0, 1) * 0.42 * smooth(6, 20, slope) * smooth(60, 240, h));   // slopes that fall to the north: dense wood
      c = mix3(c, C.field, smooth(0.56, 0.72, fbm(x / 17, y / 17, 61, 3)) * (1 - smooth(9, 21, slope)) * (1 - smooth(260, 520, h)) * 0.5); // clearings, vineyards, olive groves
      c = mix3(c, C.rock, smooth(27, 44, slope) * 0.55);
      c = mix3(c, C.plain, (1 - smooth(1.5, 5.5, slope)) * (1 - smooth(60, 160, h)) * 0.8);   // valley floors and the plain: fields and towns
      if (town[i] > 0.02) {                                                                   // houses: a pale ground and small roofs, thinning out uphill
        // no round edge: the patch frays where the ground texture says so, and it keeps off steep ground
        const built = smooth(0.16, 0.7, town[i] * (0.35 + 1.3 * fbm(x / 10, y / 10, 77, 3))) * (1 - smooth(11, 29, slope));
        c = mix3(c, C.town, clamp(built * 0.5, 0, 0.5));
        const bx = Math.floor(x / 3), by = Math.floor(y / 3);
        if (hash(bx, by, 201) < built * 0.6) { const jx = bx * 3 + ((hash(bx, by, 203) * 2) | 0), jy = by * 3 + ((hash(bx, by, 205) * 2) | 0), big = hash(bx, by, 207) < 0.45 ? 2 : 1;
          if (x >= jx && x < jx + big && y >= jy && y < jy + big) c = mix3(c, ROOFS[(hash(bx, by, 209) * ROOFS.length) | 0], 0.82); }
      }
      const tex = 1 + (n2 - 0.5) * 0.16 + (n3 - 0.5) * 0.07 * smooth(2, 12, slope);
      f *= tex;
      // shadows lean to blue, sunlit slopes to warm
      const cool = clamp(1 - f, 0, 0.6), warm = clamp(f - 1, 0, 0.4);
      lr = c[0] * f * (1 - cool * 0.30) + warm * 38; lg = c[1] * f * (1 - cool * 0.16) + warm * 30; lb = c[2] * f * (1 + cool * 0.16) + warm * 8;
      // the last metres to the water: sand and rock, a little lighter
      const edge = 1 - smooth(0, 26 / cell, landDist[i]);
      lr = mix(lr, C.shore[0], edge * 0.45); lg = mix(lg, C.shore[1], edge * 0.45); lb = mix(lb, C.shore[2], edge * 0.45);
    }
    // --- sea ---
    let sr = 0, sg = 0, sb = 0;
    if (l < 1) {
      const dm = seaDist[i] * cell, depth = Math.max(0, -E[i]);
      const big = fbm(x / 210, y / 210, 71, 3), fine = fbm(x / 5.5, y / 3.2, 93, 3);
      const d2 = dm * (0.9 + big * 0.2);
      let c = mix3(C.surf, C.shallow, smooth(0, 150, d2));
      c = mix3(c, C.sea, smooth(90, 1300, d2));
      c = mix3(c, C.deep, smooth(700, 9000, d2) * 0.8 + smooth(40, 500, depth) * 0.2);
      const k = 1 + (big - 0.5) * 0.03 + (fine - 0.5) * 0.04;
      sr = c[0] * k; sg = c[1] * k; sb = c[2] * k;
      // the shadow of the cliffs on the water, and a thin line of surf
      const foam = (1 - smooth(4, 18, dm)) * (0.55 + 0.45 * vnoise(x / 3, y / 3, 5));
      sr = mix(sr, 250, foam * 0.75); sg = mix(sg, 252, foam * 0.75); sb = mix(sb, 248, foam * 0.75);
    }
    r = lr * l + sr * (1 - l); g = lg * l + sg * (1 - l); b = lb * l + sb * (1 - l);
    out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = 255;
  }
  lap("colour");

  /* ---- 7. what people built, drawn on top ---- */
  const cv = new OffscreenCanvas(W, H), g = cv.getContext("2d"), U = W / 2700;   // line widths are given for a picture 2700 wide
  g.putImageData(new ImageData(out, W, H), 0, 0);
  const trace = l => { g.beginPath(); for (let i = 0; i < l.length; i += 2) i ? g.lineTo(l[i], l[i + 1]) : g.moveTo(l[i], l[i + 1]); };
  g.lineJoin = "round"; g.lineCap = "round";
  // beaches
  g.fillStyle = P.colors.sand; g.strokeStyle = P.colors.sand; g.lineWidth = 1.6 * U; g.globalAlpha = 0.92;
  for (const l of D.beaches) { trace(l); g.closePath(); g.fill(); g.stroke(); }
  // built-up land, where the extract has it
  g.globalAlpha = 0.5; g.fillStyle = P.colors.town;
  for (const l of D.towns || []) { trace(l); g.closePath(); g.fill(); }
  // rivers
  g.globalAlpha = 0.85; g.strokeStyle = P.colors.river;
  for (const l of D.rivers) { g.lineWidth = 2.6 * U; trace(l); g.stroke(); }
  // roads: a soft dark edge, then the light road
  const road = (list, w, a) => { g.globalAlpha = a * 0.45; g.strokeStyle = P.colors.roadEdge; g.lineWidth = (w + 1.4) * U; for (const l of list) { trace(l); g.stroke(); }
    g.globalAlpha = a; g.strokeStyle = P.colors.road; g.lineWidth = w * U; for (const l of list) { trace(l); g.stroke(); } };
  road(D.roads.tertiary, 0.9, 0.36); road(D.roads.secondary, 1.15, 0.5); road(D.roads.primary, 1.5, 0.62); road(D.roads.motorway, 2.1, 0.74);
  // buildings: a shadow to the south-east, then the roof
  if (D.buildings && D.buildings.length) {
    g.globalAlpha = 0.35; g.fillStyle = "#3a3026"; for (const l of D.buildings) { g.save(); g.translate(0.9, 0.9); trace(l); g.closePath(); g.fill(); g.restore(); }
    g.globalAlpha = 0.95; for (let i = 0; i < D.buildings.length; i++) { g.fillStyle = P.colors.roofs[i % P.colors.roofs.length]; trace(D.buildings[i]); g.closePath(); g.fill(); }
  }
  // the name of the sea
  g.globalAlpha = 0.34; g.fillStyle = "#ffffff"; g.font = `italic ${Math.round(W / 52)}px Georgia, "Times New Roman", serif`; g.textAlign = "center";
  g.save(); g.translate(D.seaLabel[0], D.seaLabel[1]); g.rotate(0.62);   // along the coast
  { const text = "Mar Ligure", gap = W / 150; let wsum = 0; for (const ch of text) wsum += g.measureText(ch).width + gap; let xx = -wsum / 2;
    for (const ch of text) { const wch = g.measureText(ch).width; g.fillText(ch, xx + wch / 2, 0); xx += wch + gap; } }
  g.restore(); g.globalAlpha = 1;
  lap("drawn");

  const blob = await cv.convertToBlob({ type: "image/png" }), buf = new Uint8Array(await blob.arrayBuffer());
  let bin = ""; for (let i = 0; i < buf.length; i += 32768) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 32768));
  lap("png");
  // a few facts for checking: heights at the given points
  const probe = (D.probes || []).map(([name, px, py]) => [name, Math.round(E[Math.round(py) * W + Math.round(px)]), +land[Math.round(py) * W + Math.round(px)].toFixed(2)]);
  return { png: btoa(bin), log, probe };
}
