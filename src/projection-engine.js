import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { isOCCTReady, replicad } from './occt-kernel.js';
import { circleFrom3Points2D, extractCirclesAndArcsFromLines } from './curve-fitter.js';

/**
 * ProjectionEngine
 * Trích xuất 3 hình chiếu vuông góc kỹ thuật (Front, Top, Right) từ mô hình 3D
 * - Chỉ trích xuất các Nét Thấy (Visible lines) thực tế trên từng mặt (Back-face culled)
 * - Loại bỏ hoàn toàn nét ẩn/nét khuất không cần thiết theo yêu cầu người dùng
 * - Khắc phục triệt để hiện tượng lẫn lộn nét giữa mặt Đứng (Front) và mặt Bằng (Top)
 * - Gộp các phân đoạn thẳng hàng 1D (Collinear Interval Merging) cho đường nét liền mạch tuyệt đối
 */
export class ProjectionEngine {
  constructor(cadEngine) {
    this.cad = cadEngine;
  }

  /**
   * Tính toán các hình chiếu vuông góc từ mô hình brush 3D
   * @param {THREE.Mesh} brush - Khối 3D hiện tại
   * @param {Object} bounds - Kích thước { w, h, d }
   * @returns {Object} { front, top, side, right, bounds }
   */
  generateProjections(brush, bounds = { w: 6, h: 4, d: 4 }, options = {}) {
    if (!brush || !brush.geometry) {
      return {
        front: { visible: [], hidden: [] },
        top: { visible: [], hidden: [] },
        side: { visible: [], hidden: [] },
        right: { visible: [], hidden: [] },
        iso: { visible: [], hidden: [], bbox: [] },
        bounds
      };
    }

    const includeHidden = Boolean(options.includeHidden);
    const front = this.projectOrthographic(brush, 'front', bounds, includeHidden);
    const top = this.projectOrthographic(brush, 'top', bounds, includeHidden);
    const right = this.projectOrthographic(brush, 'right', bounds, includeHidden);
    const side = right;
    const iso = this.projectOrthographic(brush, 'iso', bounds, includeHidden);

    return { front, top, side, right, iso, bounds };
  }

  /**
   * Chuyển điểm 3D (x, y, z) sang tọa độ 2D của góc nhìn Trục đo (Isometric)
   * Khớp chính xác với setCameraIsometric() nhìn từ hướng (+1, +1, +1) về tâm khối
   */
  mapIso2D(x, y, z, w, d) {
    return {
      u: Number(((x - z + d) / Math.SQRT2).toFixed(3)),
      v: Number(((w + d - x + 2 * y - z) / Math.sqrt(6)).toFixed(3))
    };
  }

  /**
   * Tạo 12 cạnh khung bao chữ nhật 3D (chỉ viền) chiếu sang 2D ở góc nhìn Trục đo
   */
  buildIsoBoundingBoxEdges(w, h, d) {
    const c = (x, y, z) => this.mapIso2D(x, y, z, w, d);
    const p000 = c(0, 0, 0);
    const pW00 = c(w, 0, 0);
    const p0H0 = c(0, h, 0);
    const pWH0 = c(w, h, 0);
    const p00D = c(0, 0, d);
    const pW0D = c(w, 0, d);
    const p0HD = c(0, h, d);
    const pWHD = c(w, h, d);

    return [
      { p1: p000, p2: pW00 },
      { p1: pW00, p2: pW0D },
      { p1: pW0D, p2: p00D },
      { p1: p00D, p2: p000 },
      { p1: p0H0, p2: pWH0 },
      { p1: pWH0, p2: pWHD },
      { p1: pWHD, p2: p0HD },
      { p1: p0HD, p2: p0H0 },
      { p1: p000, p2: p0H0 },
      { p1: pW00, p2: pWH0 },
      { p1: pW0D, p2: pWHD },
      { p1: p00D, p2: p0HD }
    ];
  }

