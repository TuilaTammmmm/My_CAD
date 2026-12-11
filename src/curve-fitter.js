/**
 * Khôi phục thực thể đường tròn (CIRCLE) và cung tròn (ARC) thật
 * từ các chuỗi đoạn thẳng ngắn nối tiếp nhau (khi chiếu từ lưới mesh hoặc B-spline).
 */

export function circleFrom3Points2D(p1, p2, p3) {
  const ax = p1.u, ay = p1.v;
  const bx = p2.u, by = p2.v;
  const cx = p3.u, cy = p3.v;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-8) return null;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
  const uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  if (!Number.isFinite(r) || r < 1e-4) return null;
  return { cx: ux, cy: uy, r };
}

export function extractCirclesAndArcsFromLines(lines) {
  if (!lines || lines.length < 5) {
    return { lines: lines || [], circles: [], arcs: [] };
  }

  const qKey = (p) => `${Math.round(p.u * 50)}_${Math.round(p.v * 50)}`;
  const adj = new Map();
  const segLens = lines.map((s) => Math.hypot(s.p2.u - s.p1.u, s.p2.v - s.p1.v));

  for (let i = 0; i < lines.length; i++) {
    if (segLens[i] > 8.0 || segLens[i] < 0.005) continue;
    const k1 = qKey(lines[i].p1);
    const k2 = qKey(lines[i].p2);
    if (k1 === k2) continue;
    if (!adj.has(k1)) adj.set(k1, []);
    if (!adj.has(k2)) adj.set(k2, []);
    adj.get(k1).push({ idx: i, fromEnd: false });
    adj.get(k2).push({ idx: i, fromEnd: true });
  }

  const used = new Uint8Array(lines.length);
  const circles = [];
  const arcs = [];

  const tryExtend = (pts, segIndices, atEnd) => {
    while (true) {
      const tip = atEnd ? pts[pts.length - 1] : pts[0];
      const prev = atEnd ? pts[pts.length - 2] : pts[1];
      const curDirU = tip.u - prev.u;
      const curDirV = tip.v - prev.v;
      const curLen = Math.hypot(curDirU, curDirV) || 1;
      const cands = adj.get(qKey(tip)) || [];
      let best = null;
      let bestDot = 0.75; // góc rẽ <= ~41 độ

      for (const c of cands) {
        if (used[c.idx] || segIndices.includes(c.idx)) continue;
        const seg = lines[c.idx];
        const nextPt = c.fromEnd ? seg.p1 : seg.p2;
        const nDirU = nextPt.u - tip.u;
        const nDirV = nextPt.v - tip.v;
        const nLen = Math.hypot(nDirU, nDirV) || 1;
        const dot = (curDirU * nDirU + curDirV * nDirV) / (curLen * nLen);
        if (dot > bestDot) {
          bestDot = dot;
          best = { idx: c.idx, nextPt };
        }
      }
      if (!best) break;
      segIndices.push(best.idx);
      if (atEnd) {
        pts.push(best.nextPt);
      } else {
        pts.unshift(best.nextPt);
      }
      if (qKey(pts[0]) === qKey(pts[pts.length - 1]) && segIndices.length >= 5) break;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    if (used[i] || segLens[i] > 8.0 || segLens[i] < 0.005) continue;
    const pts = [lines[i].p1, lines[i].p2];
    const segIndices = [i];
    tryExtend(pts, segIndices, true);
    if (qKey(pts[0]) !== qKey(pts[pts.length - 1])) {
      tryExtend(pts, segIndices, false);
    }

    if (segIndices.length < 5 || pts.length < 6) continue;

    const isClosed = Math.hypot(pts[0].u - pts[pts.length - 1].u, pts[0].v - pts[pts.length - 1].v) < 0.25;
    const pA = pts[0];
    const pB = pts[Math.floor(pts.length / 3)];
    const pC = isClosed ? pts[Math.floor((2 * pts.length) / 3)] : pts[pts.length - 1];
    const fit = circleFrom3Points2D(pA, pB, pC);
    if (!fit || fit.r < 0.5 || fit.r > 500) continue;

    const tol = Math.max(0.18, fit.r * 0.015);
    let allOnCircle = true;
    for (const p of pts) {
      if (Math.abs(Math.hypot(p.u - fit.cx, p.v - fit.cy) - fit.r) > tol) {
        allOnCircle = false;
        break;
      }
    }
    if (!allOnCircle) continue;

    const norm = (a) => {
      const res = a % (Math.PI * 2);
      return res < 0 ? res + Math.PI * 2 : res;
    };

    const cx = Number(fit.cx.toFixed(3));
    const cy = Number(fit.cy.toFixed(3));
    const r = Number(fit.r.toFixed(3));

    if (isClosed) {
      circles.push({ cx, cy, r });
    } else {
      const a0 = norm(Math.atan2(pts[0].v - cy, pts[0].u - cx));
      const aMid = norm(Math.atan2(pts[Math.floor(pts.length / 2)].v - cy, pts[Math.floor(pts.length / 2)].u - cx));
      const aEnd = norm(Math.atan2(pts[pts.length - 1].v - cy, pts[pts.length - 1].u - cx));
      const diffEnd = norm(aEnd - a0);
      const diffMid = norm(aMid - a0);
      const isCCW = diffMid <= diffEnd + 1e-4;
      const sweep = isCCW ? diffEnd : norm(a0 - aEnd);
      if (sweep < 0.43) continue; // < 25 độ: tránh gộp nhầm đoạn gần thẳng
      arcs.push({
        cx,
        cy,
        r,
        startAngle: isCCW ? a0 : aEnd,
        endAngle: isCCW ? aEnd : a0
      });
    }

    for (const idx of segIndices) {
      used[idx] = 1;
    }
  }

  const remainingLines = [];
  for (let i = 0; i < lines.length; i++) {
    if (!used[i]) remainingLines.push(lines[i]);
  }
  return { lines: remainingLines, circles, arcs };
}
