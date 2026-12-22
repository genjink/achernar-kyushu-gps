(() => {
  "use strict";

  // Exact Web Mercator tile bounds of embedded basemap & DEM grid:
  // z=9 tiles x=439..443 (5 tiles), y=204..210 (7 tiles)
  const N_BASE = 512;
  const TX0 = 439, TY0 = 204, TILES_W = 5, TILES_H = 7;
  const WX0 = TX0 / N_BASE, WX1 = (TX0 + TILES_W) / N_BASE;
  const WY0 = TY0 / N_BASE, WY1 = (TY0 + TILES_H) / N_BASE;

  const DEG = Math.PI / 180;
  const RAD = 180 / Math.PI;
  const MIN_ZOOM = 7.0;
  const MAX_ZOOM = 15.5;

  const SPOT_PINS = [
    { name: "佐多岬（南大隅・R269終点）", lat: 30.995, lon: 130.661, zoom: 11.5 },
    { name: "開聞岳・長崎鼻（指宿・R226）", lat: 31.165, lon: 130.575, zoom: 11.2 },
    { name: "枕崎・坊岬（薩摩半島南岸）", lat: 31.265, lon: 130.295, zoom: 11.2 },
    { name: "都井岬・日南海岸（R448/R220）", lat: 31.370, lon: 131.345, zoom: 11.2 },
    { name: "霧島・えびの高原（県道1号）", lat: 31.934, lon: 130.861, zoom: 11.0 },
    { name: "雲仙・仁田峠（島原半島）", lat: 32.755, lon: 130.295, zoom: 11.0 },
    { name: "阿蘇外輪山・大観峰/草千里", lat: 32.884, lon: 131.050, zoom: 10.8 },
    { name: "脊振山（福岡/佐賀県境）", lat: 33.436, lon: 130.369, zoom: 11.0 },
    { name: "人吉盆地（遮蔽の比較例）", lat: 32.210, lon: 130.760, zoom: 10.8 },
    { name: "屋久島・尾之間/宮之浦岳", lat: 30.285, lon: 130.545, zoom: 11.0 }
  ];

  function lon2wx(lon) { return (lon + 180) / 360; }
  function lat2wy(lat) {
    const r = Math.max(-85.05, Math.min(85.05, lat)) * DEG;
    return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2;
  }
  function wx2lon(wx) { return wx * 360 - 180; }
  function wy2lat(wy) {
    const n = Math.PI - 2 * Math.PI * wy;
    return Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))) * RAD;
  }

  function formatDateYmd(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function parseDateYmd(ymd) {
    const parts = (ymd || "").split("-").map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return new Date();
    return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  }

  const STARS = {
    achernar: {
      id: "achernar",
      name: "アケルナル",
      shortName: "アケルナル",
      bayer: "α Eri (0.5等)",
      title: "アケルナル九州 GPS",
      ra2000Deg: (1 + 37 / 60 + 42.84548 / 3600) * 15,
      dec2000Deg: -(57 + 14 / 60 + 12.3101 / 3600),
      pmRaCosDecArcsec: 0.08700,
      pmDecArcsec: -0.03824
    },
    gacrux: {
      id: "gacrux",
      name: "南十字星γ星（ガクルックス）",
      shortName: "南十字γ",
      bayer: "γ Cru (1.6等)",
      title: "南十字星γ 九州 GPS",
      ra2000Deg: (12 + 31 / 60 + 9.96 / 3600) * 15,
      dec2000Deg: -(57 + 6 / 60 + 47.6 / 3600),
      pmRaCosDecArcsec: 0.02823,
      pmDecArcsec: -0.26508
    }
  };

  const nowInit = new Date();
  const state = {
    centerWx: lon2wx(130.65),
    centerWy: lat2wy(32.05),
    zoom: 7.7,
    star: "achernar",    // achernar | gacrux
    view: "south",       // south | arc | skyline | flat
    mode: "app",         // app | geom
    obsDate: formatDateYmd(nowInit), // YYYY-MM-DD (local date)
    year: Math.max(2000, Math.min(2100, nowInit.getFullYear())),
    opacity: 0.80,
    onlyVisible: false,
    tileSource: "pale",
    followGps: true,
    nightMode: false,
    selected: {
      source: "preset",  // gps | tap | preset | manual
      name: "佐多岬付近",
      lat: 30.995,
      lon: 130.661
    },
    gps: {
      active: false,
      watchId: null,
      lat: null,
      lon: null,
      accuracy: null,
      altitude: null,
      updatedAt: null
    },
    compass: {
      active: false,
      heading: null // degrees from True North (0=N, 90=E, 180=S, 270=W)
    }
  };

  let baseImg = null;
  let demData = null;
  let heatCanvas = null;
  const liveTileCache = new Map();
  let toastTimer = null;

  // --- Astronomy Calculations ---

  function starCoords(year, starKey = state.star) {
    const s = STARS[starKey] || STARS.achernar;
    const dt = year - 2000.0;
    const T = dt / 100.0;
    const ra2000 = s.ra2000Deg * DEG;
    const dec2000 = s.dec2000Deg * DEG;
    const ra0 = ra2000 + ((s.pmRaCosDecArcsec / 3600) * DEG / Math.cos(dec2000)) * dt;
    const dec0 = dec2000 + ((s.pmDecArcsec / 3600) * DEG) * dt;

    const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T * T * T) / 3600 * DEG;
    const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T * T * T) / 3600 * DEG;
    const theta = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T * T * T) / 3600 * DEG;

    const A = Math.cos(dec0) * Math.sin(ra0 + zeta);
    const B = Math.cos(theta) * Math.cos(dec0) * Math.cos(ra0 + zeta) - Math.sin(theta) * Math.sin(dec0);
    const C = Math.sin(theta) * Math.cos(dec0) * Math.cos(ra0 + zeta) + Math.cos(theta) * Math.sin(dec0);

    let ra = Math.atan2(A, B) + z;
    if (ra < 0) ra += 2 * Math.PI;
    return {
      raDeg: ra * RAD,
      decDeg: Math.asin(Math.max(-1, Math.min(1, C))) * RAD
    };
  }

  function refractionDeg(hGeom, elevMeters) {
    const pRatio = Math.pow(Math.max(0.1, 1 - 2.25577e-5 * Math.max(0, elevMeters)), 5.25588);
    const hc = Math.max(-1.2, hGeom);
    return Math.max(0, (1.02 / Math.tan((hc + 10.3 / (hc + 5.11)) * DEG)) * pRatio / 60);
  }

  function gmstDeg(date) {
    const jd = date.getTime() / 86400000 + 2440587.5;
    const d = jd - 2451545.0;
    const T = d / 36525.0;
    let gmst = 280.46061837 + 360.98564736629 * d + 0.000387933 * T * T - (T * T * T) / 38710000;
    gmst = ((gmst % 360) + 360) % 360;
    return gmst;
  }

  function azimuthNameJa(az) {
    const dirs = ["北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東",
                  "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西"];
    const idx = Math.round((((az % 360) + 360) % 360) / 22.5) % 16;
    return dirs[idx];
  }

  function calcSunAltDeg(lat, lon, date) {
    const jd = date.getTime() / 86400000 + 2440587.5;
    const n = jd - 2451545.0;
    const L = ((280.460 + 0.9856474 * n) % 360 + 360) % 360;
    const g = (((357.528 + 0.9856003 * n) % 360 + 360) % 360) * DEG;
    const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG;
    const eps = (23.439 - 0.0000004 * n) * DEG;
    const raSun = (Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) * RAD + 360) % 360;
    const decSun = Math.asin(Math.max(-1, Math.min(1, Math.sin(eps) * Math.sin(lam)))) * RAD;

    const lst = (gmstDeg(date) + lon + 360) % 360;
    const hSun = ((((lst - raSun) % 360) + 540) % 360 - 180) * DEG;
    const latR = lat * DEG;
    const decR = decSun * DEG;
    const sinAlt = Math.sin(latR) * Math.sin(decR) + Math.cos(latR) * Math.cos(decR) * Math.cos(hSun);
    return Math.asin(Math.max(-1, Math.min(1, sinAlt))) * RAD;
  }

  function skyConditionAtSunAlt(sunAlt) {
    if (sunAlt <= -18) return { label: "暗い夜空", short: "夜間好機" };
    if (sunAlt <= -12) return { label: "天文薄明", short: "ほぼ夜空" };
    if (sunAlt <= -6)  return { label: "航海薄明", short: "薄明中" };
    if (sunAlt <= 0)   return { label: "市民薄明", short: "薄明中" };
    return { label: "昼間", short: "太陽あり" };
  }

  function calcLiveSky(lat, lon, elevMeters, now = new Date()) {
    const todayYmd = formatDateYmd(now);
    const isToday = state.obsDate === todayYmd;
    const noonRef = parseDateYmd(state.obsDate);
    const fracYear = noonRef.getUTCFullYear() + (noonRef.getUTCMonth() + 0.5) / 12;
    const { raDeg, decDeg } = starCoords(fracYear);

    // Transit time on the selected calendar date (centered around local noon)
    const lstNoon = (gmstDeg(noonRef) + lon + 360) % 360;
    const deltaFromNoonDeg = (((raDeg - lstNoon) % 360) + 540) % 360 - 180;
    const hoursFromNoon = (deltaFromNoonDeg / 15) / 1.002737909;
    const transitDate = new Date(noonRef.getTime() + hoursFromNoon * 3600000);
    const hh = String(transitDate.getHours()).padStart(2, "0");
    const mm = String(transitDate.getMinutes()).padStart(2, "0");

    const sunAltAtTransit = calcSunAltDeg(lat, lon, transitDate);
    const skyCond = skyConditionAtSunAlt(sunAltAtTransit);

    // Live position right now (used when isToday)
    const lstNow = (gmstDeg(now) + lon + 360) % 360;
    const H = (((lstNow - raDeg) % 360) + 540) % 360 - 180;
    const latR = lat * DEG;
    const decR = decDeg * DEG;
    const hR = H * DEG;

    const sinAlt = Math.sin(latR) * Math.sin(decR) + Math.cos(latR) * Math.cos(decR) * Math.cos(hR);
    const altGeom = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * RAD;
    const alt = state.mode === "app" ? altGeom + refractionDeg(altGeom, elevMeters) : altGeom;

    const y = -Math.sin(hR) * Math.cos(decR);
    const x = Math.sin(decR) * Math.cos(latR) - Math.cos(decR) * Math.sin(latR) * Math.cos(hR);
    const azDeg = (Math.atan2(y, x) * RAD + 360) % 360;

    let relText;
    if (isToday) {
      const hoursDiff = (transitDate.getTime() - now.getTime()) / 3600000;
      const absMin = Math.round(Math.abs(hoursDiff) * 60);
      if (absMin <= 5) {
        relText = "いま南中！";
      } else {
        const h = Math.floor(absMin / 60);
        const m = absMin % 60;
        const hm = h > 0 ? `${h}時間${m}分` : `${m}分`;
        relText = hoursDiff > 0 ? `あと ${hm}` : `${hm}前に通過`;
      }
    } else {
      relText = skyCond.short;
    }

    const mNum = noonRef.getMonth() + 1;
    const dNum = noonRef.getDate();

    return {
      isToday,
      dateLabel: isToday ? "本日の南中" : `${mNum}/${dNum} の南中`,
      alt,
      altGeom,
      azDeg,
      azName: azimuthNameJa(azDeg),
      transitTimeStr: `${hh}:${mm}`,
      transitRelStr: relText,
      sunAltAtTransit,
      skyCond,
      hourAngleDeg: H
    };
  }

  // --- DEM Sampling & Heatmap ---

  function isInsideDemBounds(lon, lat) {
    const wx = lon2wx(lon), wy = lat2wy(lat);
    return wx >= WX0 && wx <= WX1 && wy >= WY0 && wy <= WY1;
  }

  function sampleDemAtLonLat(lon, lat) {
    if (!demData) return { inBounds: false, isLand: false, elev: 0, skySouth: 0, skyArc: 0 };
    const wx = lon2wx(lon), wy = lat2wy(lat);
    const px = Math.floor(((wx - WX0) / (WX1 - WX0)) * demData.w);
    const py = Math.floor(((wy - WY0) / (WY1 - WY0)) * demData.h);
    if (px < 0 || px >= demData.w || py < 0 || py >= demData.h) {
      return { inBounds: false, isLand: false, elev: 0, skySouth: 0, skyArc: 0 };
    }
    const i = (py * demData.w + px) * 4;
    const r = demData.data[i];
    if (r === 0) {
      return { inBounds: true, isLand: false, elev: 0, skySouth: 0, skyArc: 0 };
    }
    return {
      inBounds: true,
      isLand: true,
      elev: (r - 1) * 8,
      skySouth: demData.data[i + 1] * 0.04 - 1.60,
      skyArc: demData.data[i + 2] * 0.04 - 1.60
    };
  }

  function calcPoint(lat, lon) {
    const { raDeg, decDeg } = starCoords(state.year);
    const t = sampleDemAtLonLat(lon, lat);
    const geom = 90 - lat + decDeg;
    const elevForRefr = t.isLand ? t.elev : 0;
    const refr = refractionDeg(geom, elevForRefr);
    const star = state.mode === "app" ? geom + refr : geom;
    const netSouth = t.isLand ? star - t.skySouth : star;
    const netArc = t.isLand ? star - t.skyArc : star;
    const live = calcLiveSky(lat, lon, elevForRefr);
    return { ...t, raDeg, decDeg, geom, refr, star, netSouth, netArc, live };
  }

  function formatDegMin(deg) {
    const sign = deg >= 0 ? "+" : "-";
    const abs = Math.abs(deg);
    let d = Math.floor(abs);
    let m = Math.round((abs - d) * 60);
    if (m === 60) { d++; m = 0; }
    return `${sign}${d}° ${String(m).padStart(2, "0")}'`;
  }

  function lerpStops(t, stops) {
    const c = Math.max(0, Math.min(1, t));
    for (let i = 0; i < stops.length - 1; i++) {
      const [t0, c0] = stops[i], [t1, c1] = stops[i + 1];
      if (c <= t1) {
        const u = (c - t0) / (t1 - t0);
        return [
          Math.round(c0[0] + (c1[0] - c0[0]) * u),
          Math.round(c0[1] + (c1[1] - c0[1]) * u),
          Math.round(c0[2] + (c1[2] - c0[2]) * u)
        ];
      }
    }
    return stops[stops.length - 1][1];
  }

  function colorForNet(val) {
    if (val <= 0) {
      if (state.onlyVisible) return null;
      const t = Math.max(0, Math.min(1, (val + 4.5) / 4.5));
      return lerpStops(t, [
        [0.0, [120, 146, 188]],
        [0.6, [152, 174, 210]],
        [1.0, [186, 206, 232]]
      ]);
    }
    const t = Math.max(0, Math.min(1, val / 3.8));
    return lerpStops(t, [
      [0.00, [255, 240, 80]],
      [0.25, [255, 188, 16]],
      [0.55, [250, 104, 14]],
      [0.82, [224, 30, 30]],
      [1.00, [156, 14, 62]]
    ]);
  }

  function colorForSkyline(sky) {
    if (sky < 0) {
      const t = Math.max(0, Math.min(1, (sky + 1.5) / 1.5));
      return lerpStops(t, [
        [0.0, [16, 150, 110]],
        [0.5, [64, 204, 156]],
        [1.0, [182, 244, 216]]
      ]);
    }
    const t = Math.max(0, Math.min(1, sky / 6.0));
    return lerpStops(t, [
      [0.0, [232, 236, 242]],
      [0.25, [254, 194, 118]],
      [0.55, [242, 86, 86]],
      [1.0, [122, 48, 172]]
    ]);
  }

  function rebuildHeatCanvas() {
    if (!demData) return;
    if (!heatCanvas) {
      heatCanvas = document.createElement("canvas");
      heatCanvas.width = demData.w;
      heatCanvas.height = demData.h;
    }
    const ctx = heatCanvas.getContext("2d");
    const img = ctx.createImageData(demData.w, demData.h);
    const dst = img.data;
    const src = demData.data;
    const { decDeg } = starCoords(state.year);

    for (let py = 0; py < demData.h; py++) {
      const wy = WY0 + ((py + 0.5) / demData.h) * (WY1 - WY0);
      const lat = wy2lat(wy);
      const geom = 90 - lat + decDeg;
      const rowOff = py * demData.w;
      for (let px = 0; px < demData.w; px++) {
        const i = (rowOff + px) * 4;
        const r = src[i];
        if (r === 0) continue;
        const elev = (r - 1) * 8;
        const skyS = src[i + 1] * 0.04 - 1.60;
        const skyA = src[i + 2] * 0.04 - 1.60;
        const star = state.mode === "app" ? geom + refractionDeg(geom, elev) : geom;

        let rgb = null;
        if (state.view === "south") rgb = colorForNet(star - skyS);
        else if (state.view === "arc") rgb = colorForNet(star - skyA);
        else if (state.view === "skyline") rgb = colorForSkyline(skyS);
        else {
          const flatStar = state.mode === "app" ? geom + refractionDeg(geom, 0) : geom;
          rgb = colorForNet(flatStar);
        }
        if (!rgb) continue;
        dst[i] = rgb[0];
        dst[i + 1] = rgb[1];
        dst[i + 2] = rgb[2];
        dst[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  // --- Map Rendering ---

  function getLiveTile(source, z, x, y) {
    const key = `${source}/${z}/${x}/${y}`;
    if (liveTileCache.has(key)) return liveTileCache.get(key);
    const img = new Image();
    img.crossOrigin = "anonymous";
    const ext = source === "photo" ? "jpg" : "png";
    const layer = source === "photo" ? "seamlessphoto" : source;
    const rec = { img, loaded: false, failed: false };
    liveTileCache.set(key, rec);
    img.onload = () => { rec.loaded = true; drawMap(); };
    img.onerror = () => { rec.failed = true; };
    img.src = `https://cyberjapandata.gsi.go.jp/xyz/${layer}/${z}/${x}/${y}.${ext}`;
    return rec;
  }

  function worldToScreen(wx, wy, w, h) {
    const worldPx = 256 * Math.pow(2, state.zoom);
    return [
      w / 2 + (wx - state.centerWx) * worldPx,
      h / 2 + (wy - state.centerWy) * worldPx
    ];
  }

  function screenToWorld(sx, sy, w, h) {
    const worldPx = 256 * Math.pow(2, state.zoom);
    return [
      state.centerWx + (sx - w / 2) / worldPx,
      state.centerWy + (sy - h / 2) / worldPx
    ];
  }

  function drawMap() {
    const viewport = document.getElementById("viewport");
    const canvas = document.getElementById("map-canvas");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (w < 10 || h < 10) return;

    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Ocean background
    ctx.fillStyle = "#c9def2";
    ctx.fillRect(0, 0, w, h);

    const [bx0, by0] = worldToScreen(WX0, WY0, w, h);
    const [bx1, by1] = worldToScreen(WX1, WY1, w, h);
    const bw = bx1 - bx0, bh = by1 - by0;

    // 1. Offline baked basemap
    if (baseImg) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(baseImg, bx0, by0, bw, bh);
    }

    // 2. Online GSI tiles
    if (state.tileSource !== "offline" && navigator.onLine !== false) {
      const tz = Math.max(7, Math.min(15, Math.round(state.zoom)));
      const n = Math.pow(2, tz);
      const [minWx, minWy] = screenToWorld(0, 0, w, h);
      const [maxWx, maxWy] = screenToWorld(w, h, w, h);
      const txMin = Math.max(0, Math.floor(minWx * n));
      const txMax = Math.min(n - 1, Math.floor(maxWx * n));
      const tyMin = Math.max(0, Math.floor(minWy * n));
      const tyMax = Math.min(n - 1, Math.floor(maxWy * n));
      for (let ty = tyMin; ty <= tyMax; ty++) {
        for (let tx = txMin; tx <= txMax; tx++) {
          const rec = getLiveTile(state.tileSource, tz, tx, ty);
          if (rec.loaded) {
            const [sx0, sy0] = worldToScreen(tx / n, ty / n, w, h);
            const [sx1, sy1] = worldToScreen((tx + 1) / n, (ty + 1) / n, w, h);
            ctx.drawImage(rec.img, sx0, sy0, sx1 - sx0 + 0.5, sy1 - sy0 + 0.5);
          }
        }
      }
    }

    // 3. DEM Heatmap overlay
    if (heatCanvas && state.opacity > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = state.tileSource === "photo" ? "source-over" : "multiply";
      ctx.globalAlpha = state.tileSource === "photo" ? state.opacity * 0.65 : state.opacity;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(heatCanvas, bx0, by0, bw, bh);
      ctx.restore();
    }

    // 4. Sea-level 0° reference line
    if (state.view !== "skyline") {
      const { decDeg } = starCoords(state.year);
      let lo = 25, hi = 38;
      for (let iter = 0; iter < 30; iter++) {
        const mid = (lo + hi) / 2;
        const g = 90 - mid + decDeg;
        const a = state.mode === "app" ? g + refractionDeg(g, 0) : g;
        if (a >= 0) lo = mid; else hi = mid;
      }
      const lat0 = (lo + hi) / 2;
      const [, sy0] = worldToScreen(state.centerWx, lat2wy(lat0), w, h);
      if (sy0 > -20 && sy0 < h + 20) {
        ctx.save();
        ctx.setLineDash([7, 5]);
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = "rgba(2,132,199,0.9)";
        ctx.beginPath();
        ctx.moveTo(0, sy0);
        ctx.lineTo(w, sy0);
        ctx.stroke();
        ctx.setLineDash([]);
        const lbl = `海面基準 0° (${lat0.toFixed(2)}°N)`;
        ctx.font = "bold 11px -apple-system, BlinkMacSystemFont, sans-serif";
        const tw = ctx.measureText(lbl).width;
        ctx.fillStyle = "rgba(2,132,199,0.92)";
        ctx.fillRect(10, sy0 - 20, tw + 10, 17);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(lbl, 15, sy0 - 7);
        ctx.restore();
      }
    }

    // 5. Selected spot pin + due-south sightline
    if (state.selected) {
      const [px, py] = worldToScreen(lon2wx(state.selected.lon), lat2wy(state.selected.lat), w, h);
      if (px > -30 && px < w + 30 && py > -30 && py < h + 30) {
        ctx.save();
        ctx.strokeStyle = "rgba(2,132,199,0.72)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px, h);
        ctx.stroke();
        ctx.setLineDash([]);

        // Only draw separate pin if not identical to GPS dot
        const isGpsSelected = state.selected.source === "gps" && state.gps.lat !== null;
        if (!isGpsSelected) {
          ctx.beginPath();
          ctx.arc(px, py, 7, 0, Math.PI * 2);
          ctx.fillStyle = "#f97316";
          ctx.fill();
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = "#ffffff";
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 6. Live GPS Blue Dot + Accuracy Circle + Compass Heading Cone
    if (state.gps.lat !== null && state.gps.lon !== null) {
      const [gx, gy] = worldToScreen(lon2wx(state.gps.lon), lat2wy(state.gps.lat), w, h);
      if (gx > -80 && gx < w + 80 && gy > -80 && gy < h + 80) {
        ctx.save();

        // Accuracy circle
        if (state.gps.accuracy && state.gps.accuracy > 0) {
          const metersPerPx = (156543.03392 * Math.cos(state.gps.lat * DEG)) / Math.pow(2, state.zoom);
          const radPx = Math.max(12, Math.min(180, state.gps.accuracy / metersPerPx));
          ctx.beginPath();
          ctx.arc(gx, gy, radPx, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(14, 165, 233, 0.16)";
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = "rgba(14, 165, 233, 0.45)";
          ctx.stroke();
        }

        // Compass heading cone (0°=North/up, 90°=East/right, 180°=South/down)
        if (state.compass.active && state.compass.heading !== null) {
          const rad = (state.compass.heading - 90) * DEG;
          const spread = 24 * DEG;
          const coneLen = 46;
          const grad = ctx.createRadialGradient(gx, gy, 4, gx, gy, coneLen);
          grad.addColorStop(0, "rgba(14, 165, 233, 0.55)");
          grad.addColorStop(1, "rgba(14, 165, 233, 0)");
          ctx.beginPath();
          ctx.moveTo(gx, gy);
          ctx.arc(gx, gy, coneLen, rad - spread, rad + spread);
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();
        }

        // Outer halo
        ctx.beginPath();
        ctx.arc(gx, gy, 11, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(14, 165, 233, 0.28)";
        ctx.fill();

        // Blue core dot
        ctx.beginPath();
        ctx.arc(gx, gy, 7, 0, Math.PI * 2);
        ctx.fillStyle = "#0ea5e9";
        ctx.fill();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  function drawLegend() {
    const canvas = document.getElementById("legend-canvas");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(200, canvas.clientWidth || 300);
    const h = 14;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const ticksEl = document.getElementById("legend-ticks");
    const titleEl = document.getElementById("legend-title");
    if (state.view === "skyline") {
      titleEl.textContent = "真南の地形遮蔽角（°）— 緑: 俯角有利 / 橙〜紫: 山地遮蔽";
      for (let x = 0; x < w; x++) {
        const v = -1.5 + (x / (w - 1)) * 7.5;
        const [r, g, b] = colorForSkyline(v);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x, 0, 1.5, h);
      }
      ticksEl.innerHTML = ["-1.5°", "0.0°", "+2.0°", "+4.0°", "+6.0°+"].map(t => `<span>${t}</span>`).join("");
    } else {
      titleEl.textContent = state.onlyVisible
        ? "見通し純仰角（0°超の可視域のみ着色）"
        : "見通し純仰角（°）— 青: 地形遮蔽 / 黄→橙→赤: 可視";
      for (let x = 0; x < w; x++) {
        const v = -4.5 + (x / (w - 1)) * 8.3;
        const rgb = colorForNet(v) || [244, 243, 239];
        ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        ctx.fillRect(x, 0, 1.5, h);
      }
      const zX = (4.5 / 8.3) * w;
      ctx.fillStyle = "#0284c7";
      ctx.fillRect(zX - 1, 0, 2, h);
      ticksEl.innerHTML = ["-4.5°", "-2.0°", "0.0°", "+1.5°", "+2.5°", "+3.8°+"].map(t => `<span>${t}</span>`).join("");
    }
  }

  // --- UI Readout & Sync ---

  function showToast(msg, ms = 3600) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    if (ms > 0) {
      toastTimer = setTimeout(() => el.classList.add("hidden"), ms);
    }
  }

  function updateReadout() {
    const pt = state.selected;
    if (!pt) return;
    const res = calcPoint(pt.lat, pt.lon);

    document.getElementById("year-val").textContent = `${state.year}年`;
    document.getElementById("opacity-val").textContent = `${Math.round(state.opacity * 100)}%`;

    let shown = res.netSouth;
    let lbl = "真南 純仰角";
    if (state.view === "arc") { shown = res.netArc; lbl = "±8° 純仰角"; }
    else if (state.view === "skyline") { shown = res.skySouth; lbl = "真南 遮蔽角"; }
    else if (state.view === "flat") {
      shown = state.mode === "app" ? res.geom + refractionDeg(res.geom, 0) : res.geom;
      lbl = "海面 理論仰角";
    }

    const sourceMap = {
      gps: "GPS現在地",
      tap: "地図タップ",
      preset: "注目スポット",
      manual: "座標指定"
    };
    document.getElementById("spot-source-tag").textContent = sourceMap[pt.source] || "選択地点";
    document.getElementById("spot-title").textContent = pt.name;
    document.getElementById("val-ll-mini").textContent = `${pt.lat.toFixed(4)}°N, ${pt.lon.toFixed(4)}°E`;

    document.getElementById("primary-lbl").textContent = lbl;
    document.getElementById("val-primary").textContent = `${shown >= 0 ? "+" : ""}${shown.toFixed(2)}°`;
    document.getElementById("val-dm").textContent = formatDegMin(shown);

    document.getElementById("transit-lbl").textContent = res.live.dateLabel;
    document.getElementById("val-transit").textContent = res.live.transitTimeStr;
    document.getElementById("val-transit-rel").textContent = res.live.transitRelStr;

    if (res.live.isToday) {
      document.getElementById("third-lbl").textContent = "現在の位置";
      document.getElementById("val-now-alt").textContent = `${res.live.alt >= 0 ? "+" : ""}${res.live.alt.toFixed(1)}°`;
      document.getElementById("val-now-az").textContent = `${res.live.azName} ${Math.round(res.live.azDeg)}°`;
    } else {
      document.getElementById("third-lbl").textContent = "南中時の空";
      document.getElementById("val-now-alt").textContent = res.live.skyCond.label;
      document.getElementById("val-now-az").textContent = `太陽 ${res.live.sunAltAtTransit >= 0 ? "+" : ""}${Math.round(res.live.sunAltAtTransit)}°`;
    }

    document.getElementById("val-star").textContent = `${res.star >= 0 ? "+" : ""}${res.star.toFixed(2)}°`;
    document.getElementById("val-sky").textContent = !res.inBounds
      ? "DEM範囲外"
      : (res.isLand ? `${res.skySouth >= 0 ? "+" : ""}${res.skySouth.toFixed(2)}°` : "0.00° (海上)");
    document.getElementById("val-arc").textContent = `${res.netArc >= 0 ? "+" : ""}${res.netArc.toFixed(2)}°`;

    const demElevStr = !res.inBounds ? "範囲外" : (res.isLand ? `${res.elev} m` : "海上");
    const gpsElevStr = (pt.source === "gps" && state.gps.altitude !== null)
      ? `${Math.round(state.gps.altitude)} m`
      : "--";
    document.getElementById("val-elev").textContent = `${demElevStr} / ${gpsElevStr}`;

    const accStr = (pt.source === "gps" && state.gps.accuracy !== null)
      ? `±${Math.round(state.gps.accuracy)}m`
      : "--";
    document.getElementById("val-acc-year").textContent = `${accStr} / ${state.year}年`;

    // Visibility Badge
    const judge = state.view === "arc" ? res.netArc : (state.view === "flat" ? shown : res.netSouth);
    const badge = document.getElementById("spot-badge");
    if (!res.inBounds && state.view !== "flat") {
      badge.textContent = judge > 0 ? "範囲外(海面可視)" : "範囲外(地平線下)";
      badge.style.backgroundColor = "rgba(148,163,184,0.22)";
      badge.style.color = "var(--muted)";
    } else if (judge >= 1.5) {
      badge.textContent = "見通し良好";
      badge.style.backgroundColor = "rgba(34,197,94,0.20)";
      badge.style.color = "var(--success)";
    } else if (judge > 0) {
      badge.textContent = "低空・可視";
      badge.style.backgroundColor = "rgba(245,158,11,0.22)";
      badge.style.color = "var(--warning)";
    } else if (res.star > 0 && res.isLand && state.view !== "flat") {
      badge.textContent = "山地遮蔽";
      badge.style.backgroundColor = "rgba(239,68,68,0.20)";
      badge.style.color = "var(--error)";
    } else {
      badge.textContent = "地平線下";
      badge.style.backgroundColor = "rgba(148,163,184,0.22)";
      badge.style.color = "var(--muted)";
    }

    document.getElementById("link-gsi").href = `https://maps.gsi.go.jp/#14/${pt.lat.toFixed(5)}/${pt.lon.toFixed(5)}/`;
    document.getElementById("link-gmap").href = `https://www.google.com/maps?q=${pt.lat.toFixed(5)},${pt.lon.toFixed(5)}`;
  }

  function syncControls() {
    const s = STARS[state.star] || STARS.achernar;
    document.getElementById("brand-title").textContent = s.title;
    document.querySelectorAll("[data-star]").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.star === state.star);
    });
    document.querySelectorAll("[data-view]").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.view === state.view);
    });
    document.getElementById("chip-only-vis").classList.toggle("active", state.onlyVisible);
    document.getElementById("chk-only-vis").checked = state.onlyVisible;
    document.getElementById("chk-refraction").checked = state.mode === "app";
    document.getElementById("chk-follow-gps").checked = state.followGps;
    document.getElementById("year-slider").value = state.year;
    document.getElementById("date-input").value = state.obsDate;
    document.getElementById("btn-date-today").classList.toggle("is-today", state.obsDate === formatDateYmd(new Date()));
    document.getElementById("btn-night").classList.toggle("active", state.nightMode);
    document.body.classList.toggle("night-mode", state.nightMode);
  }

  function renderSpotList() {
    const el = document.getElementById("spot-list");
    el.innerHTML = SPOT_PINS.map((s, idx) => {
      const res = calcPoint(s.lat, s.lon);
      const net = state.view === "arc" ? res.netArc : res.netSouth;
      const col = net >= 1.5 ? "var(--success)" : (net > 0 ? "var(--warning)" : "var(--error)");
      return `
        <button type="button" class="spot-item" data-idx="${idx}">
          <span>${s.name}</span>
          <span class="mono bold" style="color:${col}">${net >= 0 ? "+" : ""}${net.toFixed(2)}°</span>
        </button>
      `;
    }).join("");
    el.querySelectorAll(".spot-item").forEach(btn => {
      btn.addEventListener("click", () => {
        const s = SPOT_PINS[Number(btn.dataset.idx)];
        state.followGps = false;
        state.centerWx = lon2wx(s.lon);
        state.centerWy = lat2wy(s.lat);
        state.zoom = s.zoom;
        state.selected = { source: "preset", name: s.name, lat: s.lat, lon: s.lon };
        syncControls();
        updateReadout();
        drawMap();
        closeDrawer();
      });
    });
  }

  function fullUpdate() {
    syncControls();
    rebuildHeatCanvas();
    drawLegend();
    updateReadout();
    renderSpotList();
    drawMap();
  }

  // --- GPS Geolocation ---

  function updateGpsStatusUi(text) {
    document.getElementById("gps-status-text").textContent = text;
  }

  function onGpsSuccess(pos) {
    const { latitude, longitude, accuracy, altitude } = pos.coords;
    const firstFix = state.gps.lat === null;
    state.gps.lat = latitude;
    state.gps.lon = longitude;
    state.gps.accuracy = accuracy;
    state.gps.altitude = altitude;
    state.gps.updatedAt = Date.now();

    const btnGps = document.getElementById("btn-gps");
    btnGps.classList.remove("locating");
    btnGps.classList.add("active");

    const inKyushu = isInsideDemBounds(longitude, latitude);
    const accText = accuracy ? `±${Math.round(accuracy)}m` : "";
    updateGpsStatusUi(inKyushu ? `GPS測位中 ${accText}` : `GPS測位中(九州DEM外) ${accText}`);

    if (firstFix || state.followGps) {
      state.selected = {
        source: "gps",
        name: inKyushu ? "現在地 (GPS)" : "現在地 (九州DEM範囲外)",
        lat: latitude,
        lon: longitude
      };
      if (inKyushu) {
        state.centerWx = lon2wx(longitude);
        state.centerWy = lat2wy(latitude);
        if (firstFix && state.zoom < 11.5) state.zoom = 12.2;
      } else if (firstFix) {
        showToast("現在地は九州DEM範囲外のため、海面基準で仰角を計算しています。", 5000);
      }
      updateReadout();
    }
    drawMap();
  }

  function onGpsError(err) {
    const btnGps = document.getElementById("btn-gps");
    btnGps.classList.remove("locating");
    let msg = "GPSを取得できませんでした。";
    if (!window.isSecureContext) {
      msg = "スマホGPSにはHTTPS接続が必要です（READMEの公開手順を参照）。";
    } else if (err.code === 1) {
      msg = "位置情報の許可が拒否されました。ブラウザ設定で許可してください。";
    } else if (err.code === 2) {
      msg = "GPS信号を受信できません。屋外または窓際でお試しください。";
    } else if (err.code === 3) {
      msg = "GPS測位がタイムアウトしました。再度タップしてください。";
    }
    updateGpsStatusUi("GPS未取得・タップで地点計測");
    showToast(msg, 5500);
  }

  function startGps(centerNow = true) {
    if (!("geolocation" in navigator)) {
      showToast("このブラウザはGPS（Geolocation API）に対応していません。", 5000);
      return;
    }
    if (!window.isSecureContext) {
      showToast("スマホのGPSはHTTPS環境でのみ動作します（localhostまたはHTTPS公開が必要です）。", 6000);
    }

    state.followGps = true;
    syncControls();
    const btnGps = document.getElementById("btn-gps");
    btnGps.classList.add("locating");
    updateGpsStatusUi("GPS測位中...");

    // If we already have a fix and user tapped GPS button, snap immediately
    if (centerNow && state.gps.lat !== null && state.gps.lon !== null) {
      const inKyushu = isInsideDemBounds(state.gps.lon, state.gps.lat);
      state.selected = {
        source: "gps",
        name: inKyushu ? "現在地 (GPS)" : "現在地 (九州DEM範囲外)",
        lat: state.gps.lat,
        lon: state.gps.lon
      };
      if (inKyushu) {
        state.centerWx = lon2wx(state.gps.lon);
        state.centerWy = lat2wy(state.gps.lat);
        if (state.zoom < 11.5) state.zoom = 12.2;
      }
      updateReadout();
      drawMap();
    }

    if (state.gps.watchId === null) {
      state.gps.active = true;
      state.gps.watchId = navigator.geolocation.watchPosition(onGpsSuccess, onGpsError, {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000
      });
    } else {
      navigator.geolocation.getCurrentPosition(onGpsSuccess, onGpsError, {
        enableHighAccuracy: true,
        maximumAge: 2000,
        timeout: 10000
      });
    }
  }

  // --- Compass (DeviceOrientation) ---

  function handleOrientation(e) {
    let heading = null;
    if (typeof e.webkitCompassHeading === "number" && !Number.isNaN(e.webkitCompassHeading)) {
      heading = e.webkitCompassHeading;
    } else if (typeof e.alpha === "number" && !Number.isNaN(e.alpha)) {
      heading = (360 - e.alpha) % 360;
    }
    if (heading === null) return;
    state.compass.heading = ((heading % 360) + 360) % 360;
    updateCompassUi();
    drawMap();
  }

  function updateCompassUi() {
    if (!state.compass.active) return;
    const h = state.compass.heading;
    const hEl = document.getElementById("compass-heading");
    const gEl = document.getElementById("compass-guide");
    const mEl = document.getElementById("compass-marker");
    if (h === null) {
      hEl.textContent = "---°";
      gEl.textContent = "方位センサー待機中...";
      return;
    }
    hEl.textContent = `${Math.round(h)}° (${azimuthNameJa(h)})`;
    // Target is Due South (180°)
    const diff = (((180 - h) % 360) + 540) % 360 - 180; // [-180, +180], + means turn right
    const clampedPct = 50 + Math.max(-46, Math.min(46, (diff / 90) * 46));
    mEl.style.left = `${clampedPct}%`;

    if (Math.abs(diff) <= 5) {
      gEl.textContent = "真南（180°）を向いています！";
      gEl.classList.add("aligned");
    } else if (diff > 0) {
      gEl.textContent = `真南へ 右に ${Math.round(diff)}°`;
      gEl.classList.remove("aligned");
    } else {
      gEl.textContent = `真南へ 左に ${Math.round(-diff)}°`;
      gEl.classList.remove("aligned");
    }
  }

  async function toggleCompass() {
    const btn = document.getElementById("btn-compass");
    const hud = document.getElementById("compass-hud");
    if (state.compass.active) {
      state.compass.active = false;
      state.compass.heading = null;
      window.removeEventListener("deviceorientationabsolute", handleOrientation, true);
      window.removeEventListener("deviceorientation", handleOrientation, true);
      btn.classList.remove("active");
      hud.classList.add("hidden");
      drawMap();
      return;
    }

    if (typeof DeviceOrientationEvent === "undefined") {
      showToast("この端末・ブラウザはコンパスセンサーに対応していません。", 4000);
      return;
    }

    if (typeof DeviceOrientationEvent.requestPermission === "function") {
      try {
        const resp = await DeviceOrientationEvent.requestPermission();
        if (resp !== "granted") {
          showToast("コンパス（モーションと方位）のアクセスが許可されませんでした。", 4500);
          return;
        }
      } catch (err) {
        showToast("コンパス許可の取得に失敗しました（HTTPSが必要です）。", 4500);
        return;
      }
    }

    state.compass.active = true;
    btn.classList.add("active");
    hud.classList.remove("hidden");
    window.addEventListener("deviceorientationabsolute", handleOrientation, true);
    window.addEventListener("deviceorientation", handleOrientation, true);
    updateCompassUi();
  }

  // --- Touch (Pinch Zoom + Pan + Tap + Double-Tap) & Mouse Controls ---

  const mapCanvas = document.getElementById("map-canvas");
  const activePointers = new Map();
  let gestureMoved = false;
  let lastSingleX = 0, lastSingleY = 0;
  let pinchStartDist = 0, pinchStartZoom = 0;
  let lastTapTime = 0, lastTapX = 0, lastTapY = 0;

  function clampCenter() {
    state.centerWx = Math.max(WX0 - 0.015, Math.min(WX1 + 0.015, state.centerWx));
    state.centerWy = Math.max(WY0 - 0.015, Math.min(WY1 + 0.015, state.centerWy));
  }

  function zoomAt(factor, sx, sy) {
    const vp = document.getElementById("viewport");
    const w = vp.clientWidth, h = vp.clientHeight;
    const [wxBefore, wyBefore] = screenToWorld(sx, sy, w, h);
    state.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, state.zoom + Math.log2(factor)));
    const worldPx = 256 * Math.pow(2, state.zoom);
    state.centerWx = wxBefore - (sx - w / 2) / worldPx;
    state.centerWy = wyBefore - (sy - h / 2) / worldPx;
    clampCenter();
    drawMap();
  }

  mapCanvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = mapCanvas.getBoundingClientRect();
    zoomAt(e.deltaY < 0 ? 1.25 : 0.8, e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });

  mapCanvas.addEventListener("pointerdown", (e) => {
    mapCanvas.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size === 1) {
      gestureMoved = false;
      lastSingleX = e.clientX;
      lastSingleY = e.clientY;
    } else if (activePointers.size === 2) {
      gestureMoved = true;
      const pts = Array.from(activePointers.values());
      pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchStartZoom = state.zoom;
    }
  });

  mapCanvas.addEventListener("pointermove", (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      const dx = e.clientX - lastSingleX;
      const dy = e.clientY - lastSingleY;
      if (Math.hypot(dx, dy) > 4) {
        gestureMoved = true;
        if (state.followGps) {
          state.followGps = false;
          document.getElementById("chk-follow-gps").checked = false;
        }
      }
      lastSingleX = e.clientX;
      lastSingleY = e.clientY;
      const worldPx = 256 * Math.pow(2, state.zoom);
      state.centerWx -= dx / worldPx;
      state.centerWy -= dy / worldPx;
      clampCenter();
      drawMap();
    } else if (activePointers.size === 2 && pinchStartDist > 10) {
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const rect = mapCanvas.getBoundingClientRect();
      const sx = midX - rect.left;
      const sy = midY - rect.top;
      const vp = document.getElementById("viewport");
      const w = vp.clientWidth, h = vp.clientHeight;

      const [wxBefore, wyBefore] = screenToWorld(sx, sy, w, h);
      const targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, pinchStartZoom + Math.log2(dist / pinchStartDist)));
      state.zoom = targetZoom;
      const worldPx = 256 * Math.pow(2, state.zoom);
      state.centerWx = wxBefore - (sx - w / 2) / worldPx;
      state.centerWy = wyBefore - (sy - h / 2) / worldPx;
      clampCenter();
      drawMap();
    }
  });

  function onPointerEnd(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.delete(e.pointerId);

    if (activePointers.size === 1) {
      const rem = Array.from(activePointers.values())[0];
      lastSingleX = rem.x;
      lastSingleY = rem.y;
      return;
    }

    if (activePointers.size === 0 && !gestureMoved) {
      const now = Date.now();
      const rect = mapCanvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (now - lastTapTime < 280 && Math.hypot(sx - lastTapX, sy - lastTapY) < 36) {
        // Double tap -> zoom in
        zoomAt(1.8, sx, sy);
        lastTapTime = 0;
        return;
      }
      lastTapTime = now;
      lastTapX = sx;
      lastTapY = sy;

      // Single tap -> inspect tapped point
      const vp = document.getElementById("viewport");
      const [wx, wy] = screenToWorld(sx, sy, vp.clientWidth, vp.clientHeight);
      const lat = wy2lat(wy), lon = wx2lon(wx);
      state.followGps = false;
      state.selected = {
        source: "tap",
        name: `選択地点 (${lat.toFixed(3)}°N, ${lon.toFixed(3)}°E)`,
        lat,
        lon
      };
      syncControls();
      updateReadout();
      drawMap();
    }
  }

  mapCanvas.addEventListener("pointerup", onPointerEnd);
  mapCanvas.addEventListener("pointercancel", onPointerEnd);

  // --- Drawer & Bottom Sheet Controls ---

  const drawer = document.getElementById("settings-drawer");
  const backdrop = document.getElementById("settings-backdrop");
  const bottomSheet = document.getElementById("bottom-sheet");
  const sheetToggle = document.getElementById("sheet-toggle");

  function openDrawer() {
    drawer.classList.remove("hidden");
    backdrop.classList.remove("hidden");
  }
  function closeDrawer() {
    drawer.classList.add("hidden");
    backdrop.classList.add("hidden");
  }

  document.getElementById("btn-settings").addEventListener("click", openDrawer);
  document.getElementById("btn-close-settings").addEventListener("click", closeDrawer);
  backdrop.addEventListener("click", closeDrawer);

  sheetToggle.addEventListener("click", () => {
    const expanded = bottomSheet.classList.toggle("expanded");
    sheetToggle.setAttribute("aria-expanded", String(expanded));
    if (expanded) drawLegend();
  });

  // Also allow tapping the summary header to expand/collapse
  document.querySelector(".sheet-summary").addEventListener("click", () => {
    const expanded = bottomSheet.classList.toggle("expanded");
    sheetToggle.setAttribute("aria-expanded", String(expanded));
    if (expanded) drawLegend();
  });

  // --- Button Bindings ---

  document.getElementById("btn-gps").addEventListener("click", () => startGps(true));
  document.getElementById("btn-snap-gps").addEventListener("click", () => startGps(true));
  document.getElementById("btn-compass").addEventListener("click", toggleCompass);
  document.getElementById("btn-night").addEventListener("click", () => {
    state.nightMode = !state.nightMode;
    syncControls();
  });

  document.getElementById("btn-zoom-in").addEventListener("click", () => {
    const vp = document.getElementById("viewport");
    zoomAt(1.5, vp.clientWidth / 2, vp.clientHeight / 2);
  });
  document.getElementById("btn-zoom-out").addEventListener("click", () => {
    const vp = document.getElementById("viewport");
    zoomAt(1 / 1.5, vp.clientWidth / 2, vp.clientHeight / 2);
  });
  document.getElementById("btn-reset").addEventListener("click", () => {
    state.followGps = false;
    state.centerWx = lon2wx(130.65);
    state.centerWy = lat2wy(32.05);
    state.zoom = 7.7;
    syncControls();
    drawMap();
  });

  document.querySelectorAll("[data-star]").forEach(btn => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.star;
      if (STARS[key] && key !== state.star) {
        state.star = key;
        fullUpdate();
      }
    });
  });

  document.querySelectorAll("[data-view]").forEach(btn => {
    btn.addEventListener("click", () => {
      state.view = btn.dataset.view;
      fullUpdate();
    });
  });

  document.getElementById("chip-only-vis").addEventListener("click", () => {
    state.onlyVisible = !state.onlyVisible;
    fullUpdate();
  });
  document.getElementById("chk-only-vis").addEventListener("change", (e) => {
    state.onlyVisible = e.target.checked;
    fullUpdate();
  });
  document.getElementById("chk-refraction").addEventListener("change", (e) => {
    state.mode = e.target.checked ? "app" : "geom";
    fullUpdate();
  });
  document.getElementById("chk-follow-gps").addEventListener("change", (e) => {
    state.followGps = e.target.checked;
    if (state.followGps && state.gps.lat === null) startGps(true);
  });
  document.getElementById("opacity-slider").addEventListener("input", (e) => {
    state.opacity = Number(e.target.value) / 100;
    document.getElementById("opacity-val").textContent = `${e.target.value}%`;
    drawMap();
  });
  document.getElementById("tile-source").addEventListener("change", (e) => {
    state.tileSource = e.target.value;
    drawMap();
  });
  document.getElementById("year-slider").addEventListener("input", (e) => {
    state.year = Number(e.target.value);
    const d = parseDateYmd(state.obsDate);
    d.setFullYear(state.year);
    state.obsDate = formatDateYmd(d);
    fullUpdate();
  });

  function setObsDate(ymd) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return;
    state.obsDate = ymd;
    const d = parseDateYmd(ymd);
    const clampedYear = Math.max(2000, Math.min(2100, d.getFullYear()));
    const yearChanged = clampedYear !== state.year;
    state.year = clampedYear;
    if (yearChanged) {
      fullUpdate();
    } else {
      syncControls();
      updateReadout();
    }
  }

  function shiftObsDate(deltaDays) {
    const d = parseDateYmd(state.obsDate);
    d.setDate(d.getDate() + deltaDays);
    setObsDate(formatDateYmd(d));
  }

  document.getElementById("date-input").addEventListener("change", (e) => {
    if (e.target.value) setObsDate(e.target.value);
  });
  document.getElementById("btn-date-prev").addEventListener("click", () => shiftObsDate(-1));
  document.getElementById("btn-date-next").addEventListener("click", () => shiftObsDate(1));
  document.getElementById("btn-date-today").addEventListener("click", () => setObsDate(formatDateYmd(new Date())));

  document.getElementById("btn-go-coord").addEventListener("click", () => {
    const lat = parseFloat(document.getElementById("input-lat").value);
    const lon = parseFloat(document.getElementById("input-lon").value);
    if (Number.isNaN(lat) || Number.isNaN(lon) || lat < -85 || lat > 85 || lon < -180 || lon > 180) {
      showToast("正しい緯度・経度を入力してください（例: 31.165, 130.575）", 3500);
      return;
    }
    state.followGps = false;
    state.selected = { source: "manual", name: `指定座標 (${lat.toFixed(3)}°N, ${lon.toFixed(3)}°E)`, lat, lon };
    if (isInsideDemBounds(lon, lat)) {
      state.centerWx = lon2wx(lon);
      state.centerWy = lat2wy(lat);
      state.zoom = Math.max(state.zoom, 11.5);
    }
    syncControls();
    updateReadout();
    drawMap();
    closeDrawer();
  });

  window.addEventListener("resize", () => {
    drawLegend();
    drawMap();
  });

  // --- Initial Load & URL Params ---

  const httpsNote = document.getElementById("https-note");
  if (!window.isSecureContext) {
    httpsNote.textContent = "※ 現在非HTTPS環境で開かれています。スマホでGPSを使うにはHTTPS公開（GitHub Pages / Cloudflare Pages / Netlify等）またはlocalhostで開いてください。";
  } else {
    httpsNote.textContent = "HTTPS保護された環境です。右上のGPSボタンで現在地を取得できます。";
  }

  // Optional URL params: ?lat=31.165&lon=130.575&star=gacrux
  const params = new URLSearchParams(window.location.search);
  const qStar = params.get("star");
  if (qStar && STARS[qStar]) state.star = qStar;
  const qLat = parseFloat(params.get("lat"));
  const qLon = parseFloat(params.get("lon"));
  if (!Number.isNaN(qLat) && !Number.isNaN(qLon)) {
    state.selected = { source: "manual", name: `指定地点 (${qLat.toFixed(3)}°N, ${qLon.toFixed(3)}°E)`, lat: qLat, lon: qLon };
    state.centerWx = lon2wx(qLon);
    state.centerWy = lat2wy(qLat);
    state.zoom = 11.5;
  }

  function loadImg(src) {
    return new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = src;
    });
  }

  Promise.all([
    loadImg("./assets/kyushu_basemap.webp"),
    loadImg("./assets/kyushu_mercator_dem_z9.png")
  ]).then(([bImg, dImg]) => {
    baseImg = bImg;
    const c = document.createElement("canvas");
    c.width = dImg.width;
    c.height = dImg.height;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(dImg, 0, 0);
    try {
      demData = { w: dImg.width, h: dImg.height, data: ctx.getImageData(0, 0, dImg.width, dImg.height).data };
    } catch (err) {
      showToast("file:// 直接開きではDEM読込が制限されます。HTTPSサーバーまたはローカルサーバー経由で開いてください。", 8000);
      return;
    }
    fullUpdate();
  }).catch(() => {
    showToast("地図・DEMアセットの読み込みに失敗しました。", 6000);
  });

  // Update real-time altitude/azimuth & transit countdown every 10s
  setInterval(() => {
    if (demData) updateReadout();
  }, 10000);

  // Register Service Worker for offline PWA support (bypass HTTP cache for sw.js on iOS)
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" })
      .then((reg) => { reg.update().catch(() => {}); })
      .catch(() => {});
  }
})();
