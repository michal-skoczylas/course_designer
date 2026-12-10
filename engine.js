/**
 * DroneTrack Studio — Silnik domenowy (engine.js)
 * Model siatki ściankowej (Face-Grid) dla mat piankowych-puzzli 30×30 cm
 * o konfigurowalnej grubości T w klatce laboratoryjnej OptiTrack (Z-up, metry).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DroneTrackEngine = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const UNIT = 0.30; // 1 moduł = 30 cm

  const DEFAULT_CONFIG = {
    cageW: 3.0,
    cageD: 3.0,
    cageH: 3.0,
    workNx: 8,
    workNy: 8,
    workNz: 8,
    originX: 0.0,
    originY: 0.0,
    thicknessMm: 20,
    droneWcm: 15,
    droneHcm: 7,
    clearanceMarginCm: 10,
    hoverHeightM: 0.50,
  };

  const FOAM_COLORS = [
    { id: 'blue',   name: 'Niebieski',   hex: 0x2563eb, css: '#2563eb' },
    { id: 'red',    name: 'Czerwony',    hex: 0xdc2626, css: '#dc2626' },
    { id: 'yellow', name: 'Żółty',       hex: 0xeab308, css: '#eab308' },
    { id: 'green',  name: 'Zielony',     hex: 0x16a34a, css: '#16a34a' },
    { id: 'orange', name: 'Pomarańczowy', hex: 0xea580c, css: '#ea580c' },
    { id: 'slate',  name: 'Ciemnoszary', hex: 0x475569, css: '#475569' },
  ];

  const CMD_COLORS = {
    takeoff: '#17becf',
    forward: '#1f77b4',
    back: '#ff7f0e',
    left: '#9467bd',
    right: '#8c564b',
    up: '#e377c2',
    down: '#bcbd22',
    land: '#d62728',
    hover: '#2ca02c',
  };

  const CMD_TO_GESTURE = {
    takeoff: 'openhand',
    forward: 'openhand',
    back: 'shaka',
    left: 'left',
    right: 'right',
    up: 'v',
    down: 'dislike',
    land: 'ok',
    hover: 'closehand',
  };

  const HEADING_BASIS = {
    '+Y': { forward: [0, 1, 0], left: [-1, 0, 0] },
    '+X': { forward: [1, 0, 0], left: [0, 1, 0] },
    '-Y': { forward: [0, -1, 0], left: [1, 0, 0] },
    '-X': { forward: [-1, 0, 0], left: [0, -1, 0] },
  };

  const DEFAULT_PATH = {
    mode: 'smooth',
    heading: '+Y',
    speedMs: 0.15,
    start: null,
    waypoints: [],
    finish: null,
    autoPlanned: false,
  };

  const DEFAULT_SCORING = {
    corridorRadiusCm: 15,
    targetTimeS: null,
  };

  function normalizeScoringConfig(sc) {
    const s = sc && typeof sc === 'object' ? sc : {};
    const rad = Number(s.corridorRadiusCm);
    const corridorRadiusCm = Number.isFinite(rad)
      ? Math.max(5, Math.min(50, Math.round(rad)))
      : DEFAULT_SCORING.corridorRadiusCm;
    const rawT = s.targetTimeS === null || s.targetTimeS === '' || s.targetTimeS === undefined ? NaN : Number(s.targetTimeS);
    const targetTimeS = Number.isFinite(rawT) && rawT > 0
      ? Math.max(1, Math.min(600, Number(rawT.toFixed(1))))
      : null;
    return { corridorRadiusCm, targetTimeS };
  }

  function normalizeConfig(cfg) {
    const c = Object.assign({}, DEFAULT_CONFIG, cfg || {});
    c.cageW = Math.max(1.2, Number(c.cageW) || DEFAULT_CONFIG.cageW);
    c.cageD = Math.max(1.2, Number(c.cageD) || DEFAULT_CONFIG.cageD);
    c.cageH = Math.max(1.2, Number(c.cageH) || DEFAULT_CONFIG.cageH);
    c.workNx = Math.max(2, Math.min(20, Math.round(Number(c.workNx) || DEFAULT_CONFIG.workNx)));
    c.workNy = Math.max(2, Math.min(20, Math.round(Number(c.workNy) || DEFAULT_CONFIG.workNy)));
    c.workNz = Math.max(2, Math.min(16, Math.round(Number(c.workNz) || DEFAULT_CONFIG.workNz)));
    c.originX = Number.isFinite(Number(c.originX)) ? Number(c.originX) : 0.0;
    c.originY = Number.isFinite(Number(c.originY)) ? Number(c.originY) : 0.0;
    c.thicknessMm = Math.max(5, Math.min(30, Math.round(Number(c.thicknessMm) || DEFAULT_CONFIG.thicknessMm)));
    c.droneWcm = Math.max(5, Math.min(60, Number(c.droneWcm) || DEFAULT_CONFIG.droneWcm));
    c.droneHcm = Math.max(3, Math.min(40, Number(c.droneHcm) || DEFAULT_CONFIG.droneHcm));
    c.clearanceMarginCm = Math.max(0, Math.min(50, Number(c.clearanceMarginCm) || 0));
    c.hoverHeightM = Math.max(0.1, Math.min(2.5, Number(c.hoverHeightM) || DEFAULT_CONFIG.hoverHeightM));
    return c;
  }

  // Konwersja układu OptiTrack (Z-up) <-> Three.js (Y-up)
  function otToThree(x, y, z) {
    return [x, z, -y];
  }

  function threeToOt(tx, ty, tz) {
    return [tx, -tz, ty];
  }

  function getWorkBounds(cfg) {
    const c = normalizeConfig(cfg);
    const w = c.workNx * UNIT;
    const d = c.workNy * UNIT;
    const h = c.workNz * UNIT;
    return {
      x0: c.originX - w / 2,
      x1: c.originX + w / 2,
      y0: c.originY - d / 2,
      y1: c.originY + d / 2,
      z0: 0,
      z1: h,
      w,
      d,
      h,
    };
  }

  function getCageBounds(cfg) {
    const c = normalizeConfig(cfg);
    return {
      x0: c.originX - c.cageW / 2,
      x1: c.originX + c.cageW / 2,
      y0: c.originY - c.cageD / 2,
      y1: c.originY + c.cageD / 2,
      z0: 0,
      z1: c.cageH,
    };
  }

  function panelKey(type, ix, iy, iz) {
    return `${type}:${ix},${iy},${iz}`;
  }

  function parsePanelKey(key) {
    const m = /^(H|VX|VY):(-?\d+),(-?\d+),(-?\d+)$/.exec(String(key));
    if (!m) return null;
    return {
      type: m[1],
      ix: parseInt(m[2], 10),
      iy: parseInt(m[3], 10),
      iz: parseInt(m[4], 10),
    };
  }

  function isValidPanel(type, ix, iy, iz, cfg) {
    const c = normalizeConfig(cfg);
    if (!Number.isInteger(ix) || !Number.isInteger(iy) || !Number.isInteger(iz)) return false;
    if (type === 'H') {
      return ix >= 0 && ix < c.workNx && iy >= 0 && iy < c.workNy && iz >= 0 && iz <= c.workNz;
    }
    if (type === 'VX') {
      return ix >= 0 && ix <= c.workNx && iy >= 0 && iy < c.workNy && iz >= 0 && iz < c.workNz;
    }
    if (type === 'VY') {
      return ix >= 0 && ix < c.workNx && iy >= 0 && iy <= c.workNy && iz >= 0 && iz < c.workNz;
    }
    return false;
  }

  function panelBoxOt(panel, cfg) {
    const c = normalizeConfig(cfg);
    const wb = getWorkBounds(c);
    const T = c.thicknessMm / 1000.0;
    const { type, ix, iy, iz } = panel;
    let cx, cy, cz, sx, sy, sz;

    if (type === 'H') {
      cx = wb.x0 + (ix + 0.5) * UNIT;
      cy = wb.y0 + (iy + 0.5) * UNIT;
      cz = iz === 0 ? T / 2 : iz * UNIT;
      sx = UNIT;
      sy = UNIT;
      sz = T;
    } else if (type === 'VX') {
      cx = wb.x0 + ix * UNIT;
      cy = wb.y0 + (iy + 0.5) * UNIT;
      cz = (iz + 0.5) * UNIT;
      sx = T;
      sy = UNIT;
      sz = UNIT;
    } else {
      // VY
      cx = wb.x0 + (ix + 0.5) * UNIT;
      cy = wb.y0 + iy * UNIT;
      cz = (iz + 0.5) * UNIT;
      sx = UNIT;
      sy = T;
      sz = UNIT;
    }

    return {
      cx,
      cy,
      cz,
      sx,
      sy,
      sz,
      min: [cx - sx / 2, cy - sy / 2, cz - sz / 2],
      max: [cx + sx / 2, cy + sy / 2, cz + sz / 2],
    };
  }

  function panelEdges(panel) {
    const { type, ix, iy, iz } = panel;
    if (type === 'H') {
      return [
        `EX:${ix},${iy},${iz}`,
        `EX:${ix},${iy + 1},${iz}`,
        `EY:${ix},${iy},${iz}`,
        `EY:${ix + 1},${iy},${iz}`,
      ];
    }
    if (type === 'VX') {
      return [
        `EY:${ix},${iy},${iz}`,
        `EY:${ix},${iy},${iz + 1}`,
        `EZ:${ix},${iy},${iz}`,
        `EZ:${ix},${iy + 1},${iz}`,
      ];
    }
    // VY
    return [
      `EX:${ix},${iy},${iz}`,
      `EX:${ix},${iy},${iz + 1}`,
      `EZ:${ix},${iy},${iz}`,
      `EZ:${ix + 1},${iy},${iz}`,
    ];
  }

  function analyzeStructure(panelsMap, cfg) {
    const c = normalizeConfig(cfg);
    const edgeToKeys = new Map();
    const byColor = {};
    FOAM_COLORS.forEach(fc => { byColor[fc.id] = 0; });

    let countH = 0;
    let countVX = 0;
    let countVY = 0;

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    panelsMap.forEach((p, key) => {
      if (p.type === 'H') countH++;
      else if (p.type === 'VX') countVX++;
      else if (p.type === 'VY') countVY++;

      const cid = byColor[p.colorId] !== undefined ? p.colorId : 'blue';
      byColor[cid]++;

      const box = panelBoxOt(p, c);
      if (box.min[0] < minX) minX = box.min[0];
      if (box.min[1] < minY) minY = box.min[1];
      if (box.min[2] < minZ) minZ = box.min[2];
      if (box.max[0] > maxX) maxX = box.max[0];
      if (box.max[1] > maxY) maxY = box.max[1];
      if (box.max[2] > maxZ) maxZ = box.max[2];

      const edges = panelEdges(p);
      for (const ek of edges) {
        let arr = edgeToKeys.get(ek);
        if (!arr) {
          arr = [];
          edgeToKeys.set(ek, arr);
        }
        arr.push(key);
      }
    });

    // Liczenie fizycznych łączeń puzzli (90° i 180°)
    let joints90 = 0;
    let joints180 = 0;
    edgeToKeys.forEach(keys => {
      if (keys.length < 2) return;
      for (let i = 0; i < keys.length; i++) {
        const pi = panelsMap.get(keys[i]);
        for (let j = i + 1; j < keys.length; j++) {
          const pj = panelsMap.get(keys[j]);
          if (pi.type === pj.type) joints180++;
          else joints90++;
        }
      }
    });

    // BFS od podłogi (iz === 0) — wykrywanie lewitujących mat
    const groundedKeys = new Set();
    const queue = [];
    panelsMap.forEach((p, key) => {
      if (p.iz === 0) {
        groundedKeys.add(key);
        queue.push(key);
      }
    });

    let qIdx = 0;
    while (qIdx < queue.length) {
      const curKey = queue[qIdx++];
      const curPanel = panelsMap.get(curKey);
      const edges = panelEdges(curPanel);
      for (const ek of edges) {
        const neighbors = edgeToKeys.get(ek) || [];
        for (const nk of neighbors) {
          if (!groundedKeys.has(nk)) {
            groundedKeys.add(nk);
            queue.push(nk);
          }
        }
      }
    }

    const floatingKeys = new Set();
    panelsMap.forEach((_, key) => {
      if (!groundedKeys.has(key)) floatingKeys.add(key);
    });

    // Stabilność 90° dla składowych spójnych wśród uziemionych paneli
    const visitedComp = new Set();
    const unbracedKeys = new Set();

    groundedKeys.forEach(startKey => {
      if (visitedComp.has(startKey)) return;
      const comp = [];
      const typesInComp = new Set();
      const planesInComp = new Set();
      const cQueue = [startKey];
      visitedComp.add(startKey);

      let ci = 0;
      while (ci < cQueue.length) {
        const k = cQueue[ci++];
        const p = panelsMap.get(k);
        comp.push(k);
        typesInComp.add(p.type);
        if (p.type === 'VX') planesInComp.add(`VX:${p.ix}`);
        else if (p.type === 'VY') planesInComp.add(`VY:${p.iy}`);
        else planesInComp.add(`H:${p.iz}`);

        const edges = panelEdges(p);
        for (const ek of edges) {
          const neighbors = edgeToKeys.get(ek) || [];
          for (const nk of neighbors) {
            if (groundedKeys.has(nk) && !visitedComp.has(nk)) {
              visitedComp.add(nk);
              cQueue.push(nk);
            }
          }
        }
      }

      // Jeśli składowa ma panele pionowe, a wszystkie są tego samego typu i w jednej płaszczyźnie -> brak podparcia 90°
      const hasVertical = typesInComp.has('VX') || typesInComp.has('VY');
      if (hasVertical && typesInComp.size === 1 && planesInComp.size === 1) {
        for (const k of comp) unbracedKeys.add(k);
      }
    });

    return {
      totalMats: panelsMap.size,
      byColor,
      countH,
      countVX,
      countVY,
      joints90,
      joints180,
      floatingKeys,
      unbracedKeys,
      boundsOt: panelsMap.size > 0
        ? { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
        : null,
    };
  }

  // =========================================================================
  // GENERATORY PREFABÓW (zwracają tablicę { type, ix, iy, iz })
  // =========================================================================

  function buildColumnPanels(ix, iy, zStart, heightTiers, capTop) {
    const out = [];
    const h = Math.max(1, Math.round(heightTiers));
    const zs = Math.max(0, Math.round(zStart));
    for (let dz = 0; dz < h; dz++) {
      const z = zs + dz;
      out.push({ type: 'VX', ix, iy, iz: z });
      out.push({ type: 'VX', ix: ix + 1, iy, iz: z });
      out.push({ type: 'VY', ix, iy, iz: z });
      out.push({ type: 'VY', ix, iy: iy + 1, iz: z });
    }
    if (capTop) {
      out.push({ type: 'H', ix, iy, iz: zs + h });
    }
    return out;
  }

  function buildCornerPanels(ix, iy, zStart, heightTiers, rotIdx) {
    const out = [];
    const h = Math.max(1, Math.round(heightTiers));
    const zs = Math.max(0, Math.round(zStart));
    const r = ((rotIdx % 4) + 4) % 4;
    for (let dz = 0; dz < h; dz++) {
      const z = zs + dz;
      if (r === 0) {
        out.push({ type: 'VX', ix, iy, iz: z });
        out.push({ type: 'VY', ix, iy, iz: z });
      } else if (r === 1) {
        out.push({ type: 'VX', ix: ix + 1, iy, iz: z });
        out.push({ type: 'VY', ix, iy, iz: z });
      } else if (r === 2) {
        out.push({ type: 'VX', ix: ix + 1, iy, iz: z });
        out.push({ type: 'VY', ix, iy: iy + 1, iz: z });
      } else {
        out.push({ type: 'VX', ix, iy, iz: z });
        out.push({ type: 'VY', ix, iy: iy + 1, iz: z });
      }
    }
    return out;
  }

  /**
   * Samonośna bramka przelotowa:
   * - axis === 'Y': bramka ustawiona w poprzek osi Y (przelot wzdłuż Y), kotwica (ix, iy) = lewa noga.
   *   Otwór ma szerokość openW modułów w [ix+1 .. ix+openW], wysokość openH nad progiem baseH.
   * - axis === 'X': bramka w poprzek osi X (przelot wzdłuż X), kotwica (ix, iy) = dolna noga.
   */
  function buildGatePanels(ix, iy, axis, openW, openH, baseH) {
    const out = [];
    const w = Math.max(1, Math.round(openW || 2));
    const h = Math.max(1, Math.round(openH || 2));
    const b = Math.max(0, Math.round(baseH || 0));
    const topZ = b + h; // piętro poprzeczki górnej

    if (axis === 'X') {
      // Nogi narożne L po obu stronach otworu (stabilne 90°)
      for (let z = 0; z <= topZ; z++) {
        out.push({ type: 'VY', ix, iy: iy + 1, iz: z });
        out.push({ type: 'VX', ix, iy, iz: z });
        out.push({ type: 'VY', ix, iy: iy + w + 1, iz: z });
        out.push({ type: 'VX', ix, iy: iy + w + 1, iz: z });
      }
      // Próg dolny (jeśli baseH > 0)
      for (let z = 0; z < b; z++) {
        for (let ky = iy + 1; ky <= iy + w; ky++) {
          out.push({ type: 'VX', ix, iy: ky, iz: z });
        }
      }
      // Górna poprzeczka + półka pozioma (wzmacnia krawędź)
      for (let ky = iy + 1; ky <= iy + w; ky++) {
        out.push({ type: 'VX', ix, iy: ky, iz: topZ });
        out.push({ type: 'H', ix, iy: ky, iz: topZ });
      }
    } else {
      // Domyślnie axis === 'Y' (przelot wzdłuż osi Y)
      for (let z = 0; z <= topZ; z++) {
        out.push({ type: 'VX', ix: ix + 1, iy, iz: z });
        out.push({ type: 'VY', ix, iy, iz: z });
        out.push({ type: 'VX', ix: ix + w + 1, iy, iz: z });
        out.push({ type: 'VY', ix: ix + w + 1, iy, iz: z });
      }
      for (let z = 0; z < b; z++) {
        for (let kx = ix + 1; kx <= ix + w; kx++) {
          out.push({ type: 'VY', ix: kx, iy, iz: z });
        }
      }
      for (let kx = ix + 1; kx <= ix + w; kx++) {
        out.push({ type: 'VY', ix: kx, iy, iz: topZ });
        out.push({ type: 'H', ix: kx, iy, iz: topZ });
      }
    }
    return out;
  }

  function buildWallPanels(ix, iy, axis, length, heightTiers, withFeet, cfg) {
    const out = [];
    const c = normalizeConfig(cfg);
    const len = Math.max(1, Math.round(length || 2));
    const h = Math.max(1, Math.round(heightTiers || 1));

    if (axis === 'Y') {
      const footIx = ix < c.workNx ? ix : ix - 1;
      for (let ky = 0; ky < len; ky++) {
        for (let z = 0; z < h; z++) {
          out.push({ type: 'VX', ix, iy: iy + ky, iz: z });
        }
        if (withFeet) {
          out.push({ type: 'H', ix: footIx, iy: iy + ky, iz: 0 });
        }
      }
    } else {
      // axis === 'X'
      const footIy = iy < c.workNy ? iy : iy - 1;
      for (let kx = 0; kx < len; kx++) {
        for (let z = 0; z < h; z++) {
          out.push({ type: 'VY', ix: ix + kx, iy, iz: z });
        }
        if (withFeet) {
          out.push({ type: 'H', ix: ix + kx, iy: footIy, iz: 0 });
        }
      }
    }
    return out;
  }

  // =========================================================================
  // KOLIZJE I PRZEŚWITY Z LOGAMI LOTU / ŚCIEŻKĄ TESTOWĄ
  // =========================================================================

  function aabbDistance(aMin, aMax, bMin, bMax) {
    const gx = Math.max(0, aMin[0] - bMax[0], bMin[0] - aMax[0]);
    const gy = Math.max(0, aMin[1] - bMax[1], bMin[1] - aMax[1]);
    const gz = Math.max(0, aMin[2] - bMax[2], bMin[2] - aMax[2]);
    return Math.hypot(gx, gy, gz);
  }

  function evaluateTrajectoryAgainstPanels(pointsOt, panelsMap, cfg) {
    const c = normalizeConfig(cfg);
    if (!pointsOt || pointsOt.length === 0 || panelsMap.size === 0) {
      return {
        minClearanceCm: null,
        collisionCount: 0,
        nearCount: 0,
        closestPoint: null,
      };
    }

    const hw = (c.droneWcm / 100.0) / 2.0;
    const hh = (c.droneHcm / 100.0) / 2.0;
    const boxes = [];
    panelsMap.forEach(p => {
      boxes.push(panelBoxOt(p, c));
    });

    let minDistM = Infinity;
    let collisionCount = 0;
    let nearCount = 0;
    let closestPoint = null;
    const marginM = c.clearanceMarginCm / 100.0;

    for (let i = 0; i < pointsOt.length; i++) {
      const pt = pointsOt[i];
      const dMin = [pt.x - hw, pt.y - hw, pt.z - hh];
      const dMax = [pt.x + hw, pt.y + hw, pt.z + hh];

      let ptMin = Infinity;
      for (let b = 0; b < boxes.length; b++) {
        const box = boxes[b];
        const d = aabbDistance(dMin, dMax, box.min, box.max);
        if (d < ptMin) ptMin = d;
        if (ptMin === 0) break;
      }

      if (ptMin === 0) collisionCount++;
      else if (ptMin < marginM) nearCount++;

      if (ptMin < minDistM) {
        minDistM = ptMin;
        closestPoint = pt;
      }
    }

    return {
      minClearanceCm: Number((minDistM * 100.0).toFixed(1)),
      collisionCount,
      nearCount,
      closestPoint,
    };
  }

  function parseFlightCsv(csvText, fileName) {
    const lines = String(csvText || '').split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length < 2) {
      throw new Error(`Plik CSV "${fileName || ''}" ma zbyt mało wierszy.`);
    }

    const headers = lines[0].split(',').map(h => h.trim());
    const idxT = headers.indexOf('time_rel');
    const idxX = headers.indexOf('pos_x');
    const idxY = headers.indexOf('pos_y');
    const idxZ = headers.indexOf('pos_z');
    const idxYaw = headers.indexOf('yaw');
    const idxCmd = headers.indexOf('command');
    const idxState = headers.indexOf('flight_state');

    if (idxX === -1 || idxY === -1 || idxZ === -1) {
      throw new Error(`Plik CSV "${fileName || ''}" nie zawiera kolumn pos_x, pos_y, pos_z.`);
    }

    const raw = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',');
      if (cols.length <= Math.max(idxX, idxY, idxZ)) continue;
      const x = parseFloat(cols[idxX]);
      const y = parseFloat(cols[idxY]);
      const z = parseFloat(cols[idxZ]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const t = idxT !== -1 ? parseFloat(cols[idxT]) : i * 0.01;
      const yawParsed = idxYaw !== -1 && cols.length > idxYaw ? parseFloat(cols[idxYaw]) : NaN;
      const cmd = idxCmd !== -1 ? cols[idxCmd].trim() : 'none';
      const state = idxState !== -1 ? cols[idxState].trim() : '';
      raw.push({
        t: Number.isFinite(t) ? t : 0,
        x,
        y,
        z,
        yaw: Number.isFinite(yawParsed) ? yawParsed : null,
        cmd,
        state,
      });
    }

    if (raw.length < 2) {
      throw new Error(`Brak poprawnych próbek XYZ w pliku "${fileName || ''}".`);
    }

    return _downsampleAndSummarizeFlightPoints(raw, fileName || 'flight_log.csv');
  }

  function _downsampleAndSummarizeFlightPoints(raw, name) {
    // Próbkowanie z zachowaniem punktów zmiany komend (max ~2000 pkt)
    const maxPts = 2000;
    let points = raw;
    if (raw.length > maxPts) {
      const keep = new Set([0, raw.length - 1]);
      const step = Math.max(1, Math.ceil(raw.length / maxPts));
      for (let i = 0; i < raw.length; i += step) keep.add(i);
      for (let i = 1; i < raw.length; i++) {
        if (raw[i].cmd !== raw[i - 1].cmd) {
          keep.add(i - 1);
          keep.add(i);
        }
      }
      points = Array.from(keep).sort((a, b) => a - b).map(idx => raw[idx]);
    }

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const p of raw) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }

    return {
      name: name || 'flight_log.csv',
      rawCount: raw.length,
      sampleCount: points.length,
      duration: Number(Math.max(0, raw[raw.length - 1].t - raw[0].t).toFixed(2)),
      bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      points,
    };
  }

  function _closestPointOnSeg3D(p, a, b) {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const lenSq = abx * abx + aby * aby + abz * abz;
    if (lenSq < 1e-12) {
      return { x: a.x, y: a.y, z: a.z, dist: Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z) };
    }
    let t = ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const cx = a.x + abx * t;
    const cy = a.y + aby * t;
    const cz = a.z + abz * t;
    return { x: cx, y: cy, z: cz, dist: Math.hypot(p.x - cx, p.y - cy, p.z - cz) };
  }

  function compareTrajectoryToPlan(actualPointsOt, plannedSampledOt) {
    if (!actualPointsOt || actualPointsOt.length < 2 || !plannedSampledOt || plannedSampledOt.length < 2) {
      return null;
    }

    let sumDist = 0;
    let sumSq = 0;
    let maxDist = -1;
    let maxErrorPair = null;

    for (let i = 0; i < actualPointsOt.length; i++) {
      const p = actualPointsOt[i];
      let bestDist = Infinity;
      let bestProj = null;

      for (let j = 0; j < plannedSampledOt.length - 1; j++) {
        const res = _closestPointOnSeg3D(p, plannedSampledOt[j], plannedSampledOt[j + 1]);
        if (res.dist < bestDist) {
          bestDist = res.dist;
          bestProj = res;
        }
      }

      sumDist += bestDist;
      sumSq += bestDist * bestDist;
      if (bestDist > maxDist) {
        maxDist = bestDist;
        maxErrorPair = {
          actual: { x: p.x, y: p.y, z: p.z },
          planned: { x: bestProj.x, y: bestProj.y, z: bestProj.z },
        };
      }
    }

    const n = actualPointsOt.length;
    return {
      sampleCount: n,
      meanErrorCm: Number(((sumDist / n) * 100.0).toFixed(1)),
      rmseCm: Number((Math.sqrt(sumSq / n) * 100.0).toFixed(1)),
      maxErrorCm: Number((maxDist * 100.0).toFixed(1)),
      maxErrorPair,
    };
  }

  function _rdp3D(pts, eps) {
    if (pts.length <= 2) return pts.slice();
    const first = pts[0];
    const last = pts[pts.length - 1];
    let maxDist = -1;
    let maxIdx = 0;

    for (let i = 1; i < pts.length - 1; i++) {
      const d = _closestPointOnSeg3D(pts[i], first, last).dist;
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }

    if (maxDist > eps) {
      const left = _rdp3D(pts.slice(0, maxIdx + 1), eps);
      const right = _rdp3D(pts.slice(maxIdx), eps);
      return left.slice(0, -1).concat(right);
    }
    return [first, last];
  }

  function extractSimplifiedPlanFromLog(pointsOt, toleranceM = 0.14) {
    if (!pointsOt || pointsOt.length < 2) {
      return { start: null, waypoints: [], finish: null };
    }
    const airborne = pointsOt.filter(p => p.z >= 0.15);
    const src = airborne.length >= 2 ? airborne : pointsOt;
    let simplified = _rdp3D(src, Math.max(0.05, Number(toleranceM) || 0.14));

    if (simplified.length > 9) {
      const capped = [simplified[0]];
      const step = (simplified.length - 1) / 8;
      for (let k = 1; k < 8; k++) {
        capped.push(simplified[Math.round(k * step)]);
      }
      capped.push(simplified[simplified.length - 1]);
      simplified = capped;
    }

    const roundPt = (p, withAuto) => {
      const out = {
        x: Number(p.x.toFixed(2)),
        y: Number(p.y.toFixed(2)),
        z: Number(Math.max(0.0, p.z).toFixed(2)),
      };
      if (withAuto) out.auto = false;
      return out;
    };

    return {
      start: roundPt(simplified[0], false),
      waypoints: simplified.slice(1, -1).map(p => roundPt(p, true)),
      finish: roundPt(simplified[simplified.length - 1], false),
    };
  }

  function getActiveFlightWindow(pointsOt, trimIdle = true) {
    if (!pointsOt || pointsOt.length < 2) return null;

    let startIdx = 0;
    let endIdx = pointsOt.length - 1;

    if (trimIdle) {
      const isActive = p =>
        (p.cmd && p.cmd !== 'none' && p.cmd !== 'idle') || (Number.isFinite(p.z) && p.z >= 0.12);
      let first = -1;
      let last = -1;
      for (let i = 0; i < pointsOt.length; i++) {
        if (isActive(pointsOt[i])) {
          if (first === -1) first = i;
          last = i;
        }
      }
      if (first !== -1 && last - first >= 1) {
        startIdx = first;
        endIdx = last;
      }
    }

    const tStart = Number(pointsOt[startIdx].t) || 0;
    const points = [];
    let cumS = 0;

    for (let i = startIdx; i <= endIdx; i++) {
      const p = pointsOt[i];
      const tRel = Math.max(0, (Number(p.t) || 0) - tStart);
      if (points.length > 0) {
        const prev = points[points.length - 1];
        cumS += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
      }
      points.push({
        x: p.x,
        y: p.y,
        z: p.z,
        yaw: Number.isFinite(p.yaw) ? p.yaw : null,
        t: Number(p.t) || 0,
        tRel,
        s: cumS,
        cmd: p.cmd || 'none',
        state: p.state || '',
      });
    }

    const tEnd = points[points.length - 1].t;
    const durationS = Math.max(0, points[points.length - 1].tRel);
    const hasYaw = points.some(p => Number.isFinite(p.yaw) && Math.abs(p.yaw) > 1e-4);
    return {
      startIdx,
      endIdx,
      tStart,
      tEnd,
      durationS,
      totalDistM: cumS,
      hasYaw,
      points,
    };
  }

  function _toYawRad(val) {
    return Math.abs(val) > 6.35 ? (val * Math.PI) / 180 : val;
  }

  function sampleFlightLogAtTime(activeLog, tRel) {
    if (!activeLog || !activeLog.points || activeLog.points.length === 0) return null;
    const pts = activeLog.points;
    if (pts.length === 1) {
      const p = pts[0];
      return {
        x: p.x,
        y: p.y,
        z: p.z,
        yaw: activeLog.hasYaw && Number.isFinite(p.yaw) ? _toYawRad(p.yaw) : null,
        s: 0,
        tRel: 0,
        tx: 0,
        ty: 1,
        tz: 0,
        cmd: p.cmd,
        state: p.state,
      };
    }

    const t = Math.max(0, Math.min(activeLog.durationS || 0, Number(tRel) || 0));
    let lo = 0;
    let hi = pts.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].tRel <= t) lo = mid;
      else hi = mid;
    }

    const a = pts[lo];
    const b = pts[Math.min(pts.length - 1, lo + 1)];
    const dt = b.tRel - a.tRel;
    const alpha = dt > 1e-6 ? Math.max(0, Math.min(1, (t - a.tRel) / dt)) : 0;

    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let dz = b.z - a.z;
    let segLen = Math.hypot(dx, dy, dz);
    if (segLen < 1e-4) {
      const look = pts[Math.min(pts.length - 1, lo + 3)];
      const lx = look.x - a.x;
      const ly = look.y - a.y;
      const lz = look.z - a.z;
      const lLen = Math.hypot(lx, ly, lz);
      if (lLen >= 1e-4) {
        dx = lx; dy = ly; dz = lz; segLen = lLen;
      }
    }
    const tx = segLen > 1e-6 ? dx / segLen : 0;
    const ty = segLen > 1e-6 ? dy / segLen : 1;
    const tz = segLen > 1e-6 ? dz / segLen : 0;

    let yaw = null;
    if (activeLog.hasYaw) {
      if (Number.isFinite(a.yaw) && Number.isFinite(b.yaw)) {
        const ya = _toYawRad(a.yaw);
        const yb = _toYawRad(b.yaw);
        let diff = yb - ya;
        while (diff > Math.PI) diff -= 2 * Math.PI;
        while (diff < -Math.PI) diff += 2 * Math.PI;
        yaw = ya + diff * alpha;
      } else if (Number.isFinite(a.yaw)) {
        yaw = _toYawRad(a.yaw);
      } else if (Number.isFinite(b.yaw)) {
        yaw = _toYawRad(b.yaw);
      }
    }

    return {
      x: a.x + (b.x - a.x) * alpha,
      y: a.y + (b.y - a.y) * alpha,
      z: a.z + (b.z - a.z) * alpha,
      yaw,
      s: a.s + (b.s - a.s) * alpha,
      tRel: t,
      tx,
      ty,
      tz,
      cmd: alpha < 0.5 ? a.cmd : b.cmd,
      state: alpha < 0.5 ? a.state : b.state,
    };
  }

  function samplePlannedAtDist(sampledPlanned, distM) {
    if (!sampledPlanned || sampledPlanned.length === 0) return null;
    if (sampledPlanned.length === 1) {
      const p = sampledPlanned[0];
      return { x: p.x, y: p.y, z: p.z, s: 0, tx: 0, ty: 1, tz: 0 };
    }

    const total = Number.isFinite(sampledPlanned[sampledPlanned.length - 1].s)
      ? sampledPlanned[sampledPlanned.length - 1].s
      : 0;
    const targetS = Math.max(0, Math.min(total, Number(distM) || 0));

    let lo = 0;
    let hi = sampledPlanned.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if ((sampledPlanned[mid].s || 0) <= targetS) lo = mid;
      else hi = mid;
    }

    const a = sampledPlanned[lo];
    const b = sampledPlanned[Math.min(sampledPlanned.length - 1, lo + 1)];
    const ds = (b.s || 0) - (a.s || 0);
    const alpha = ds > 1e-6 ? Math.max(0, Math.min(1, (targetS - (a.s || 0)) / ds)) : 0;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);

    return {
      x: a.x + dx * alpha,
      y: a.y + dy * alpha,
      z: a.z + dz * alpha,
      s: targetS,
      tx: len > 1e-6 ? dx / len : 0,
      ty: len > 1e-6 ? dy / len : 1,
      tz: len > 1e-6 ? dz / len : 0,
    };
  }

  function projectPointOntoPolyline(pt, sampledPlanned) {
    if (!pt || !sampledPlanned || sampledPlanned.length === 0) return null;
    if (sampledPlanned.length === 1) {
      const p = sampledPlanned[0];
      return {
        x: p.x,
        y: p.y,
        z: p.z,
        s: 0,
        dist: Math.hypot(pt.x - p.x, pt.y - p.y, pt.z - p.z),
        tx: 0,
        ty: 1,
        tz: 0,
      };
    }

    let bestDist = Infinity;
    let best = null;
    for (let i = 0; i < sampledPlanned.length - 1; i++) {
      const a = sampledPlanned[i];
      const b = sampledPlanned[i + 1];
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const abz = b.z - a.z;
      const lenSq = abx * abx + aby * aby + abz * abz;
      let t = 0;
      if (lenSq >= 1e-12) {
        t = ((pt.x - a.x) * abx + (pt.y - a.y) * aby + (pt.z - a.z) * abz) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const cx = a.x + abx * t;
      const cy = a.y + aby * t;
      const cz = a.z + abz * t;
      const dist = Math.hypot(pt.x - cx, pt.y - cy, pt.z - cz);
      if (dist < bestDist) {
        bestDist = dist;
        const len = Math.sqrt(lenSq);
        const sa = a.s || 0;
        const sb = b.s || sa;
        best = {
          x: cx,
          y: cy,
          z: cz,
          s: sa + (sb - sa) * t,
          dist,
          tx: len > 1e-6 ? abx / len : 0,
          ty: len > 1e-6 ? aby / len : 1,
          tz: len > 1e-6 ? abz / len : 0,
        };
      }
    }
    return best;
  }

  function scoreFlightAgainstPlan(actualPointsOt, pathObj, plannedPoly, panelsMap, cfg, scoringCfg, opts) {
    if (!actualPointsOt || actualPointsOt.length < 2 || !plannedPoly || !plannedPoly.sampled || plannedPoly.sampled.length < 2) {
      return null;
    }

    const c = normalizeConfig(cfg);
    const sc = normalizeScoringConfig(scoringCfg);
    const trimIdle = !opts || opts.trimIdle !== false;
    const activeLog = getActiveFlightWindow(actualPointsOt, trimIdle);
    if (!activeLog || activeLog.points.length < 2) return null;

    const plannedPts = plannedPoly.sampled;
    const actPts = activeLog.points;
    const R = sc.corridorRadiusCm / 100.0;

    let sumCredit = 0;
    let sumSqErr = 0;
    let sumSqZ = 0;
    let maxErrorM = 0;
    let inCorridorCount = 0;
    let perfectCount = 0;

    const sampleErrorsCm = new Array(actPts.length);
    const sampleStatuses = new Array(actPts.length);
    const sampleCredits = new Array(actPts.length);

    for (let i = 0; i < actPts.length; i++) {
      const p = actPts[i];
      const proj = projectPointOntoPolyline(p, plannedPts);
      const d = proj ? proj.dist : 0;
      const dz = proj ? Math.abs(p.z - proj.z) : 0;

      sumSqErr += d * d;
      sumSqZ += dz * dz;
      if (d > maxErrorM) maxErrorM = d;

      let status = 'outside';
      let credit = 0;
      if (d <= R * 0.5) {
        status = 'perfect';
        credit = 1.0;
        perfectCount++;
        inCorridorCount++;
      } else if (d <= R) {
        status = 'margin';
        credit = 1.0 - 0.5 * ((d - R * 0.5) / (R * 0.5));
        inCorridorCount++;
      } else if (d <= R * 2.5) {
        status = 'outside';
        credit = 0.5 * (1.0 - (d - R) / (R * 1.5));
      }

      sampleErrorsCm[i] = Number((d * 100.0).toFixed(1));
      sampleStatuses[i] = status;
      sampleCredits[i] = credit;
      sumCredit += credit;
    }

    const n = actPts.length;
    const avgCredit = sumCredit / n;
    const precisionScore = Math.round(350 * avgCredit);
    const inCorridorPct = Number(((inCorridorCount / n) * 100.0).toFixed(1));
    const perfectPct = Number(((perfectCount / n) * 100.0).toFixed(1));
    const rmseCm = Number((Math.sqrt(sumSqErr / n) * 100.0).toFixed(1));
    const zRmseCm = Number((Math.sqrt(sumSqZ / n) * 100.0).toFixed(1));
    const maxErrorCm = Number((maxErrorM * 100.0).toFixed(1));

    // Pokrycie trasy planowanej (zapobiega oszukaniu wyniku przez zawis na starcie)
    let sumPlannedCov = 0;
    for (let j = 0; j < plannedPts.length; j++) {
      const q = plannedPts[j];
      let minD = Infinity;
      for (let i = 0; i < actPts.length - 1; i++) {
        const res = _closestPointOnSeg3D(q, actPts[i], actPts[i + 1]);
        if (res.dist < minD) minD = res.dist;
      }
      let cov = 0;
      if (minD <= R) cov = 1.0;
      else if (minD <= R * 1.5) cov = 1.0 - (minD - R) / (R * 0.5);
      sumPlannedCov += cov;
    }
    const coverageRatio = sumPlannedCov / plannedPts.length;
    const coveragePct = Number((coverageRatio * 100.0).toFixed(1));
    const coverageScore = Math.round(350 * coverageRatio);

    // Czas przelotu (ważony pokryciem)
    const cmdPlan = buildGestureCommandPlan(pathObj, plannedPoly, c);
    const refTimeS = sc.targetTimeS
      ? sc.targetTimeS
      : Math.max(5.0, cmdPlan.totalTimeS || plannedPoly.cruiseDurationS || 10.0);
    const activeDurationS = Math.max(0.1, activeLog.durationS);
    const timeEfficiency = activeDurationS <= refTimeS ? 1.0 : Math.pow(refTimeS / activeDurationS, 0.85);
    const timeScore = Math.round(300 * timeEfficiency * coverageRatio);

    const totalScore = Math.max(0, Math.min(1000, precisionScore + coverageScore + timeScore));

    let rank = 'D';
    let rankLabel = 'Do poprawy';
    let stars = 0;
    if (totalScore >= 900) {
      rank = 'S'; rankLabel = 'Mistrzowski'; stars = 3;
    } else if (totalScore >= 780) {
      rank = 'A'; rankLabel = 'Świetny'; stars = 3;
    } else if (totalScore >= 640) {
      rank = 'B'; rankLabel = 'Dobry'; stars = 2;
    } else if (totalScore >= 480) {
      rank = 'C'; rankLabel = 'Zaliczony'; stars = 1;
    }

    const badges = [];
    if (inCorridorPct >= 85 || rmseCm <= sc.corridorRadiusCm * 0.65) {
      badges.push({ id: 'sniper', icon: '🎯', name: 'Snajper' });
    }
    if (coveragePct >= 90) {
      badges.push({ id: 'full', icon: '🏁', name: 'Pełna trasa' });
    }
    if (activeDurationS <= refTimeS && coveragePct >= 80) {
      badges.push({ id: 'fast', icon: '⚡', name: 'Błyskawica' });
    }
    if (zRmseCm <= 8.0 && coveragePct >= 60) {
      badges.push({ id: 'stable_z', icon: '🧘', name: 'Stabilny Z' });
    }

    return {
      totalScore,
      rank,
      rankLabel,
      stars,
      badges,
      precisionScore,
      coverageScore,
      timeScore,
      inCorridorPct,
      perfectPct,
      coveragePct,
      rmseCm,
      zRmseCm,
      maxErrorCm,
      activeDurationS: Number(activeDurationS.toFixed(1)),
      refTimeS: Number(refTimeS.toFixed(1)),
      corridorRadiusCm: sc.corridorRadiusCm,
      activeLog,
      sampleErrorsCm,
      sampleStatuses,
      sampleCredits,
    };
  }

  /**
   * Ocenia pojedynczą klatkę telemetryczną na żywo względem przeszkód oraz trasy planowanej.
   */
  function evaluateLiveFrame(frame, plannedPoly, panelsMap, cfg, scoringCfg) {
    if (!frame || typeof frame !== 'object') return null;
    const x = Number(frame.x);
    const y = Number(frame.y);
    const z = Number(frame.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;

    const c = normalizeConfig(cfg);
    const sc = normalizeScoringConfig(scoringCfg);
    const hw = (c.droneWcm / 100) / 2;
    const hh = (c.droneHcm / 100) / 2;
    const boxes = _panelBoxes(panelsMap, c);

    let clearanceCm = null;
    let collision = false;
    let nearObstacle = false;
    if (boxes.length > 0) {
      const clrM = pointClearanceToBoxes({ x, y, z }, boxes, hw, hh);
      clearanceCm = Number((clrM * 100.0).toFixed(1));
      collision = clrM <= 0;
      nearObstacle = clrM > 0 && clearanceCm < c.clearanceMarginCm;
    }

    const cb = getCageBounds(c);
    const wb = getWorkBounds(c);
    const inCage = x >= cb.x0 && x <= cb.x1 && y >= cb.y0 && y <= cb.y1 && z >= cb.z0 && z <= cb.z1;
    const inWorkArea = x >= wb.x0 && x <= wb.x1 && y >= wb.y0 && y <= wb.y1 && z >= wb.z0 && z <= wb.z1;

    let plannedProj = null;
    let errCm = null;
    let corridorStatus = null;
    let progressPct = null;

    if (plannedPoly && plannedPoly.sampled && plannedPoly.sampled.length >= 2) {
      const proj = projectPointOntoPolyline({ x, y, z }, plannedPoly.sampled);
      if (proj) {
        plannedProj = proj;
        const Rcm = sc.corridorRadiusCm;
        errCm = Number((proj.dist * 100.0).toFixed(1));
        if (errCm <= Rcm * 0.5) corridorStatus = 'perfect';
        else if (errCm <= Rcm) corridorStatus = 'margin';
        else corridorStatus = 'outside';
        progressPct = plannedPoly.lengthM > 1e-4
          ? Number(Math.max(0, Math.min(100, (proj.s / plannedPoly.lengthM) * 100.0)).toFixed(1))
          : 0;
      }
    }

    return {
      x,
      y,
      z,
      clearanceCm,
      collision,
      nearObstacle,
      inCage,
      inWorkArea,
      plannedProj,
      errCm,
      corridorStatus,
      progressPct,
    };
  }

  /**
   * Konwertuje nagrane próbki live do struktury logu CSV kompatybilnej z gamifikacją i odtwarzaczem.
   */
  function buildRecordedFlightLog(samples, name) {
    if (!Array.isArray(samples) || samples.length < 2) {
      throw new Error('Za mało nagranych próbek XYZ (min. 2 próbki).');
    }
    const valid = [];
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      if (!s) continue;
      const x = Number(s.x);
      const y = Number(s.y);
      const z = Number(s.z);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const rawT = Number.isFinite(Number(s.t)) ? Number(s.t) : i * 0.03;
      const rawYaw = s.yaw !== undefined && s.yaw !== null && s.yaw !== '' ? Number(s.yaw) : NaN;
      valid.push({
        rawT,
        x,
        y,
        z,
        yaw: Number.isFinite(rawYaw) ? rawYaw : null,
        cmd: String(s.cmd || s.command || 'none').trim() || 'none',
        state: String(s.state || s.flight_state || 'LIVE').trim(),
      });
    }
    if (valid.length < 2) {
      throw new Error('Za mało poprawnych próbek XYZ w nagraniu.');
    }
    const t0 = valid[0].rawT;
    const normalized = valid.map(v => ({
      t: Number(Math.max(0, v.rawT - t0).toFixed(4)),
      x: v.x,
      y: v.y,
      z: v.z,
      yaw: v.yaw,
      cmd: v.cmd,
      state: v.state,
    }));
    return _downsampleAndSummarizeFlightPoints(normalized, name || 'live_recording.csv');
  }

  /**
   * Eksportuje nagrane próbki live do formatu CSV zgodnego z parserem DroneTrack i plot_flight_data.py.
   */
  function exportFlightSamplesToCsv(samples) {
    const header = 'time_rel,pos_x,pos_y,pos_z,roll,pitch,yaw,command,flight_state,gesture,battery_vbat,battery_pct';
    if (!Array.isArray(samples) || samples.length === 0) return `${header}\n`;
    const valid = samples.filter(s =>
      s && Number.isFinite(Number(s.x)) && Number.isFinite(Number(s.y)) && Number.isFinite(Number(s.z))
    );
    if (valid.length === 0) return `${header}\n`;
    const t0 = Number.isFinite(Number(valid[0].t)) ? Number(valid[0].t) : 0;
    const rows = [header];
    for (let i = 0; i < valid.length; i++) {
      const s = valid[i];
      const tRel = Number.isFinite(Number(s.t)) ? Math.max(0, Number(s.t) - t0) : i * 0.03;
      const num = (v, dec) => (Number.isFinite(Number(v)) ? Number(v).toFixed(dec) : '0');
      const esc = val => String(val || '').replace(/[\r\n,]+/g, '_');
      rows.push([
        tRel.toFixed(4),
        Number(s.x).toFixed(4),
        Number(s.y).toFixed(4),
        Number(s.z).toFixed(4),
        num(s.roll, 4),
        num(s.pitch, 4),
        num(s.yaw, 4),
        esc(s.cmd || s.command || 'none'),
        esc(s.state || s.flight_state || 'LIVE'),
        esc(s.gesture || 'none'),
        num(s.battery_vbat, 3),
        num(s.battery_pct, 1),
      ].join(','));
    }
    return `${rows.join('\n')}\n`;
  }

  // =========================================================================
  // EKSPORT STEP AP214 (Z-up, milimetry)
  // =========================================================================

  function exportSTEP(panelsMap, cfg, projectName) {
    if (!panelsMap || panelsMap.size === 0) {
      throw new Error('Brak mat na arenie do wyeksportowania do STEP.');
    }
    const c = normalizeConfig(cfg);

    let idCounter = 1;
    const lines = [];
    const add = (str) => {
      const id = idCounter++;
      lines.push(`#${id}=${str};`);
      return `#${id}`;
    };
    const f = (n) => Number(n.toFixed(4)).toString();

    const appCtx = add("APPLICATION_CONTEXT('automotive_design')");
    add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${appCtx})`);
    const prodCtx = add(`PRODUCT_CONTEXT('',${appCtx},'mechanical')`);
    const safeName = String(projectName || 'DroneTrack_Course').replace(/'/g, '');
    const product = add(`PRODUCT('${safeName}','${safeName}','',(${prodCtx}))`);
    const prodDefForm = add(`PRODUCT_DEFINITION_FORMATION('','',${product})`);
    const prodDefCtx = add(`PRODUCT_DEFINITION_CONTEXT('part definition',${appCtx},'design')`);
    const prodDef = add(`PRODUCT_DEFINITION('design','',${prodDefForm},${prodDefCtx})`);
    const prodDefShape = add(`PRODUCT_DEFINITION_SHAPE('','',${prodDef})`);

    const unitLen = add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
    const unitAng = add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
    const unitSol = add('(NAMED_UNIT(*)SOLID_ANGLE_UNIT()SI_UNIT($,.STERADIAN.))');
    const uncert = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.01),${unitLen},'distance_accuracy_value','confusion accuracy')`);
    const geomCtx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${uncert}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${unitLen},${unitAng},${unitSol}))REPRESENTATION_CONTEXT('Context3D','3D Context'))`);

    const origPt = add("CARTESIAN_POINT('',(0.,0.,0.))");
    const dirZ = add("DIRECTION('',(0.,0.,1.))");
    const dirX = add("DIRECTION('',(1.,0.,0.))");
    const globalAxis = add(`AXIS2_PLACEMENT_3D('',${origPt},${dirZ},${dirX})`);

    const dPosX = add("DIRECTION('',(1.,0.,0.))");
    const dNegX = add("DIRECTION('',(-1.,0.,0.))");
    const dPosY = add("DIRECTION('',(0.,1.,0.))");
    const dNegY = add("DIRECTION('',(0.,-1.,0.))");
    const dPosZ = add("DIRECTION('',(0.,0.,1.))");
    const dNegZ = add("DIRECTION('',(0.,0.,-1.))");

    const solids = [];
    let matIdx = 1;

    panelsMap.forEach(panel => {
      const box = panelBoxOt(panel, c);
      const x0 = box.min[0] * 1000, x1 = box.max[0] * 1000;
      const y0 = box.min[1] * 1000, y1 = box.max[1] * 1000;
      const z0 = box.min[2] * 1000, z1 = box.max[2] * 1000;

      const pts = [
        [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
        [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
      ];
      const cp = pts.map(([x, y, z]) => add(`CARTESIAN_POINT('',(${f(x)},${f(y)},${f(z)}))`));
      const vp = cp.map(pt => add(`VERTEX_POINT('',${pt})`));

      const edgeDefs = [
        [0, 1, dPosX], [1, 2, dPosY], [2, 3, dNegX], [3, 0, dNegY],
        [4, 5, dPosX], [5, 6, dPosY], [6, 7, dNegX], [7, 4, dNegY],
        [0, 4, dPosZ], [1, 5, dPosZ], [2, 6, dPosZ], [3, 7, dPosZ],
      ];
      const ec = edgeDefs.map(([i0, i1, dRef]) => {
        const vec = add(`VECTOR('',${dRef},1.)`);
        const ln = add(`LINE('',${cp[i0]},${vec})`);
        return add(`EDGE_CURVE('',${vp[i0]},${vp[i1]},${ln},.T.)`);
      });

      const faceDefs = [
        { origin: cp[0], norm: dNegZ, refX: dPosX, edges: [[3, '.F.'], [2, '.F.'], [1, '.F.'], [0, '.F.']] },
        { origin: cp[4], norm: dPosZ, refX: dPosX, edges: [[4, '.T.'], [5, '.T.'], [6, '.T.'], [7, '.T.']] },
        { origin: cp[0], norm: dNegY, refX: dPosX, edges: [[0, '.T.'], [9, '.T.'], [4, '.F.'], [8, '.F.']] },
        { origin: cp[2], norm: dPosY, refX: dNegX, edges: [[2, '.T.'], [11, '.T.'], [6, '.F.'], [10, '.F.']] },
        { origin: cp[3], norm: dNegX, refX: dNegY, edges: [[3, '.T.'], [8, '.T.'], [7, '.F.'], [11, '.F.']] },
        { origin: cp[1], norm: dPosX, refX: dPosY, edges: [[1, '.T.'], [10, '.T.'], [5, '.F.'], [9, '.F.']] },
      ];

      const faces = faceDefs.map(fd => {
        const oes = fd.edges.map(([ei, ori]) => add(`ORIENTED_EDGE('',*,*,${ec[ei]},${ori})`));
        const loop = add(`EDGE_LOOP('',(${oes.join(',')}))`);
        const bound = add(`FACE_OUTER_BOUND('',${loop},.T.)`);
        const axis = add(`AXIS2_PLACEMENT_3D('',${fd.origin},${fd.norm},${fd.refX})`);
        const plane = add(`PLANE('',${axis})`);
        return add(`ADVANCED_FACE('',(${bound}),${plane},.T.)`);
      });

      const shell = add(`CLOSED_SHELL('',(${faces.join(',')}))`);
      const solid = add(`MANIFOLD_SOLID_BREP('Mat_${matIdx}_${panel.type}',${shell})`);
      solids.push(solid);
      matIdx++;
    });

    const shapeRep = add(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${[globalAxis, ...solids].join(',')}),${geomCtx})`);
    add(`SHAPE_DEFINITION_REPRESENTATION(${prodDefShape},${shapeRep})`);

    const nowIso = new Date().toISOString().split('.')[0];
    return [
      'ISO-10303-21;',
      'HEADER;',
      `FILE_DESCRIPTION(('DroneTrack Studio 3D Course - 30x30cm Puzzle Mats (${c.thicknessMm}mm)'),'2;1');`,
      `FILE_NAME('${safeName}.stp','${nowIso}',('DroneTrack Studio'),('Engineering Thesis'),'DroneTrack STEP Exporter','DroneTrack Studio','');`,
      "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
      'ENDSEC;',
      'DATA;',
      ...lines,
      'ENDSEC;',
      'END-ISO-10303-21;',
      '',
    ].join('\n');
  }

  // =========================================================================
  // PLANOWANIE TORU PRZELOTU 3D, KOLIZJE ODCINKÓW I KOMENDY GESTÓW
  // =========================================================================

  function _normPoint(pt, withAuto) {
    if (!pt || typeof pt !== 'object') return null;
    const x = Number(pt.x);
    const y = Number(pt.y);
    const z = Number(pt.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    const out = {
      x: Number(x.toFixed(3)),
      y: Number(y.toFixed(3)),
      z: Number(z.toFixed(3)),
    };
    if (withAuto) out.auto = Boolean(pt.auto);
    return out;
  }

  function normalizePath(pathObj) {
    const p = pathObj && typeof pathObj === 'object' ? pathObj : {};
    const mode = p.mode === 'axial' ? 'axial' : 'smooth';
    const heading = HEADING_BASIS[p.heading] ? p.heading : DEFAULT_PATH.heading;
    const rawSpd = Number(p.speedMs);
    const speedMs = Number.isFinite(rawSpd)
      ? Math.max(0.05, Math.min(2.0, Number(rawSpd.toFixed(2))))
      : DEFAULT_PATH.speedMs;
    const waypoints = Array.isArray(p.waypoints)
      ? p.waypoints.map(w => _normPoint(w, true)).filter(Boolean)
      : [];
    return {
      mode,
      heading,
      speedMs,
      start: _normPoint(p.start, false),
      waypoints,
      finish: _normPoint(p.finish, false),
      autoPlanned: Boolean(p.autoPlanned),
    };
  }

  function getOrderedAnchors(pathObj) {
    const p = normalizePath(pathObj);
    const out = [];
    if (p.start) {
      out.push({ x: p.start.x, y: p.start.y, z: p.start.z, kind: 'start', wpIndex: -1, auto: false });
    }
    p.waypoints.forEach((w, idx) => {
      out.push({ x: w.x, y: w.y, z: w.z, kind: 'wp', wpIndex: idx, auto: Boolean(w.auto) });
    });
    if (p.finish) {
      out.push({ x: p.finish.x, y: p.finish.y, z: p.finish.z, kind: 'finish', wpIndex: -1, auto: false });
    }
    return out;
  }

  function _ptArr(p) {
    return Array.isArray(p) ? p : [p.x, p.y, p.z];
  }

  function segmentIntersectsAABB(pA, pB, bMin, bMax) {
    const a = _ptArr(pA);
    const b = _ptArr(pB);
    let tMin = 0.0;
    let tMax = 1.0;

    for (let k = 0; k < 3; k++) {
      const d = b[k] - a[k];
      if (Math.abs(d) < 1e-12) {
        if (a[k] < bMin[k] || a[k] > bMax[k]) return false;
      } else {
        const inv = 1.0 / d;
        let t1 = (bMin[k] - a[k]) * inv;
        let t2 = (bMax[k] - a[k]) * inv;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) return false;
      }
    }
    return tMax >= 0.0 && tMin <= 1.0;
  }

  function _panelBoxes(panelsMap, cfg) {
    const c = normalizeConfig(cfg);
    const boxes = [];
    if (!panelsMap) return boxes;
    panelsMap.forEach(p => boxes.push(panelBoxOt(p, c)));
    return boxes;
  }

  function isSegmentClear(pA, pB, boxes, hw, hh, pad) {
    if (!boxes || boxes.length === 0) return true;
    const effPad = pad > 0 ? Math.max(0, pad - 1e-6) : 0;
    const ex = hw + effPad;
    const ey = hw + effPad;
    const ez = hh + effPad;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (
        segmentIntersectsAABB(
          pA,
          pB,
          [box.min[0] - ex, box.min[1] - ey, box.min[2] - ez],
          [box.max[0] + ex, box.max[1] + ey, box.max[2] + ez]
        )
      ) {
        return false;
      }
    }
    return true;
  }

  function pointClearanceToBoxes(pt, boxes, hw, hh) {
    if (!boxes || boxes.length === 0) return Infinity;
    const dMin = [pt.x - hw, pt.y - hw, pt.z - hh];
    const dMax = [pt.x + hw, pt.y + hw, pt.z + hh];
    let minDist = Infinity;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      const d = aabbDistance(dMin, dMax, box.min, box.max);
      if (d < minDist) minDist = d;
      if (minDist === 0) return 0;
    }
    return minDist;
  }

  function sampleCatmullRom(pts, samplesPerSeg = 18, tension = 0.35) {
    if (!pts || pts.length === 0) return [];
    const clean = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (clean.length === 0) {
        clean.push({ x: p.x, y: p.y, z: p.z });
      } else {
        const prev = clean[clean.length - 1];
        if (Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z) >= 1e-4) {
          clean.push({ x: p.x, y: p.y, z: p.z });
        }
      }
    }
    if (clean.length < 2) {
      return clean.map(p => ({ x: p.x, y: p.y, z: p.z, segIndex: 0 }));
    }

    const n = clean.length;
    const pStart = {
      x: 2 * clean[0].x - clean[1].x,
      y: 2 * clean[0].y - clean[1].y,
      z: 2 * clean[0].z - clean[1].z,
    };
    const pEnd = {
      x: 2 * clean[n - 1].x - clean[n - 2].x,
      y: 2 * clean[n - 1].y - clean[n - 2].y,
      z: 2 * clean[n - 1].z - clean[n - 2].z,
    };

    const steps = Math.max(4, Math.round(samplesPerSeg));
    const out = [];

    for (let i = 0; i < n - 1; i++) {
      const P0 = i === 0 ? pStart : clean[i - 1];
      const P1 = clean[i];
      const P2 = clean[i + 1];
      const P3 = i + 2 < n ? clean[i + 2] : pEnd;

      const v0x = (P2.x - P0.x) * tension;
      const v0y = (P2.y - P0.y) * tension;
      const v0z = (P2.z - P0.z) * tension;
      const v1x = (P3.x - P1.x) * tension;
      const v1y = (P3.y - P1.y) * tension;
      const v1z = (P3.z - P1.z) * tension;

      const endJ = i === n - 2 ? steps : steps - 1;
      for (let s = 0; s <= endJ; s++) {
        const u = s / steps;
        const u2 = u * u;
        const u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1;
        const h10 = u3 - 2 * u2 + u;
        const h01 = -2 * u3 + 3 * u2;
        const h11 = u3 - u2;
        out.push({
          x: h00 * P1.x + h10 * v0x + h01 * P2.x + h11 * v1x,
          y: h00 * P1.y + h10 * v0y + h01 * P2.y + h11 * v1y,
          z: h00 * P1.z + h10 * v0z + h01 * P2.z + h11 * v1z,
          segIndex: i,
        });
      }
    }
    return out;
  }

  function _permutations(arr) {
    if (arr.length <= 1) return [arr.slice()];
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const rest = arr.slice(0, i).concat(arr.slice(i + 1));
      const sub = _permutations(rest);
      for (let j = 0; j < sub.length; j++) {
        out.push([arr[i]].concat(sub[j]));
      }
    }
    return out;
  }

  function expandAxialSegment(pA, pB, boxes, hw, hh, marginM, heading) {
    const deltas = {
      x: pB.x - pA.x,
      y: pB.y - pA.y,
      z: pB.z - pA.z,
    };
    const active = ['x', 'y', 'z'].filter(ax => Math.abs(deltas[ax]) >= 0.005);
    if (active.length <= 1) {
      return [{ x: pB.x, y: pB.y, z: pB.z }];
    }

    const fwdAxis = heading === '+X' || heading === '-X' ? 'x' : 'y';
    const latAxis = fwdAxis === 'x' ? 'y' : 'x';
    const prefRank = { [fwdAxis]: 0, [latAxis]: 1, z: 2 };

    const perms = _permutations(active);
    let bestScore = null;
    let bestVertices = null;

    for (let i = 0; i < perms.length; i++) {
      const perm = perms[i];
      const verts = [];
      let cur = { x: pA.x, y: pA.y, z: pA.z };
      let collisions = 0;
      let nears = 0;

      for (let k = 0; k < perm.length; k++) {
        const ax = perm[k];
        const next = { x: cur.x, y: cur.y, z: cur.z };
        next[ax] = pB[ax];
        if (k === perm.length - 1) {
          next.x = pB.x;
          next.y = pB.y;
          next.z = pB.z;
        }
        if (!isSegmentClear(cur, next, boxes, hw, hh, 0)) {
          collisions++;
        } else if (marginM > 0 && !isSegmentClear(cur, next, boxes, hw, hh, marginM)) {
          nears++;
        }
        verts.push(next);
        cur = next;
      }

      const rank = perm.reduce((acc, ax, idx) => acc * 4 + prefRank[ax], 0);
      const score = [collisions, nears, rank];
      if (
        !bestScore ||
        score[0] < bestScore[0] ||
        (score[0] === bestScore[0] && score[1] < bestScore[1]) ||
        (score[0] === bestScore[0] && score[1] === bestScore[1] && score[2] < bestScore[2])
      ) {
        bestScore = score;
        bestVertices = verts;
      }
    }

    return bestVertices || [{ x: pB.x, y: pB.y, z: pB.z }];
  }

  function _simplifyAxialCorners(pts) {
    if (pts.length <= 2) return pts.slice();
    const dedup = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const prev = dedup[dedup.length - 1];
      if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y, pts[i].z - prev.z) >= 1e-4) {
        dedup.push(pts[i]);
      }
    }
    if (dedup.length <= 2) return dedup;

    const out = [dedup[0]];
    for (let i = 1; i < dedup.length - 1; i++) {
      const a = out[out.length - 1];
      const b = dedup[i];
      const c = dedup[i + 1];
      const v1x = b.x - a.x, v1y = b.y - a.y, v1z = b.z - a.z;
      const v2x = c.x - b.x, v2y = c.y - b.y, v2z = c.z - b.z;
      const l1 = Math.hypot(v1x, v1y, v1z);
      const l2 = Math.hypot(v2x, v2y, v2z);
      if (l1 < 1e-5 || l2 < 1e-5) continue;
      const dot = (v1x * v2x + v1y * v2y + v1z * v2z) / (l1 * l2);
      if (dot > 0.999) continue; // współliniowy w tym samym kierunku
      out.push(b);
    }
    out.push(dedup[dedup.length - 1]);
    return out;
  }

  function buildTrajectoryPolyline(pathObj, panelsMap, cfg, opts) {
    const path = normalizePath(pathObj);
    const c = normalizeConfig(cfg);
    const anchors = getOrderedAnchors(path);
    if (anchors.length < 2) {
      return {
        controlPoints: anchors,
        polyline: [],
        sampled: [],
        legs: [],
        lengthM: 0,
        cruiseDurationS: 0,
      };
    }

    const boxes = _panelBoxes(panelsMap, c);
    const hw = (c.droneWcm / 100.0) / 2.0;
    const hh = (c.droneHcm / 100.0) / 2.0;
    const marginM = c.clearanceMarginCm / 100.0;

    let polyline = [];
    let sampled = [];
    const legs = [];

    if (path.mode === 'axial') {
      const rawCorners = [{ x: anchors[0].x, y: anchors[0].y, z: anchors[0].z }];
      for (let i = 0; i < anchors.length - 1; i++) {
        const expanded = expandAxialSegment(
          anchors[i],
          anchors[i + 1],
          boxes,
          hw,
          hh,
          marginM,
          path.heading
        );
        for (let j = 0; j < expanded.length; j++) {
          rawCorners.push(expanded[j]);
        }
      }
      polyline = _simplifyAxialCorners(rawCorners);

      const maxStep = (opts && opts.axialSampleStepM) || 0.05;
      for (let i = 0; i < polyline.length - 1; i++) {
        const a = polyline[i];
        const b = polyline[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dy, dz);
        legs.push({ from: a, to: b, dx, dy, dz, lengthM: dist });

        const steps = Math.max(1, Math.ceil(dist / maxStep));
        const endK = i === polyline.length - 2 ? steps : steps - 1;
        for (let k = 0; k <= endK; k++) {
          const t = k / steps;
          sampled.push({
            x: a.x + dx * t,
            y: a.y + dy * t,
            z: a.z + dz * t,
            segIndex: i,
          });
        }
      }
    } else {
      sampled = sampleCatmullRom(anchors, (opts && opts.samplesPerSeg) || 20, 0.35);
      polyline = sampled;
      for (let i = 0; i < anchors.length - 1; i++) {
        const a = anchors[i];
        const b = anchors[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        legs.push({ from: a, to: b, dx, dy, dz, lengthM: Math.hypot(dx, dy, dz) });
      }
    }

    let cumS = 0;
    if (sampled.length > 0) {
      sampled[0].s = 0;
      for (let i = 1; i < sampled.length; i++) {
        cumS += Math.hypot(
          sampled[i].x - sampled[i - 1].x,
          sampled[i].y - sampled[i - 1].y,
          sampled[i].z - sampled[i - 1].z
        );
        sampled[i].s = cumS;
      }
    }

    return {
      controlPoints: anchors,
      polyline,
      sampled,
      legs,
      lengthM: Number(cumS.toFixed(3)),
      cruiseDurationS: Number((cumS / path.speedMs).toFixed(2)),
    };
  }

  function evaluatePlannedTrajectory(sampledPts, panelsMap, cfg) {
    const c = normalizeConfig(cfg);
    if (!sampledPts || sampledPts.length === 0) {
      return {
        minClearanceCm: null,
        collisionCount: 0,
        nearCount: 0,
        closestPoint: null,
        pointStatuses: [],
        pointClearancesCm: [],
      };
    }

    if (!panelsMap || panelsMap.size === 0) {
      return {
        minClearanceCm: null,
        collisionCount: 0,
        nearCount: 0,
        closestPoint: null,
        pointStatuses: sampledPts.map(() => 'safe'),
        pointClearancesCm: sampledPts.map(() => null),
      };
    }

    const hw = (c.droneWcm / 100.0) / 2.0;
    const hh = (c.droneHcm / 100.0) / 2.0;
    const marginM = c.clearanceMarginCm / 100.0;
    const boxes = _panelBoxes(panelsMap, c);

    let minDistM = Infinity;
    let collisionCount = 0;
    let nearCount = 0;
    let closestPoint = null;
    const pointStatuses = new Array(sampledPts.length);
    const pointClearancesCm = new Array(sampledPts.length);

    for (let i = 0; i < sampledPts.length; i++) {
      const pt = sampledPts[i];
      const d = pointClearanceToBoxes(pt, boxes, hw, hh);
      pointClearancesCm[i] = Number((d * 100.0).toFixed(1));
      if (d === 0) {
        pointStatuses[i] = 'collision';
        collisionCount++;
      } else if (d < marginM) {
        pointStatuses[i] = 'near';
        nearCount++;
      } else {
        pointStatuses[i] = 'safe';
      }
      if (d < minDistM) {
        minDistM = d;
        closestPoint = { x: pt.x, y: pt.y, z: pt.z, index: i, clearanceCm: pointClearancesCm[i] };
      }
    }

    return {
      minClearanceCm: Number((minDistM * 100.0).toFixed(1)),
      collisionCount,
      nearCount,
      closestPoint,
      pointStatuses,
      pointClearancesCm,
    };
  }

  const _CMD_LABELS = {
    takeoff: 'Start',
    forward: 'Przód',
    back: 'Tył',
    left: 'Lewo',
    right: 'Prawo',
    up: 'Góra',
    down: 'Dół',
    land: 'Lądowanie',
    hover: 'Zawis',
  };

  function buildGestureCommandPlan(pathObj, polyResult, cfg) {
    const path = normalizePath(pathObj);
    const anchors = getOrderedAnchors(path);
    const basis = HEADING_BASIS[path.heading] || HEADING_BASIS['+Y'];
    const spd = path.speedMs;

    if (anchors.length < 2) {
      return {
        approximate: path.mode !== 'axial',
        heading: path.heading,
        speedMs: spd,
        steps: [],
        totalDistM: 0,
        cruiseTimeS: 0,
        totalTimeS: 0,
      };
    }

    const poly = polyResult || buildTrajectoryPolyline(path, null, cfg);
    const rawSteps = [];

    const startPt = anchors[0];
    if (startPt.z > 0.05) {
      rawSteps.push({
        cmd: 'takeoff',
        gesture: CMD_TO_GESTURE.takeoff,
        label: _CMD_LABELS.takeoff,
        distM: startPt.z,
        durationS: startPt.z / Math.max(0.15, spd) + 0.8,
        color: CMD_COLORS.takeoff,
      });
    }

    const pushAxisMove = (dx, dy, dz) => {
      const fProj = dx * basis.forward[0] + dy * basis.forward[1];
      const lProj = dx * basis.left[0] + dy * basis.left[1];
      const threshold = path.mode === 'axial' ? 0.005 : 0.03;

      if (Math.abs(fProj) >= threshold) {
        const cmd = fProj > 0 ? 'forward' : 'back';
        const dist = Math.abs(fProj);
        rawSteps.push({
          cmd,
          gesture: CMD_TO_GESTURE[cmd],
          label: _CMD_LABELS[cmd],
          distM: dist,
          durationS: dist / spd,
          color: CMD_COLORS[cmd],
        });
      }
      if (Math.abs(lProj) >= threshold) {
        const cmd = lProj > 0 ? 'left' : 'right';
        const dist = Math.abs(lProj);
        rawSteps.push({
          cmd,
          gesture: CMD_TO_GESTURE[cmd],
          label: _CMD_LABELS[cmd],
          distM: dist,
          durationS: dist / spd,
          color: CMD_COLORS[cmd],
        });
      }
      if (Math.abs(dz) >= threshold) {
        const cmd = dz > 0 ? 'up' : 'down';
        const dist = Math.abs(dz);
        rawSteps.push({
          cmd,
          gesture: CMD_TO_GESTURE[cmd],
          label: _CMD_LABELS[cmd],
          distM: dist,
          durationS: dist / spd,
          color: CMD_COLORS[cmd],
        });
      }
    };

    const legs = poly.legs || [];
    for (let i = 0; i < legs.length; i++) {
      pushAxisMove(legs[i].dx, legs[i].dy, legs[i].dz);
    }

    // Scal kolejne identyczne komendy
    const merged = [];
    for (let i = 0; i < rawSteps.length; i++) {
      const st = rawSteps[i];
      if (merged.length > 0 && merged[merged.length - 1].cmd === st.cmd) {
        merged[merged.length - 1].distM += st.distM;
        merged[merged.length - 1].durationS += st.durationS;
      } else {
        merged.push({ ...st });
      }
    }

    const endPt = anchors[anchors.length - 1];
    if (endPt.z > 0.05) {
      merged.push({
        cmd: 'land',
        gesture: CMD_TO_GESTURE.land,
        label: _CMD_LABELS.land,
        distM: endPt.z,
        durationS: endPt.z / Math.max(0.15, spd),
        color: CMD_COLORS.land,
      });
    }

    let totalDistM = 0;
    let totalTimeS = 0;
    let cruiseTimeS = 0;
    const steps = merged.map(st => {
      const distM = Number(st.distM.toFixed(2));
      const durationS = Number(st.durationS.toFixed(2));
      totalDistM += st.distM;
      totalTimeS += st.durationS;
      if (st.cmd !== 'takeoff' && st.cmd !== 'land') {
        cruiseTimeS += st.durationS;
      }
      return { ...st, distM, durationS };
    });

    return {
      approximate: path.mode !== 'axial',
      heading: path.heading,
      speedMs: spd,
      steps,
      totalDistM: Number(totalDistM.toFixed(2)),
      cruiseTimeS: Number(cruiseTimeS.toFixed(2)),
      totalTimeS: Number(totalTimeS.toFixed(2)),
    };
  }

  class _MinHeap {
    constructor() {
      this.items = [];
    }
    get size() {
      return this.items.length;
    }
    push(node) {
      this.items.push(node);
      let i = this.items.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (this.items[p].f <= this.items[i].f) break;
        const tmp = this.items[p];
        this.items[p] = this.items[i];
        this.items[i] = tmp;
        i = p;
      }
    }
    pop() {
      const top = this.items[0];
      const last = this.items.pop();
      if (this.items.length > 0) {
        this.items[0] = last;
        let i = 0;
        const n = this.items.length;
        while (true) {
          let smallest = i;
          const l = 2 * i + 1;
          const r = 2 * i + 2;
          if (l < n && this.items[l].f < this.items[smallest].f) smallest = l;
          if (r < n && this.items[r].f < this.items[smallest].f) smallest = r;
          if (smallest === i) break;
          const tmp = this.items[i];
          this.items[i] = this.items[smallest];
          this.items[smallest] = tmp;
          i = smallest;
        }
      }
      return top;
    }
  }

  function planPathAStar3D(anchorsInput, panelsMap, cfg, options) {
    const c = normalizeConfig(cfg);
    const opts = options || {};
    const mode = opts.mode === 'axial' ? 'axial' : 'smooth';
    const heading = HEADING_BASIS[opts.heading] ? opts.heading : '+Y';

    const anchors = Array.isArray(anchorsInput)
      ? anchorsInput.map(p => _normPoint(p, false)).filter(Boolean)
      : [];
    if (anchors.length < 2) {
      return { ok: false, reason: 'Ustaw przynajmniej punkt Start i Metę.' };
    }

    const boxes = _panelBoxes(panelsMap, c);
    const hw = (c.droneWcm / 100.0) / 2.0;
    const hh = (c.droneHcm / 100.0) / 2.0;
    const marginM = c.clearanceMarginCm / 100.0;

    for (let i = 0; i < anchors.length; i++) {
      const d = pointClearanceToBoxes(anchors[i], boxes, hw, hh);
      if (d <= 0) {
        const label = i === 0 ? 'Start' : (i === anchors.length - 1 ? 'Meta' : `Punkt #${i}`);
        return {
          ok: false,
          reason: `${label} koliduje z przeszkodą (zmień pozycję lub wysokość Z).`,
        };
      }
    }

    const wb = getWorkBounds(c);
    const cb = getCageBounds(c);
    let xMin = wb.x0, xMax = wb.x1;
    let yMin = wb.y0, yMax = wb.y1;
    let zMin = Math.max(0.15, hh + 0.04);
    let zMax = Math.min(c.cageH - hh - 0.08, wb.z1);
    for (let i = 0; i < anchors.length; i++) {
      if (anchors[i].x < xMin) xMin = anchors[i].x;
      if (anchors[i].x > xMax) xMax = anchors[i].x;
      if (anchors[i].y < yMin) yMin = anchors[i].y;
      if (anchors[i].y > yMax) yMax = anchors[i].y;
      if (anchors[i].z < zMin) zMin = anchors[i].z;
      if (anchors[i].z > zMax) zMax = anchors[i].z;
    }
    xMin = Math.max(cb.x0 + hw + 0.02, xMin);
    xMax = Math.min(cb.x1 - hw - 0.02, xMax);
    yMin = Math.max(cb.y0 + hw + 0.02, yMin);
    yMax = Math.min(cb.y1 - hw - 0.02, yMax);
    zMin = Math.max(hh + 0.02, zMin);
    zMax = Math.min(cb.z1 - hh - 0.02, zMax);

    const stepCandidates = opts.gridStepM ? [opts.gridStepM, 0.10, 0.15, 0.20] : [0.075, 0.10, 0.125, 0.15, 0.20];
    let step = stepCandidates[0];
    let gx0, gy0, gz0, nx, ny, nz;

    for (let sIdx = 0; sIdx < stepCandidates.length; sIdx++) {
      step = stepCandidates[sIdx];
      // Wyrównaj siatkę do wb.x0, wb.y0, 0, aby środki bramek (wielokrotności 0.15 m) były dokładnie w węzłach
      const kx0 = Math.ceil((xMin - wb.x0 - 1e-6) / step);
      const kx1 = Math.floor((xMax - wb.x0 + 1e-6) / step);
      const ky0 = Math.ceil((yMin - wb.y0 - 1e-6) / step);
      const ky1 = Math.floor((yMax - wb.y0 + 1e-6) / step);
      const kz0 = Math.ceil((zMin - 1e-6) / step);
      const kz1 = Math.floor((zMax + 1e-6) / step);

      gx0 = wb.x0 + kx0 * step;
      gy0 = wb.y0 + ky0 * step;
      gz0 = kz0 * step;
      nx = Math.max(2, kx1 - kx0 + 1);
      ny = Math.max(2, ky1 - ky0 + 1);
      nz = Math.max(2, kz1 - kz0 + 1);
      if (nx * ny * nz <= 65000) break;
    }

    const totalNodes = nx * ny * nz;
    const nodeClearance = new Float32Array(totalNodes);
    const nodePos = idx => {
      const ix = idx % nx;
      const rem = (idx - ix) / nx;
      const iy = rem % ny;
      const iz = (rem - iy) / ny;
      return { x: gx0 + ix * step, y: gy0 + iy * step, z: gz0 + iz * step };
    };
    const toIdx = (ix, iy, iz) => ix + nx * (iy + ny * iz);

    if (boxes.length === 0) {
      nodeClearance.fill(999.0);
    } else {
      for (let iz = 0; iz < nz; iz++) {
        const pz = gz0 + iz * step;
        for (let iy = 0; iy < ny; iy++) {
          const py = gy0 + iy * step;
          for (let ix = 0; ix < nx; ix++) {
            const px = gx0 + ix * step;
            nodeClearance[toIdx(ix, iy, iz)] = pointClearanceToBoxes({ x: px, y: py, z: pz }, boxes, hw, hh);
          }
        }
      }
    }

    const dirs = [];
    if (mode === 'axial') {
      dirs.push([1, 0, 0, 1], [-1, 0, 0, 1], [0, 1, 0, 1], [0, -1, 0, 1], [0, 0, 1, 1], [0, 0, -1, 1]);
    } else {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0 && dz === 0) continue;
            dirs.push([dx, dy, dz, Math.hypot(dx, dy, dz)]);
          }
        }
      }
    }

    const findCandidates = (anchor, activePad) => {
      const anchorClr = pointClearanceToBoxes(anchor, boxes, hw, hh);
      const connPad = activePad > 0 ? Math.min(activePad, Math.max(0, anchorClr - 1e-4)) : 0;
      const minClear = activePad > 0 ? Math.max(0, activePad - 1e-6) : 1e-6;
      const cx = Math.max(0, Math.min(nx - 1, Math.round((anchor.x - gx0) / step)));
      const cy = Math.max(0, Math.min(ny - 1, Math.round((anchor.y - gy0) / step)));
      const cz = Math.max(0, Math.min(nz - 1, Math.round((anchor.z - gz0) / step)));
      const cands = [];
      const rad = 3;
      for (let dz = -rad; dz <= rad; dz++) {
        const iz = cz + dz;
        if (iz < 0 || iz >= nz) continue;
        for (let dy = -rad; dy <= rad; dy++) {
          const iy = cy + dy;
          if (iy < 0 || iy >= ny) continue;
          for (let dx = -rad; dx <= rad; dx++) {
            const ix = cx + dx;
            if (ix < 0 || ix >= nx) continue;
            const idx = toIdx(ix, iy, iz);
            if (nodeClearance[idx] < minClear) continue;
            const pt = nodePos(idx);
            let okConn = isSegmentClear(anchor, pt, boxes, hw, hh, connPad);
            if (okConn && mode === 'axial') {
              const ex = expandAxialSegment(anchor, pt, boxes, hw, hh, connPad, heading);
              let prev = anchor;
              for (let k = 0; k < ex.length; k++) {
                if (!isSegmentClear(prev, ex[k], boxes, hw, hh, connPad)) {
                  okConn = false;
                  break;
                }
                prev = ex[k];
              }
            }
            if (!okConn) continue;
            const dist = Math.hypot(pt.x - anchor.x, pt.y - anchor.y, pt.z - anchor.z);
            cands.push({ idx, ix, iy, iz, pt, dist, connPad });
          }
        }
      }
      cands.sort((a, b) => a.dist - b.dist);
      return cands;
    };

    const gScore = new Float64Array(totalNodes);
    const parentIdx = new Int32Array(totalNodes);
    const parentDir = new Int16Array(totalNodes);
    const closed = new Uint8Array(totalNodes);

    const runAStarSegment = (pA, pB, activePad) => {
      const startCands = findCandidates(pA, activePad);
      const goalCands = findCandidates(pB, activePad);
      if (startCands.length === 0 || goalCands.length === 0) return null;

      const startCand = startCands[0];
      const goalCand = goalCands[0];
      const minClear = activePad > 0 ? Math.max(0, activePad - 1e-6) : 1e-6;

      gScore.fill(Infinity);
      parentIdx.fill(-1);
      parentDir.fill(-1);
      closed.fill(0);

      const heuristic = (ix, iy, iz) => {
        const dx = Math.abs(ix - goalCand.ix) * step;
        const dy = Math.abs(iy - goalCand.iy) * step;
        const dz = Math.abs(iz - goalCand.iz) * step;
        return mode === 'axial' ? dx + dy + dz : Math.hypot(dx, dy, dz);
      };

      const heap = new _MinHeap();
      gScore[startCand.idx] = 0;
      heap.push({ idx: startCand.idx, g: 0, f: heuristic(startCand.ix, startCand.iy, startCand.iz) });

      let expanded = 0;
      const maxExpansions = 60000;
      let found = false;

      while (heap.size > 0 && expanded < maxExpansions) {
        const cur = heap.pop();
        const cIdx = cur.idx;
        if (closed[cIdx]) continue;
        if (cur.g > gScore[cIdx] + 1e-7) continue;

        closed[cIdx] = 1;
        expanded++;

        if (cIdx === goalCand.idx) {
          found = true;
          break;
        }

        const ix = cIdx % nx;
        const rem = (cIdx - ix) / nx;
        const iy = rem % ny;
        const iz = (rem - iy) / ny;
        const cPt = { x: gx0 + ix * step, y: gy0 + iy * step, z: gz0 + iz * step };
        const pDir = parentDir[cIdx];

        for (let dIdx = 0; dIdx < dirs.length; dIdx++) {
          const [dx, dy, dz, mult] = dirs[dIdx];
          const nx2 = ix + dx;
          const ny2 = iy + dy;
          const nz2 = iz + dz;
          if (nx2 < 0 || nx2 >= nx || ny2 < 0 || ny2 >= ny || nz2 < 0 || nz2 >= nz) continue;

          const nIdx = toIdx(nx2, ny2, nz2);
          if (closed[nIdx]) continue;

          const clr = nodeClearance[nIdx];
          if (clr < minClear) continue;

          const nPt = { x: gx0 + nx2 * step, y: gy0 + ny2 * step, z: gz0 + nz2 * step };
          if (!isSegmentClear(cPt, nPt, boxes, hw, hh, activePad)) continue;

          const segLen = mult * step;
          let extra = 0;
          if (mode === 'axial' && pDir !== -1 && pDir !== dIdx) {
            extra += 0.06;
          }
          if (dz !== 0) {
            extra += 0.05 * Math.abs(dz) * step;
          }
          if (activePad === 0 && marginM > 0 && clr < marginM) {
            extra += ((marginM - clr) / marginM) * 4.0 * segLen;
          } else if (clr < activePad + 0.18) {
            extra += (activePad + 0.18 - clr) * 0.35 * segLen;
          }

          const tentG = cur.g + segLen + extra;
          if (tentG < gScore[nIdx] - 1e-7) {
            gScore[nIdx] = tentG;
            parentIdx[nIdx] = cIdx;
            parentDir[nIdx] = dIdx;
            closed[nIdx] = 0;
            heap.push({ idx: nIdx, g: tentG, f: tentG + heuristic(nx2, ny2, nz2) });
          }
        }
      }

      if (!found) return null;

      // Odtwórz ścieżkę węzłów
      const rev = [];
      let cur = goalCand.idx;
      while (cur !== -1) {
        rev.push(nodePos(cur));
        cur = parentIdx[cur];
      }
      rev.reverse();

      let full = [];
      if (mode === 'axial') {
        full.push({ x: pA.x, y: pA.y, z: pA.z });
        const startEx = expandAxialSegment(pA, rev[0], boxes, hw, hh, startCand.connPad, heading);
        for (let k = 0; k < startEx.length; k++) full.push(startEx[k]);
        for (let k = 1; k < rev.length; k++) full.push(rev[k]);
        const endEx = expandAxialSegment(rev[rev.length - 1], pB, boxes, hw, hh, goalCand.connPad, heading);
        for (let k = 0; k < endEx.length; k++) full.push(endEx[k]);
        full = _simplifyAxialCorners(full);
      } else {
        // String pulling (line-of-sight) na siatce + weryfikacja overshootu Catmull-Rom
        const rawPts = [{ x: pA.x, y: pA.y, z: pA.z }, ...rev, { x: pB.x, y: pB.y, z: pB.z }];
        const dedup = [rawPts[0]];
        for (let i = 1; i < rawPts.length; i++) {
          const prev = dedup[dedup.length - 1];
          if (Math.hypot(rawPts[i].x - prev.x, rawPts[i].y - prev.y, rawPts[i].z - prev.z) >= 1e-4) {
            dedup.push(rawPts[i]);
          }
        }
        const pulled = [dedup[0]];
        let anchorI = 0;
        while (anchorI < dedup.length - 1) {
          let farthest = anchorI + 1;
          for (let j = dedup.length - 1; j > anchorI + 1; j--) {
            let segPad = activePad;
            if (anchorI === 0) segPad = Math.min(segPad, startCand.connPad);
            if (j === dedup.length - 1) segPad = Math.min(segPad, goalCand.connPad);
            if (isSegmentClear(dedup[anchorI], dedup[j], boxes, hw, hh, segPad)) {
              farthest = j;
              break;
            }
          }
          pulled.push(dedup[farthest]);
          anchorI = farthest;
        }

        // Ochrona przed przestrzeleniem krzywej Catmull-Rom
        full = pulled;
        const reqClear = activePad > 0 ? Math.max(0, activePad - 1e-4) : 1e-4;
        for (let iter = 0; iter < 4; iter++) {
          const samples = sampleCatmullRom(full, 14, 0.35);
          const badSegs = new Set();
          for (let s = 0; s < samples.length; s++) {
            const sp = samples[s];
            const segIdx = sp.segIndex;
            let segPad = activePad;
            if (segIdx === 0) segPad = Math.min(segPad, startCand.connPad);
            if (segIdx === full.length - 2) segPad = Math.min(segPad, goalCand.connPad);
            const segReq = Math.min(
              reqClear,
              pointClearanceToBoxes(full[segIdx], boxes, hw, hh) - 1e-4,
              pointClearanceToBoxes(full[segIdx + 1], boxes, hw, hh) - 1e-4
            );
            const clr = pointClearanceToBoxes(sp, boxes, hw, hh);
            if (clr < Math.max(1e-4, segReq) || (s > 0 && !isSegmentClear(samples[s - 1], sp, boxes, hw, hh, segPad))) {
              badSegs.add(segIdx);
            }
          }
          if (badSegs.size === 0) break;
          const nextCtrl = [full[0]];
          for (let seg = 0; seg < full.length - 1; seg++) {
            if (badSegs.has(seg)) {
              nextCtrl.push({
                x: (full[seg].x + full[seg + 1].x) * 0.5,
                y: (full[seg].y + full[seg + 1].y) * 0.5,
                z: (full[seg].z + full[seg + 1].z) * 0.5,
              });
            }
            nextCtrl.push(full[seg + 1]);
          }
          full = nextCtrl;
        }
      }

      return { pts: full, expanded };
    };

    let relaxedMargin = false;
    let totalExpanded = 0;
    const waypoints = [];

    for (let i = 0; i < anchors.length - 1; i++) {
      const pA = anchors[i];
      const pB = anchors[i + 1];

      let segRes = null;
      if (marginM > 0) {
        segRes = runAStarSegment(pA, pB, marginM);
      }
      if (!segRes) {
        segRes = runAStarSegment(pA, pB, 0);
        if (segRes && marginM > 0) relaxedMargin = true;
      }

      if (!segRes) {
        return {
          ok: false,
          reason: `Nie znaleziono bezkolizyjnej trasy na odcinku ${i + 1}→${i + 2}.`,
        };
      }

      totalExpanded += segRes.expanded;
      // Punkty pośrednie (bez pA i pB)
      for (let k = 1; k < segRes.pts.length - 1; k++) {
        const pt = _normPoint(segRes.pts[k], true);
        pt.auto = true;
        waypoints.push(pt);
      }
      // Zachowaj oryginalny checkpoint użytkownika
      if (i + 1 < anchors.length - 1) {
        const cp = _normPoint(anchors[i + 1], true);
        cp.auto = false;
        waypoints.push(cp);
      }
    }

    const resultPath = normalizePath({
      mode,
      heading,
      start: anchors[0],
      waypoints,
      finish: anchors[anchors.length - 1],
      autoPlanned: true,
    });
    const poly = buildTrajectoryPolyline(resultPath, panelsMap, c);
    const ev = evaluatePlannedTrajectory(poly.sampled, panelsMap, c);

    return {
      ok: true,
      waypoints,
      relaxedMargin,
      minClearanceCm: ev.minClearanceCm,
      collisionCount: ev.collisionCount,
      lengthM: poly.lengthM,
      expandedNodes: totalExpanded,
    };
  }

  // =========================================================================
  // ZAZNACZANIE, PRZESUWANIE I OBRÓT CAŁYCH BRYŁ (FACE-GRID)
  // =========================================================================

  function getConnectedComponentKeys(panelsMap, startKey) {
    const result = new Set();
    if (!panelsMap || !panelsMap.has(startKey)) return result;

    const edgeToKeys = new Map();
    panelsMap.forEach((p, key) => {
      const edges = panelEdges(p);
      for (let i = 0; i < edges.length; i++) {
        const ek = edges[i];
        let arr = edgeToKeys.get(ek);
        if (!arr) {
          arr = [];
          edgeToKeys.set(ek, arr);
        }
        arr.push(key);
      }
    });

    const queue = [startKey];
    result.add(startKey);
    let qIdx = 0;
    while (qIdx < queue.length) {
      const curKey = queue[qIdx++];
      const curPanel = panelsMap.get(curKey);
      const edges = panelEdges(curPanel);
      for (let i = 0; i < edges.length; i++) {
        const neighbors = edgeToKeys.get(edges[i]) || [];
        for (let j = 0; j < neighbors.length; j++) {
          const nk = neighbors[j];
          if (!result.has(nk)) {
            result.add(nk);
            queue.push(nk);
          }
        }
      }
    }
    return result;
  }

  function _normalizeKeySet(selectedKeys) {
    if (selectedKeys instanceof Set) return selectedKeys;
    if (Array.isArray(selectedKeys)) return new Set(selectedKeys);
    return new Set();
  }

  function previewMovePanels(panelsMap, selectedKeys, dx, dy, dz, cfg) {
    const c = normalizeConfig(cfg);
    const sel = _normalizeKeySet(selectedKeys);
    if (!panelsMap || sel.size === 0) {
      return { valid: false, reason: 'Brak zaznaczonych mat.', movedPanels: [] };
    }
    const ixDelta = Math.round(dx || 0);
    const iyDelta = Math.round(dy || 0);
    const izDelta = Math.round(dz || 0);
    const movedPanels = [];
    let valid = true;
    let reason = '';

    sel.forEach(oldKey => {
      const p = panelsMap.get(oldKey);
      if (!p) return;
      const nx = p.ix + ixDelta;
      const ny = p.iy + iyDelta;
      const nz = p.iz + izDelta;
      const newKey = panelKey(p.type, nx, ny, nz);
      movedPanels.push({
        oldKey,
        newKey,
        type: p.type,
        ix: nx,
        iy: ny,
        iz: nz,
        colorId: p.colorId,
      });
      if (!isValidPanel(p.type, nx, ny, nz, c)) {
        valid = false;
        if (!reason) reason = 'Bryła wychodzi poza strefę roboczą.';
      } else if (panelsMap.has(newKey) && !sel.has(newKey)) {
        valid = false;
        if (!reason) reason = 'Kolizja z inną matą na arenie.';
      }
    });

    if (movedPanels.length === 0) {
      return { valid: false, reason: 'Brak poprawnych mat w zaznaczeniu.', movedPanels: [] };
    }
    return { valid, reason, movedPanels };
  }

  function _gridBoundsOfPanels(panelsList) {
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < panelsList.length; i++) {
      const p = panelsList[i];
      const x0 = p.ix;
      const x1 = p.type === 'VX' ? p.ix : p.ix + 1;
      const y0 = p.iy;
      const y1 = p.type === 'VY' ? p.iy : p.iy + 1;
      if (x0 < minX) minX = x0;
      if (x1 > maxX) maxX = x1;
      if (y0 < minY) minY = y0;
      if (y1 > maxY) maxY = y1;
    }
    return { minX, maxX, minY, maxY, w: maxX - minX, h: maxY - minY };
  }

  function previewRotatePanels90(panelsMap, selectedKeys, cfg, dir = 1) {
    const c = normalizeConfig(cfg);
    const sel = _normalizeKeySet(selectedKeys);
    if (!panelsMap || sel.size === 0) {
      return { valid: false, reason: 'Brak zaznaczonych mat.', movedPanels: [] };
    }

    const origPanels = [];
    sel.forEach(oldKey => {
      const p = panelsMap.get(oldKey);
      if (p) origPanels.push({ oldKey, ...p });
    });
    if (origPanels.length === 0) {
      return { valid: false, reason: 'Brak zaznaczonych mat.', movedPanels: [] };
    }

    const oldB = _gridBoundsOfPanels(origPanels);
    const oldCx = (oldB.minX + oldB.maxX) * 0.5;
    const oldCy = (oldB.minY + oldB.maxY) * 0.5;

    const ccw = dir >= 0;
    const rotatedRaw = origPanels.map(p => {
      let type = p.type;
      let ix = p.ix;
      let iy = p.iy;
      if (ccw) {
        if (p.type === 'H') {
          ix = -p.iy - 1;
          iy = p.ix;
        } else if (p.type === 'VX') {
          type = 'VY';
          ix = -p.iy - 1;
          iy = p.ix;
        } else {
          type = 'VX';
          ix = -p.iy;
          iy = p.ix;
        }
      } else {
        if (p.type === 'H') {
          ix = p.iy;
          iy = -p.ix - 1;
        } else if (p.type === 'VX') {
          type = 'VY';
          ix = p.iy;
          iy = -p.ix;
        } else {
          type = 'VX';
          ix = p.iy;
          iy = -p.ix - 1;
        }
      }
      return { oldKey: p.oldKey, type, ix, iy, iz: p.iz, colorId: p.colorId };
    });

    const newB = _gridBoundsOfPanels(rotatedRaw);
    const newCx = (newB.minX + newB.maxX) * 0.5;
    const newCy = (newB.minY + newB.maxY) * 0.5;
    const dxRaw = oldCx - newCx;
    const dyRaw = oldCy - newCy;

    // Symetryczne wyrównanie środka (zapobiega dryfowi przy 4 kolejnych obrotach o 90° dla kształtów o różnej parzystości W/H)
    let shiftX, shiftY;
    if (oldB.w % 2 !== oldB.h % 2) {
      if (oldB.w % 2 === 0) {
        shiftX = Math.floor(dxRaw + 1e-9);
        shiftY = Math.ceil(dyRaw - 1e-9);
      } else {
        shiftX = Math.ceil(dxRaw - 1e-9);
        shiftY = Math.floor(dyRaw + 1e-9);
      }
    } else {
      shiftX = Math.round(dxRaw);
      shiftY = Math.round(dyRaw);
    }

    let valid = true;
    let reason = '';
    const movedPanels = rotatedRaw.map(rp => {
      const ix = rp.ix + shiftX;
      const iy = rp.iy + shiftY;
      const newKey = panelKey(rp.type, ix, iy, rp.iz);
      if (!isValidPanel(rp.type, ix, iy, rp.iz, c)) {
        valid = false;
        if (!reason) reason = 'Obrócona bryła wychodzi poza strefę roboczą.';
      } else if (panelsMap.has(newKey) && !sel.has(newKey)) {
        valid = false;
        if (!reason) reason = 'Obrócona bryła koliduje z inną matą.';
      }
      return {
        oldKey: rp.oldKey,
        newKey,
        type: rp.type,
        ix,
        iy,
        iz: rp.iz,
        colorId: rp.colorId,
      };
    });

    return { valid, reason, movedPanels };
  }

  // =========================================================================
  // SERIALIZACJA PROJEKTU (.JSON) I PRESETY
  // =========================================================================

  function serializeProject(projectName, cfg, panelsMap, pathData, scoringCfg) {
    const c = normalizeConfig(cfg);
    const panels = [];
    panelsMap.forEach(p => {
      panels.push({ type: p.type, ix: p.ix, iy: p.iy, iz: p.iz, colorId: p.colorId });
    });
    return {
      version: 2,
      format: 'dronetrack-puzzle-facegrid',
      name: projectName || 'Tor przeszkód',
      savedAt: new Date().toISOString(),
      config: c,
      panels,
      path: normalizePath(pathData),
      scoring: normalizeScoringConfig(scoringCfg),
    };
  }

  function deserializeProject(obj) {
    if (!obj || typeof obj !== 'object') {
      throw new Error('Nieprawidłowy format projektu JSON.');
    }
    const cfg = normalizeConfig(obj.config);
    const panels = [];
    if (Array.isArray(obj.panels)) {
      for (const p of obj.panels) {
        if (isValidPanel(p.type, p.ix, p.iy, p.iz, cfg)) {
          panels.push({
            type: p.type,
            ix: p.ix,
            iy: p.iy,
            iz: p.iz,
            colorId: p.colorId || 'blue',
          });
        }
      }
    }
    return {
      name: String(obj.name || 'Wczytany tor'),
      config: cfg,
      panels,
      path: normalizePath(obj.path),
      scoring: normalizeScoringConfig(obj.scoring),
    };
  }

  function getPresetPanels(presetId, cfg) {
    const c = normalizeConfig(cfg);
    const wb = getWorkBounds(c);
    const panels = [];
    const seen = new Set();
    const pushItem = (p, colorId) => {
      if (!isValidPanel(p.type, p.ix, p.iy, p.iz, c)) return;
      const k = panelKey(p.type, p.ix, p.iy, p.iz);
      if (seen.has(k)) return;
      seen.add(k);
      panels.push({ type: p.type, ix: p.ix, iy: p.iy, iz: p.iz, colorId });
    };

    if (presetId === 'gate_60') {
      const gate = buildGatePanels(2, 4, 'Y', 2, 2, 1);
      gate.forEach(p => pushItem(p, p.type === 'H' ? 'yellow' : 'blue'));
      return {
        name: 'Bramka startowa 60×60',
        panels,
        path: {
          start: { x: wb.x0 + 4 * UNIT, y: wb.y0 + 1.5 * UNIT, z: 0.50 },
          waypoints: [{ x: wb.x0 + 4 * UNIT, y: wb.y0 + 4.0 * UNIT, z: 0.60 }],
          finish: { x: wb.x0 + 4 * UNIT, y: wb.y0 + 6.5 * UNIT, z: 0.50 },
        },
      };
    }

    if (presetId === 'gate_slalom') {
      // Bramka 60x60 cm na Y=-0.60m + dwa słupki slalomowe
      buildGatePanels(2, 2, 'Y', 2, 2, 1).forEach(p =>
        pushItem(p, p.iz === 3 ? 'yellow' : 'blue')
      );
      buildColumnPanels(2, 5, 0, 4, true).forEach(p => pushItem(p, 'red'));
      buildColumnPanels(5, 6, 0, 4, true).forEach(p => pushItem(p, 'green'));
      return {
        name: 'Bramka + Slalom (2.4m)',
        panels,
        path: {
          start: { x: wb.x0 + 4.0 * UNIT, y: wb.y0 + 0.8 * UNIT, z: 0.55 },
          waypoints: [
            { x: wb.x0 + 4.0 * UNIT, y: wb.y0 + 2.2 * UNIT, z: 0.60 },
            { x: wb.x0 + 4.3 * UNIT, y: wb.y0 + 5.0 * UNIT, z: 0.60 },
            { x: wb.x0 + 3.8 * UNIT, y: wb.y0 + 6.5 * UNIT, z: 0.60 },
          ],
          finish: { x: wb.x0 + 6.5 * UNIT, y: wb.y0 + 7.2 * UNIT, z: 0.55 },
        },
      };
    }

    if (presetId === 'corridor_alt') {
      // Niska przegroda (lot górą) + bramka bez progu (lot dołem)
      buildWallPanels(2, 2, 'X', 4, 1, true, c).forEach(p => pushItem(p, 'orange'));
      buildGatePanels(2, 5, 'Y', 2, 2, 0).forEach(p => pushItem(p, 'blue'));
      return {
        name: 'Tor Góra / Dół',
        panels,
        path: {
          start: { x: wb.x0 + 4.0 * UNIT, y: wb.y0 + 0.8 * UNIT, z: 0.55 },
          waypoints: [
            { x: wb.x0 + 4.0 * UNIT, y: wb.y0 + 2.0 * UNIT, z: 0.68 },
            { x: wb.x0 + 4.0 * UNIT, y: wb.y0 + 4.0 * UNIT, z: 0.42 },
            { x: wb.x0 + 4.0 * UNIT, y: wb.y0 + 5.2 * UNIT, z: 0.36 },
          ],
          finish: { x: wb.x0 + 4.0 * UNIT, y: wb.y0 + 7.0 * UNIT, z: 0.50 },
        },
      };
    }

    return {
      name: 'Pusta arena 2.4×2.4 m',
      panels: [],
      path: { start: null, waypoints: [], finish: null },
    };
  }

  return {
    UNIT,
    DEFAULT_CONFIG,
    FOAM_COLORS,
    CMD_COLORS,
    CMD_TO_GESTURE,
    HEADING_BASIS,
    DEFAULT_PATH,
    DEFAULT_SCORING,
    normalizeConfig,
    normalizePath,
    normalizeScoringConfig,
    getOrderedAnchors,
    otToThree,
    threeToOt,
    getWorkBounds,
    getCageBounds,
    panelKey,
    parsePanelKey,
    isValidPanel,
    panelBoxOt,
    panelEdges,
    analyzeStructure,
    buildColumnPanels,
    buildCornerPanels,
    buildGatePanels,
    buildWallPanels,
    getConnectedComponentKeys,
    previewMovePanels,
    previewRotatePanels90,
    aabbDistance,
    segmentIntersectsAABB,
    isSegmentClear,
    pointClearanceToBoxes,
    sampleCatmullRom,
    expandAxialSegment,
    buildTrajectoryPolyline,
    evaluatePlannedTrajectory,
    buildGestureCommandPlan,
    planPathAStar3D,
    evaluateTrajectoryAgainstPanels,
    compareTrajectoryToPlan,
    extractSimplifiedPlanFromLog,
    getActiveFlightWindow,
    sampleFlightLogAtTime,
    samplePlannedAtDist,
    projectPointOntoPolyline,
    scoreFlightAgainstPlan,
    evaluateLiveFrame,
    buildRecordedFlightLog,
    exportFlightSamplesToCsv,
    parseFlightCsv,
    exportSTEP,
    serializeProject,
    deserializeProject,
    getPresetPanels,
  };
}));