  /**
   * Chiếu trực giao một hướng nhìn cụ thể
   */
  projectOrthographic(brush, viewType, bounds, includeHidden = false) {
    if (isOCCTReady() && brush?._replicadShape) {
      try {
        return this.projectWithOCCT(brush._replicadShape, viewType, bounds, includeHidden);
      } catch (err) {
        console.warn('OCCT HLR projection fallback:', err);
      }
    }

    const { w, h, d } = bounds;
    let viewDir, rayOriginFn, map2DFn;

    if (viewType === 'front') {
      // 1. FRONT VIEW: Camera nhìn theo trục -Z (từ phía trước +Z về Z = 0)
      // 2D: u = X, v = Y (Phạm vi: [0, w] x [0, h])
      viewDir = new THREE.Vector3(0, 0, -1);
      rayOriginFn = (pt) => new THREE.Vector3(pt.x, pt.y, d + 50);
      map2DFn = (pt) => ({ u: Number(pt.x.toFixed(3)), v: Number(pt.y.toFixed(3)) });

    } else if (viewType === 'top') {
      // 2. TOP VIEW: Camera nhìn theo trục -Y (từ trên nóc +Y xuống Y = 0)
      // 2D: u = X, v = d - Z (Mặt trước Z=d ở dưới v=0, mặt sau Z=0 ở trên v=d) (Phạm vi: [0, w] x [0, d])
      viewDir = new THREE.Vector3(0, -1, 0);
      rayOriginFn = (pt) => new THREE.Vector3(pt.x, h + 50, pt.z);
      map2DFn = (pt) => ({ u: Number(pt.x.toFixed(3)), v: Number((d - pt.z).toFixed(3)) });

    } else if (viewType === 'right' || viewType === 'side') {
      // 3. RIGHT VIEW: Camera nhìn từ bên phải theo trục -X (từ +X về X = 0)
      // 2D: u = d - Z (Mặt trước Z=d bên trái người nhìn u=0, mặt sau Z=0 bên phải u=d), v = Y ([0, d] x [0, h])
      viewDir = new THREE.Vector3(-1, 0, 0);
      rayOriginFn = (pt) => new THREE.Vector3(w + 50, pt.y, pt.z);
      map2DFn = (pt) => ({ u: Number((d - pt.z).toFixed(3)), v: Number(pt.y.toFixed(3)) });
    } else if (viewType === 'iso') {
      // 4. ISO VIEW (Trục đo): Camera nhìn từ (+1, +1, +1) về tâm khối
      viewDir = new THREE.Vector3(-1, -1, -1).normalize();
      const isoDist = Math.max(w, h, d) * 3 + 50;
      rayOriginFn = (pt) => pt.clone().addScaledVector(viewDir, -isoDist);
      map2DFn = (pt) => this.mapIso2D(pt.x, pt.y, pt.z, w, d);
    }

    // 1. Lọc cạnh có mặt kề hướng về camera (hoặc lấy tất cả cạnh sạch nếu cần nét khuất)
    const candidateEdges = this.extractCandidateEdges(brush, viewDir, includeHidden);

    brush.updateMatrixWorld();
    const raycaster = new THREE.Raycaster();
    const visibleSegments = [];
    const hiddenSegments = [];
    const maxDim = Math.max(w, h, d, 1);
    const stepSize = Math.max(0.2, Math.min(1.0, maxDim * 0.015));
    const occEps = Math.max(0.04, Math.min(0.15, maxDim * 0.0015));

    const isPointOccluded = (pt3D) => {
      const origin = rayOriginFn(pt3D);
      const distToPt = origin.distanceTo(pt3D);
      raycaster.set(origin, viewDir);
      raycaster.near = 0.1;
      raycaster.far = distToPt + 20;
      const hits = raycaster.intersectObject(brush, false);
      for (const hit of hits) {
        if (hit.distance < distToPt - occEps) {
          return true;
        }
      }
      return false;
    };

    const refineBoundary = (p1, p2, tLow, tHigh, lowVisible) => {
      let a = tLow;
      let b = tHigh;
      const tmp = new THREE.Vector3();
      for (let iter = 0; iter < 7; iter++) {
        const m = 0.5 * (a + b);
        tmp.lerpVectors(p1, p2, m);
        const mVisible = !isPointOccluded(tmp);
        if (mVisible === lowVisible) {
          a = m;
        } else {
          b = m;
        }
      }
      return 0.5 * (a + b);
    };

    for (const edge of candidateEdges) {
      const p1_2d = map2DFn(edge.p1);
      const p2_2d = map2DFn(edge.p2);
      const len2D = Math.hypot(p2_2d.u - p1_2d.u, p2_2d.v - p1_2d.v);
      if (len2D < 0.005) continue; // Cạnh chiếu thành điểm

      const len3D = edge.p1.distanceTo(edge.p2);
      const numSub = Math.max(4, Math.min(80, Math.ceil(len3D / stepSize)));
      const visFlags = new Array(numSub);
      const midPt = new THREE.Vector3();

      for (let s = 0; s < numSub; s++) {
        const tMid = (s + 0.5) / numSub;
        midPt.lerpVectors(edge.p1, edge.p2, tMid);
        visFlags[s] = !isPointOccluded(midPt);
      }

      let curStart = 0;
      let curVisible = visFlags[0];
      const pushInterval = (tA, tB, isVis) => {
        if (tB - tA < 1e-4) return;
        const a3 = new THREE.Vector3().lerpVectors(edge.p1, edge.p2, tA);
        const b3 = new THREE.Vector3().lerpVectors(edge.p1, edge.p2, tB);
        const a2 = map2DFn(a3);
        const b2 = map2DFn(b3);
        if (Math.hypot(b2.u - a2.u, b2.v - a2.v) < 0.005) return;
        if (isVis) {
          visibleSegments.push({ p1: a2, p2: b2 });
        } else if (includeHidden) {
          hiddenSegments.push({ p1: a2, p2: b2 });
        }
      };

      for (let s = 0; s < numSub - 1; s++) {
        if (visFlags[s + 1] !== curVisible) {
          const tSplit = refineBoundary(
            edge.p1,
            edge.p2,
            (s + 0.5) / numSub,
            (s + 1.5) / numSub,
            curVisible
          );
          pushInterval(curStart, tSplit, curVisible);
          curStart = tSplit;
          curVisible = visFlags[s + 1];
        }
      }
      pushInterval(curStart, 1, curVisible);
    }

    // 2. Gộp các đoạn thẳng cùng phương thành các cạnh hoàn chỉnh, rồi nhận diện đường tròn / cung tròn
    // Lưu ý: Ở góc nhìn Trục đo (iso), đường tròn 3D chiếu thành elip nên không ép thành cung tròn
    const mergedVisible = this.mergeCollinear2DLines(visibleSegments);
    const mergedHidden = includeHidden ? this.mergeCollinear2DLines(hiddenSegments) : [];

    const visExtracted = viewType === 'iso'
      ? { lines: mergedVisible, circles: [], arcs: [] }
      : this._extractCirclesAndArcsFromLines(mergedVisible);
    const hidExtracted = includeHidden
      ? (viewType === 'iso'
        ? { lines: mergedHidden, circles: [], arcs: [] }
        : this._extractCirclesAndArcsFromLines(mergedHidden))
      : { lines: [], circles: [], arcs: [] };

    return {
      visible: visExtracted.lines,
      hidden: hidExtracted.lines,
      visibleCircles: visExtracted.circles,
      visibleArcs: visExtracted.arcs,
      hiddenCircles: hidExtracted.circles,
      hiddenArcs: hidExtracted.arcs,
      bbox: viewType === 'iso' ? this.buildIsoBoundingBoxEdges(w, h, d) : undefined
    };
  }

  /**
   * Trích xuất các cạnh ứng viên thực sự nhìn thấy từ hướng chiếu
   * Lấy trực tiếp từ các cạnh kỹ thuật sạch của CadEngine (đã lọc nét rác, góc cắt 25 độ, nối liền)
   * và áp dụng Back-Face Culling để loại bỏ hoàn toàn các cạnh nằm ở mặt sau/đáy.
   */
  extractCandidateEdges(brush, viewDir, includeHidden = false) {
    let ePos = null;
    if (this.cad && this.cad.createEdges) {
      const edgeMesh = this.cad.createEdges(brush);
      if (edgeMesh && edgeMesh.geometry && edgeMesh.geometry.attributes.position) {
        ePos = edgeMesh.geometry.attributes.position;
      }
    }

    if (!ePos || ePos.count === 0) {
      const nonIndexed = brush.geometry.index ? brush.geometry.toNonIndexed() : brush.geometry;
      const cleanGeom = mergeVertices(nonIndexed, 0.001);
      const rawEdges = new THREE.EdgesGeometry(cleanGeom, 25);
      ePos = rawEdges.attributes.position;
    }

    if (!ePos || ePos.count === 0) return [];

    // Lấy danh sách tam giác và pháp tuyến mặt của khối 3D
    const nonIndexed = brush.geometry.index ? brush.geometry.toNonIndexed() : brush.geometry;
    const pos = nonIndexed.attributes.position;
    const triCount = Math.floor(pos.count / 3);
    const triangles = [];
    for (let i = 0; i < triCount; i++) {
      const p0 = new THREE.Vector3(pos.getX(i * 3), pos.getY(i * 3), pos.getZ(i * 3));
      const p1 = new THREE.Vector3(pos.getX(i * 3 + 1), pos.getY(i * 3 + 1), pos.getZ(i * 3 + 1));
      const p2 = new THREE.Vector3(pos.getX(i * 3 + 2), pos.getY(i * 3 + 2), pos.getZ(i * 3 + 2));
      const norm = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0));
      const len = norm.length();
      if (len > 1e-6) {
        triangles.push({ p0, p1, p2, norm: norm.normalize() });
      }
    }

    const candidateEdges = [];

    for (let i = 0; i < ePos.count; i += 2) {
      const p1 = new THREE.Vector3(ePos.getX(i), ePos.getY(i), ePos.getZ(i));
      const p2 = new THREE.Vector3(ePos.getX(i + 1), ePos.getY(i + 1), ePos.getZ(i + 1));
      const len = p1.distanceTo(p2);
      if (len < 0.005) continue;

      // Tìm các mặt kề với đoạn thẳng (p1, p2)
      const adjNormals = [];
      for (const t of triangles) {
        if (Math.abs(t.norm.dot(p1.clone().sub(t.p0))) < 0.015 &&
            Math.abs(t.norm.dot(p2.clone().sub(t.p0))) < 0.015) {
          if (!adjNormals.some(n => n.dot(t.norm) > 0.95)) {
            adjNormals.push(t.norm);
          }
        }
      }

      // BACK-FACE CULLING:
      // Ít nhất 1 mặt kề phải hướng về phía camera (n.dot(viewDir) < -0.01)
      let hasFacingFace = false;
      for (const n of adjNormals) {
        if (n.dot(viewDir) < -0.01) {
          hasFacingFace = true;
          break;
        }
      }

      if (hasFacingFace || includeHidden) {
        candidateEdges.push({ p1, p2 });
      }
    }

    // SILHOUETTE EDGES: Trích xuất đường biên ngoài của mặt trụ tròn / bo góc cong
    const vKey = (v) => `${Math.round(v.x * 1000)}_${Math.round(v.y * 1000)}_${Math.round(v.z * 1000)}`;
    const edgeMap = new Map();
    for (const t of triangles) {
      const verts = [t.p0, t.p1, t.p2];
      for (let e = 0; e < 3; e++) {
        const a = verts[e];
        const b = verts[(e + 1) % 3];
        const ka = vKey(a);
        const kb = vKey(b);
        if (ka === kb) continue;
        const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        let entry = edgeMap.get(key);
        if (!entry) {
          entry = { p1: a, p2: b, normals: [] };
          edgeMap.set(key, entry);
        }
        entry.normals.push(t.norm);
      }
    }

    for (const entry of edgeMap.values()) {
      if (entry.normals.length < 2) continue;
      const n0 = entry.normals[0];
      const n1 = entry.normals[1];
      const dotAdj = n0.dot(n1);
      // Chỉ xét cạnh trơn trên mặt cong (góc gập < 25 độ, không đồng phẳng hoàn toàn)
      if (dotAdj > 0.906 && dotAdj < 0.9999) {
        const d0 = n0.dot(viewDir);
        const d1 = n1.dot(viewDir);
        if ((d0 < -0.005 && d1 >= -0.005) || (d1 < -0.005 && d0 >= -0.005)) {
          candidateEdges.push({ p1: entry.p1, p2: entry.p2 });
        }
      }
    }

    return candidateEdges;
  }

  /**
   * Gộp các đoạn thẳng cùng phương và liên tục thành 1 đoạn dài duy nhất (1D Interval Merging)
   */
  mergeCollinear2DLines(lines, EPS_DIST = 0.02, EPS_GAP = 0.05) {
    if (lines.length <= 1) return lines;

    const lineGroups = [];

    for (const seg of lines) {
      const du = seg.p2.u - seg.p1.u;
      const dv = seg.p2.v - seg.p1.v;
      const len = Math.hypot(du, dv);
      if (len < 0.005) continue;

      const dir = { u: du / len, v: dv / len };
      let n = { u: -dir.v, v: dir.u };
      let c = -(n.u * seg.p1.u + n.v * seg.p1.v);

      if (n.u < -1e-6 || (Math.abs(n.u) <= 1e-6 && n.v < 0)) {
        n.u = -n.u;
        n.v = -n.v;
        c = -c;
      }

      let matchedGroup = null;
      for (const g of lineGroups) {
        const dotN = n.u * g.n.u + n.v * g.n.v;
        if (dotN > 0.999 && Math.abs(c - g.c) < EPS_DIST) {
          matchedGroup = g;
          break;
        }
      }

      if (!matchedGroup) {
        matchedGroup = { n, c, dir, intervals: [] };
        lineGroups.push(matchedGroup);
      }

      const t1 = seg.p1.u * matchedGroup.dir.u + seg.p1.v * matchedGroup.dir.v;
      const t2 = seg.p2.u * matchedGroup.dir.u + seg.p2.v * matchedGroup.dir.v;
      matchedGroup.intervals.push({
        min: Math.min(t1, t2),
        max: Math.max(t1, t2)
      });
    }

    const result = [];

    for (const g of lineGroups) {
      if (g.intervals.length === 0) continue;
      g.intervals.sort((a, b) => a.min - b.min);

      const mergedIntervals = [];
      let cur = { min: g.intervals[0].min, max: g.intervals[0].max };

      for (let i = 1; i < g.intervals.length; i++) {
        const next = g.intervals[i];
        if (next.min <= cur.max + EPS_GAP) {
          cur.max = Math.max(cur.max, next.max);
        } else {
          mergedIntervals.push(cur);
          cur = { min: next.min, max: next.max };
        }
      }
      mergedIntervals.push(cur);

      const p0 = { u: -g.c * g.n.u, v: -g.c * g.n.v };
      const t0 = p0.u * g.dir.u + p0.v * g.dir.v;

      for (const inv of mergedIntervals) {
        if (inv.max - inv.min < 0.005) continue;
        const p1 = {
          u: Number((p0.u + (inv.min - t0) * g.dir.u).toFixed(2)),
          v: Number((p0.v + (inv.min - t0) * g.dir.v).toFixed(2))
        };
        const p2 = {
          u: Number((p0.u + (inv.max - t0) * g.dir.u).toFixed(2)),
          v: Number((p0.v + (inv.max - t0) * g.dir.v).toFixed(2))
        };
        result.push({ p1, p2 });
      }
    }

    return result;
  }

  _extractCirclesAndArcsFromLines(lines) {
    return extractCirclesAndArcsFromLines(lines);
  }

  _circleFrom3Points2D(p1, p2, p3) {
    return circleFrom3Points2D(p1, p2, p3);
  }

  _extractProjectedEntities(edges, offsetU, offsetV, options = {}) {
    if (!edges || edges.length === 0) return { lines: [], circles: [], arcs: [] };
    const skipArcFit = Boolean(options.skipArcFit);
    const lines = [];
    const circles = [];
    const arcs = [];
    const fallbackEdges = [];

    const to2D = (pt) => ({
      u: Number((pt[0] + offsetU).toFixed(3)),
      v: Number((pt[1] + offsetV).toFixed(3))
    });

    for (const edge of edges) {
      if (!edge) continue;
      const gType = edge.geomType;
      if (gType === 'LINE') {
        const p1 = to2D(edge.startPoint);
        const p2 = to2D(edge.endPoint);
        if (Math.hypot(p2.u - p1.u, p2.v - p1.v) > 0.005) {
          lines.push({ p1, p2 });
        }
        continue;
      }

      if (gType === 'CIRCLE') {
        try {
          const p0 = to2D(edge.pointAt(0));
          const p1 = to2D(edge.pointAt(1 / 3));
          const p2 = to2D(edge.pointAt(2 / 3));
          const pMid = to2D(edge.pointAt(0.5));
          const pEnd = to2D(edge.pointAt(1));
          const isFull = edge.isClosed || (Math.hypot(pEnd.u - p0.u, pEnd.v - p0.v) < 0.01 && edge.length > 0.05 && Math.hypot(pMid.u - p0.u, pMid.v - p0.v) > 0.01);
          const fit = isFull
            ? this._circleFrom3Points2D(p0, p1, p2)
            : this._circleFrom3Points2D(p0, pMid, pEnd);
          if (fit) {
            const cx = Number(fit.cx.toFixed(3));
            const cy = Number(fit.cy.toFixed(3));
            const r = Number(fit.r.toFixed(3));
            if (isFull) {
              circles.push({ cx, cy, r });
            } else {
              const norm = (a) => {
                let res = a % (Math.PI * 2);
                return res < 0 ? res + Math.PI * 2 : res;
              };
              const a0 = norm(Math.atan2(p0.v - cy, p0.u - cx));
              const aMid = norm(Math.atan2(pMid.v - cy, pMid.u - cx));
              const aEnd = norm(Math.atan2(pEnd.v - cy, pEnd.u - cx));
              // Kiểm tra xem pMid có nằm trên cung CCW từ a0 -> aEnd không
              const diffEnd = norm(aEnd - a0);
              const diffMid = norm(aMid - a0);
              const isCCW = diffMid <= diffEnd + 1e-4;
              arcs.push({
                cx,
                cy,
                r,
                startAngle: isCCW ? a0 : aEnd,
                endAngle: isCCW ? aEnd : a0
              });
            }
            continue;
          }
        } catch (e) {
          // Fallback sang meshEdges nếu curve không chuẩn
        }
      }

      fallbackEdges.push(edge);
    }

    if (fallbackEdges.length > 0) {
      const compound = replicad.compoundShapes(fallbackEdges);
      const edgeMesh = compound.meshEdges({
        tolerance: 0.05,
        angularTolerance: skipArcFit ? 0.03 : 0.06
      });
      const linesArr = edgeMesh.lines;
      for (let i = 0; i < linesArr.length; i += 6) {
        const u1 = Number((linesArr[i] + offsetU).toFixed(3));
        const v1 = Number((linesArr[i + 1] + offsetV).toFixed(3));
        const u2 = Number((linesArr[i + 3] + offsetU).toFixed(3));
        const v2 = Number((linesArr[i + 4] + offsetV).toFixed(3));
        if (Math.hypot(u2 - u1, v2 - v1) > 0.005) {
          lines.push({ p1: { u: u1, v: v1 }, p2: { u: u2, v: v2 } });
        }
      }
    }

    const merged = this.mergeCollinear2DLines(lines);
    if (fallbackEdges.length > 0 && !skipArcFit) {
      const fitted = this._extractCirclesAndArcsFromLines(merged);
      return {
        lines: fitted.lines,
        circles: [...circles, ...fitted.circles],
        arcs: [...arcs, ...fitted.arcs]
      };
    }

    return {
      lines: merged,
      circles,
      arcs
    };
  }

  /**
   * True B-Rep Hidden Line Removal (HLR) via OpenCascade / replicad
   */
  projectWithOCCT(shape, viewType, bounds, includeHidden = false) {
    const { w, h, d } = bounds;
    let camera;
    let offsetU = 0;
    let offsetV = 0;

    if (viewType === 'front') {
      camera = new replicad.ProjectionCamera([0, 0, d + 50], [0, 0, 1], [1, 0, 0]);
    } else if (viewType === 'top') {
      camera = new replicad.ProjectionCamera([0, h + 50, 0], [0, 1, 0], [1, 0, 0]);
      offsetV = d;
    } else if (viewType === 'iso') {
      const isoDist = Math.max(w, h, d) * 3 + 50;
      camera = new replicad.ProjectionCamera(
        [w / 2 + isoDist, h / 2 + isoDist, d / 2 + isoDist],
        [1, 1, 1],
        [1, 0, -1]
      );
      offsetU = (w + d) / (2 * Math.SQRT2);
      offsetV = (w + 2 * h + d) / (2 * Math.sqrt(6));
    } else {
      camera = new replicad.ProjectionCamera([w + 50, 0, 0], [1, 0, 0], [0, 0, -1]);
      offsetU = d;
    }

    const { visible, hidden } = replicad.makeProjectedEdges(shape, camera, includeHidden);
    const extractOpts = { skipArcFit: viewType === 'iso' };
    const vis = this._extractProjectedEntities(visible, offsetU, offsetV, extractOpts);
    const hid = includeHidden
      ? this._extractProjectedEntities(hidden, offsetU, offsetV, extractOpts)
      : { lines: [], circles: [], arcs: [] };

    return {
      visible: vis.lines,
      hidden: hid.lines,
      visibleCircles: vis.circles,
      visibleArcs: vis.arcs,
      hiddenCircles: hid.circles,
      hiddenArcs: hid.arcs,
      bbox: viewType === 'iso' ? this.buildIsoBoundingBoxEdges(w, h, d) : undefined
    };
  }
}
