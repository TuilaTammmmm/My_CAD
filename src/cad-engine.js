import * as THREE from 'three';
import { Brush, Evaluator, SUBTRACTION, ADDITION, INTERSECTION } from 'three-bvh-csg';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { isOCCTReady, replicad, replicadToBrush } from './occt-kernel.js';

export class CadEngine {
  constructor() {
    this.evaluator = new Evaluator();
    this.evaluator.useGroups = false;
    this.evaluator.attributes = ['position', 'normal'];

    this.material = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1
    });
    this.edgeMaterial = new THREE.LineBasicMaterial({
      color: 0x0f172a,
      linewidth: 2
    });
  }

  _attachOpMeta(brush, meta) {
    if (brush && meta) {
      brush._cadOpMeta = meta;
    }
    return brush;
  }

  createBaseBlock(w, h, d) {
    if (isOCCTReady()) {
      try {
        const shape = replicad.makeBox([0, 0, 0], [w, h, d]);
        return this._attachOpMeta(replicadToBrush(shape, this.material), { type: 'baseBox', w, h, d });
      } catch (err) {
        console.warn('OCCT createBaseBlock fallback:', err);
      }
    }
    const geom = new THREE.BoxGeometry(w, h, d);
    geom.translate(w / 2, h / 2, d / 2);
    const brush = new Brush(geom, this.material);
    brush.updateMatrixWorld();
    return this._attachOpMeta(brush, { type: 'baseBox', w, h, d });
  }

  // Cắt hình hộp nhiều ô: X from x1..x2, Y from y1..y2, Z from z1..z2
  cutBox(targetBrush, x1, x2, y1, y2, z1, z2, op = 'cut') {
    let minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
    let minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
    let minZ = Math.min(z1, z2), maxZ = Math.max(z1, z2);

    if (op === 'cut') {
      const EPS = 0.2;
      // Mở rộng nhẹ dao cắt ra ngoài biên hở nếu chạm mép ngoài
      if (minX <= 0) minX -= EPS;
      if (minY <= 0) minY -= EPS;
      if (minZ <= 0) minZ -= EPS;
    }

    const w = maxX - minX;
    const h = maxY - minY;
    const d = maxZ - minZ;
    if (w <= 0.0001 || h <= 0.0001 || d <= 0.0001) return targetBrush;

    if (isOCCTReady() && targetBrush?._replicadShape) {
      try {
        const boxShape = replicad.makeBox([minX, minY, minZ], [maxX, maxY, maxZ]);
        const targetShape = targetBrush._replicadShape || targetBrush.userData.replicadShape;
        const nextShape = (op === 'add') ? targetShape.fuse(boxShape) : targetShape.cut(boxShape);
        return this._attachOpMeta(replicadToBrush(nextShape, this.material), {
          type: 'boxOp', op, minX, maxX, minY, maxY, minZ, maxZ
        });
      } catch (err) {
        console.warn('OCCT cutBox fallback:', err);
      }
    }

    const geom = new THREE.BoxGeometry(w, h, d);
    geom.translate(minX + w / 2, minY + h / 2, minZ + d / 2);

    const uvCount = geom.attributes.position.count * 2;
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(uvCount), 2));

    const toolBrush = new Brush(geom);
    toolBrush.updateMatrixWorld();
    targetBrush.updateMatrixWorld();

    const result = this.evaluator.evaluate(targetBrush, toolBrush, (op === 'add') ? ADDITION : SUBTRACTION);
    toolBrush.geometry.dispose();
    result.material = this.material;
    result.geometry.computeVertexNormals();
    result.geometry.computeBoundingBox();
    return this._attachOpMeta(result, {
      type: 'boxOp', op, minX, maxX, minY, maxY, minZ, maxZ
    });
  }

  // Tạo khối dao cắt vát nghiêng nửa không gian (Half-Space Slanted Cutter)
  createSlantCutterGeometry(planeType, p1_2d, p2_2d, depthMin, depthMax, cutAbove, targetBrush = null, isFullDepth = false) {
    const u1 = p1_2d.u, v1 = p1_2d.v;
    const u2 = p2_2d.u, v2 = p2_2d.v;

    const du = u2 - u1, dv = v2 - v1;
    const len = Math.hypot(du, dv);
    if (len < 0.0001) return null;

    const midU = (u1 + u2) / 2;
    const midV = (v1 + v2) / 2;

    const tU = du / len, tV = dv / len;
    let nU = -tV, nV = tU;

    const isUp = (nV > 0.0001) || (Math.abs(nV) <= 0.0001 && nU > 0);
    if (cutAbove !== isUp) {
      nU = -nU;
      nV = -nV;
    }

    if (targetBrush?.geometry && !targetBrush.geometry.boundingBox) {
      targetBrush.geometry.computeBoundingBox();
    }
    const bounds = targetBrush?.geometry?.boundingBox || {
      min: new THREE.Vector3(0, 0, 0),
      max: new THREE.Vector3(60, 60, 60)
    };
    const maxDim = Math.max(
      Math.abs(bounds.max.x - bounds.min.x),
      Math.abs(bounds.max.y - bounds.min.y),
      Math.abs(bounds.max.z - bounds.min.z),
      60
    );
    const BOX_SPAN = Math.max(maxDim * 4, 1000);
    let depthSpan = Math.abs(depthMax - depthMin) + 0.4;
    let midDepth = (depthMin + depthMax) / 2;

    if (isFullDepth) {
      depthSpan = Math.max(maxDim * 4, 1000);
      const bMin = (planeType === 'XY') ? bounds.min.z : (planeType === 'ZY') ? bounds.min.x : bounds.min.y;
      const bMax = (planeType === 'XY') ? bounds.max.z : (planeType === 'ZY') ? bounds.max.x : bounds.max.y;
      midDepth = (bMin + bMax) / 2;
    }

    const geom = new THREE.BoxGeometry(BOX_SPAN, BOX_SPAN, depthSpan);
    geom.translate(0, BOX_SPAN / 2, 0);

    const angle = Math.atan2(nV, nU) - Math.PI / 2;

    if (planeType === 'XY') {
      geom.rotateZ(angle);
      geom.translate(midU, midV, midDepth);
    } else if (planeType === 'ZY') {
      geom.rotateZ(angle);
      geom.rotateY(-Math.PI / 2);
      geom.translate(midDepth, midV, midU);
    } else if (planeType === 'XZ') {
      geom.rotateZ(angle);
      geom.rotateX(Math.PI / 2);
      geom.translate(midU, midDepth, midV);
    }

    geom.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geom.attributes.position.count * 2), 2));
    geom.computeVertexNormals();
    return geom;
  }

  // Cắt vát chéo nghiêng
  cutSlant(targetBrush, planeType, p1, p2, depthMin, depthMax, cutAbove = true, op = 'cut', isFullDepth = false) {
    if (isOCCTReady() && targetBrush?._replicadShape) {
      try {
        const du = p2.u - p1.u, dv = p2.v - p1.v;
        const len = Math.hypot(du, dv);
        if (len >= 0.0001) {
          const midU = (p1.u + p2.u) / 2;
          const midV = (p1.v + p2.v) / 2;
          const tU = du / len, tV = dv / len;
          let nU = -tV, nV = tU;
          const isUp = (nV > 0.0001) || (Math.abs(nV) <= 0.0001 && nU > 0);
          if (cutAbove !== isUp) {
            nU = -nU;
            nV = -nV;
          }
          if (targetBrush?.geometry && !targetBrush.geometry.boundingBox) {
            targetBrush.geometry.computeBoundingBox();
          }
          const bounds = targetBrush?.geometry?.boundingBox || {
            min: new THREE.Vector3(0, 0, 0),
            max: new THREE.Vector3(60, 60, 60)
          };
          const maxDim = Math.max(
            Math.abs(bounds.max.x - bounds.min.x),
            Math.abs(bounds.max.y - bounds.min.y),
            Math.abs(bounds.max.z - bounds.min.z),
            60
          );
          const BOX_SPAN = Math.max(maxDim * 4, 1000);
          let depthSpan = Math.abs(depthMax - depthMin) + 0.4;
          let midDepth = (depthMin + depthMax) / 2;
          if (isFullDepth) {
            depthSpan = Math.max(maxDim * 4, 1000);
            const bMin = (planeType === 'XY') ? bounds.min.z : (planeType === 'ZY') ? bounds.min.x : bounds.min.y;
            const bMax = (planeType === 'XY') ? bounds.max.z : (planeType === 'ZY') ? bounds.max.x : bounds.max.y;
            midDepth = (bMin + bMax) / 2;
          }
          let cutter = replicad.makeBox([-BOX_SPAN / 2, 0, -depthSpan / 2], [BOX_SPAN / 2, BOX_SPAN, depthSpan / 2]);
          const angleDeg = ((Math.atan2(nV, nU) - Math.PI / 2) * 180) / Math.PI;
          if (planeType === 'XY') {
            cutter = cutter.rotate(angleDeg, [0, 0, 0], [0, 0, 1]).translate([midU, midV, midDepth]);
          } else if (planeType === 'ZY') {
            cutter = cutter.rotate(angleDeg, [0, 0, 0], [0, 0, 1]).rotate(-90, [0, 0, 0], [0, 1, 0]).translate([midDepth, midV, midU]);
          } else if (planeType === 'XZ') {
            cutter = cutter.rotate(angleDeg, [0, 0, 0], [0, 0, 1]).rotate(90, [0, 0, 0], [1, 0, 0]).translate([midU, midDepth, midV]);
          }
          const targetShape = targetBrush._replicadShape || targetBrush.userData?.replicadShape;
          const nextShape = (op === 'add') ? targetShape.fuse(cutter) : targetShape.cut(cutter);
          return replicadToBrush(nextShape, this.material);
        }
      } catch (err) {
        console.warn('OCCT cutSlant fallback:', err);
      }
    }

    const geom = this.createSlantCutterGeometry(planeType, p1, p2, depthMin, depthMax, cutAbove, targetBrush, isFullDepth);
    if (!geom) return targetBrush;

    const toolBrush = new Brush(geom);
    toolBrush.updateMatrixWorld();
    targetBrush.updateMatrixWorld();

    const result = this.evaluator.evaluate(targetBrush, toolBrush, (op === 'add') ? ADDITION : SUBTRACTION);
    toolBrush.geometry.dispose();
    result.material = this.material;
    result.geometry.computeVertexNormals();
    result.geometry.computeBoundingBox();
    return result;
  }

  // Kiểm tra 3 điểm có cùng nằm trên 1 mặt phẳng chính (XY, ZY hoặc XZ) không
  isCoplanarOnFace(p1, p2, p3) {
    if (Math.abs(p1.z - p2.z) < 0.01 && Math.abs(p1.z - p3.z) < 0.01) return 'XY';
    if (Math.abs(p1.x - p2.x) < 0.01 && Math.abs(p1.x - p3.x) < 0.01) return 'ZY';
    if (Math.abs(p1.y - p2.y) < 0.01 && Math.abs(p1.y - p3.y) < 0.01) return 'XZ';
    return null;
  }

  // Tạo khối dao cắt mặt phẳng 3D qua 3 điểm (chuẩn nửa không gian, giới hạn chính xác tuyệt đối)
  createPlaneCutterGeometry(p1, p2, p3, cutPositive = true, isFullDepth = false) {
    const P1 = new THREE.Vector3(p1.x, p1.y, p1.z);
    const P2 = new THREE.Vector3(p2.x, p2.y, p2.z);
    const P3 = new THREE.Vector3(p3.x, p3.y, p3.z);

    const v1 = new THREE.Vector3().subVectors(P2, P1);
    const v2 = new THREE.Vector3().subVectors(P3, P1);
    const normal = new THREE.Vector3().crossVectors(v1, v2);
    if (normal.lengthSq() < 1e-8) return null;
    normal.normalize();

    if (!cutPositive) {
      normal.negate();
    }

    const mid = new THREE.Vector3().add(P1).add(P2).add(P3).multiplyScalar(1 / 3);

    // Khối hộp đồng nhất lớn (Half-space box) bao phủ toàn bộ khối vật thể
    const SPAN = 500;
    const geom = new THREE.BoxGeometry(SPAN, SPAN, SPAN);
    // Dời tâm để mặt phẳng cắt đi đúng qua z=0
    geom.translate(0, 0, SPAN / 2);

    const defaultDir = new THREE.Vector3(0, 0, 1);
    const quat = new THREE.Quaternion().setFromUnitVectors(defaultDir, normal);
    geom.applyQuaternion(quat);
    geom.translate(mid.x, mid.y, mid.z);

    const uvCount = geom.attributes.position.count * 2;
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(uvCount), 2));
    geom.computeVertexNormals();

    // Giới hạn theo phạm vi điểm dọc trục bất biến (nếu không chọn cắt xuyên suốt)
    if (!isFullDepth) {
      let boundBox = null;
      if (Math.abs(normal.x) < 0.02) {
        const minX = Math.min(P1.x, P2.x, P3.x) - 0.05;
        const maxX = Math.max(P1.x, P2.x, P3.x) + 0.05;
        boundBox = new THREE.BoxGeometry(Math.max(0.1, maxX - minX), SPAN, SPAN);
        boundBox.translate((minX + maxX) / 2, mid.y, mid.z);
      } else if (Math.abs(normal.y) < 0.02) {
        const minY = Math.min(P1.y, P2.y, P3.y) - 0.05;
        const maxY = Math.max(P1.y, P2.y, P3.y) + 0.05;
        boundBox = new THREE.BoxGeometry(SPAN, Math.max(0.1, maxY - minY), SPAN);
        boundBox.translate(mid.x, (minY + maxY) / 2, mid.z);
      } else if (Math.abs(normal.z) < 0.02) {
        const minZ = Math.min(P1.z, P2.z, P3.z) - 0.05;
        const maxZ = Math.max(P1.z, P2.z, P3.z) + 0.05;
        boundBox = new THREE.BoxGeometry(SPAN, SPAN, Math.max(0.1, maxZ - minZ));
        boundBox.translate(mid.x, mid.y, (minZ + maxZ) / 2);
      }

      if (boundBox) {
        boundBox.computeVertexNormals();
        const bUv = boundBox.attributes.position.count * 2;
        boundBox.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(bUv), 2));
        const b1 = new Brush(geom);
        const b2 = new Brush(boundBox);
        b1.updateMatrixWorld();
        b2.updateMatrixWorld();
        try {
          const boundedBrush = this.evaluator.evaluate(b1, b2, INTERSECTION);
          if (boundedBrush && boundedBrush.geometry && boundedBrush.geometry.attributes.position.count > 0) {
            return boundedBrush.geometry;
          }
        } catch (e) {}
      }
    }

    return geom;
  }

  // Helper xoay khối replicad theo THREE.Quaternion
  _rotateReplicadByQuaternion(shape, quat) {
    const w = Math.max(-1, Math.min(1, quat.w));
    const angleRad = 2 * Math.acos(w);
    if (angleRad < 1e-6) return shape;
    const s = Math.sqrt(1 - w * w);
    const axis = s < 1e-6 ? [0, 0, 1] : [quat.x / s, quat.y / s, quat.z / s];
    return shape.rotate((angleRad * 180) / Math.PI, [0, 0, 0], axis);
  }

  _makeReplicadHalfSpace(origin, normal, span = 500) {
    const n = normal.clone().normalize();
    let cutter = replicad.makeBox([-span / 2, -span / 2, 0], [span / 2, span / 2, span]);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    cutter = this._rotateReplicadByQuaternion(cutter, quat);
    return cutter.translate([origin.x, origin.y, origin.z]);
  }

  // Cắt vát qua 3 điểm: Tự động phân loại rãnh tam giác trên mặt hoặc mặt phẳng 3D
  cutPlane3Points(targetBrush, p1, p2, p3, cutPositive = true, isFullDepth = false, customDepth = 0, op = 'cut') {
    if (this.isCoplanarOnFace(p1, p2, p3)) {
      return this.cutMultiPointVolume(targetBrush, [p1, p2, p3], customDepth, isFullDepth, op);
    }

    if (isOCCTReady() && targetBrush?._replicadShape) {
      try {
        const P1 = new THREE.Vector3(p1.x, p1.y, p1.z);
        const P2 = new THREE.Vector3(p2.x, p2.y, p2.z);
        const P3 = new THREE.Vector3(p3.x, p3.y, p3.z);
        const v1 = new THREE.Vector3().subVectors(P2, P1);
        const v2 = new THREE.Vector3().subVectors(P3, P1);
        const normal = new THREE.Vector3().crossVectors(v1, v2);
        if (normal.lengthSq() >= 1e-8) {
          normal.normalize();
          if (!cutPositive) normal.negate();
          const mid = new THREE.Vector3().add(P1).add(P2).add(P3).multiplyScalar(1 / 3);
          const SPAN = 500;
          let cutter = this._makeReplicadHalfSpace(mid, normal, SPAN);
          if (!isFullDepth) {
            let boundBox = null;
            if (Math.abs(normal.x) < 0.02) {
              const minX = Math.min(P1.x, P2.x, P3.x) - 0.05;
              const maxX = Math.max(P1.x, P2.x, P3.x) + 0.05;
              boundBox = replicad.makeBox([minX, mid.y - SPAN / 2, mid.z - SPAN / 2], [maxX, mid.y + SPAN / 2, mid.z + SPAN / 2]);
            } else if (Math.abs(normal.y) < 0.02) {
              const minY = Math.min(P1.y, P2.y, P3.y) - 0.05;
              const maxY = Math.max(P1.y, P2.y, P3.y) + 0.05;
              boundBox = replicad.makeBox([mid.x - SPAN / 2, minY, mid.z - SPAN / 2], [mid.x + SPAN / 2, maxY, mid.z + SPAN / 2]);
            } else if (Math.abs(normal.z) < 0.02) {
              const minZ = Math.min(P1.z, P2.z, P3.z) - 0.05;
              const maxZ = Math.max(P1.z, P2.z, P3.z) + 0.05;
              boundBox = replicad.makeBox([mid.x - SPAN / 2, mid.y - SPAN / 2, minZ], [mid.x + SPAN / 2, mid.y + SPAN / 2, maxZ]);
            }
            if (boundBox) cutter = cutter.intersect(boundBox);
          }
          const targetShape = targetBrush._replicadShape || targetBrush.userData?.replicadShape;
          const nextShape = (op === 'add') ? targetShape.fuse(cutter) : targetShape.cut(cutter);
          return replicadToBrush(nextShape, this.material);
        }
      } catch (err) {
        console.warn('OCCT cutPlane3Points fallback:', err);
      }
    }

    const geom = this.createPlaneCutterGeometry(p1, p2, p3, cutPositive, isFullDepth);
    if (!geom) return targetBrush;

    const toolBrush = new Brush(geom);
    toolBrush.updateMatrixWorld();
    targetBrush.updateMatrixWorld();

    const result = this.evaluator.evaluate(targetBrush, toolBrush, (op === 'add') ? ADDITION : SUBTRACTION);
    toolBrush.geometry.dispose();
    result.material = this.material;
    result.geometry.computeVertexNormals();
    result.geometry.computeBoundingBox();
    return result;
  }

  // CẮT ĐA GIÁC / KHỐI ĐA DIỆN TỰ DO QUA NHIỀU ĐIỂM (MULTI-POINT POLYGON & POLYHEDRON CUT)
  cutMultiPointVolume(targetBrush, points3D, customDepth = 0, isFullDepth = true, op = 'cut') {
    if (!points3D || points3D.length < 3) return targetBrush;

    const pts = points3D.map(p => new THREE.Vector3(p.x, p.y, p.z));

    // 1. Kiểm tra nếu các điểm là khối 3D không đồng phẳng (Non-coplanar 3D Hull)
    let isPlanar = true;
    if (pts.length >= 4) {
      const v1 = new THREE.Vector3().subVectors(pts[1], pts[0]);
      const v2 = new THREE.Vector3().subVectors(pts[2], pts[0]);
      const normal = new THREE.Vector3().crossVectors(v1, v2).normalize();
      for (let i = 3; i < pts.length; i++) {
        const vi = new THREE.Vector3().subVectors(pts[i], pts[0]);
        if (Math.abs(normal.dot(vi)) > 0.05) {
          isPlanar = false;
          break;
        }
      }
    }

    if (!isPlanar && pts.length >= 4) {
      try {
        const geom = new ConvexGeometry(pts);
        geom.computeVertexNormals();
        const uvCount = geom.attributes.position.count * 2;
        geom.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(uvCount), 2));

        const cutter = new Brush(geom);
        cutter.updateMatrixWorld();
        targetBrush.updateMatrixWorld();

        const result = this.evaluator.evaluate(targetBrush, cutter, (op === 'add') ? ADDITION : SUBTRACTION);
        cutter.geometry.dispose();
        result.material = this.material;
        result.geometry.computeVertexNormals();
        return result;
      } catch (err) {
        console.error('Lỗi khi tạo ConvexGeometry:', err);
      }
    }

    // 2. Nếu các điểm cùng nằm trên 1 mặt chiếu (XY, ZY hoặc XZ): Cắt đùn đa giác (Extruded Polygon Cut)
    const xs = pts.map(p => p.x);
    const ys = pts.map(p => p.y);
    const zs = pts.map(p => p.z);

    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const minZ = Math.min(...zs), maxZ = Math.max(...zs);

    if (targetBrush?.geometry && !targetBrush.geometry.boundingBox) {
      targetBrush.geometry.computeBoundingBox();
    }
    const bounds = targetBrush?.geometry?.boundingBox || {
      min: new THREE.Vector3(0, 0, 0),
      max: new THREE.Vector3(60, 60, 60)
    };
    const maxDimension = Math.max(
      Math.abs(bounds.max.x - bounds.min.x),
      Math.abs(bounds.max.y - bounds.min.y),
      Math.abs(bounds.max.z - bounds.min.z),
      60
    );

    let planeType = 'XY';
    let pts2d = [];
    let depthSpan = isFullDepth ? Math.max(maxDimension * 4, 1000) : (customDepth || 4);
    let faceCoord = 0;

    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const spanZ = maxZ - minZ;

    if (spanZ <= spanX && spanZ <= spanY) {
      planeType = 'XY';
      pts2d = pts.map(p => new THREE.Vector2(p.x, p.y));
      faceCoord = minZ;
    } else if (spanX <= spanZ && spanX <= spanY) {
      planeType = 'ZY';
      pts2d = pts.map(p => new THREE.Vector2(p.z, p.y));
      faceCoord = minX;
    } else {
      planeType = 'XZ';
      pts2d = pts.map(p => new THREE.Vector2(p.x, p.z));
      faceCoord = minY;
    }

    const shape = new THREE.Shape(pts2d);
    shape.closePath();
    const extrudeSettings = { steps: 1, depth: depthSpan + 0.1, bevelEnabled: false };
    const geom = new THREE.ExtrudeGeometry(shape, extrudeSettings);

    if (planeType === 'XY') {
      if (op === 'add') {
        geom.translate(0, 0, (faceCoord > 0.05) ? faceCoord : (faceCoord - depthSpan));
      } else {
        if (isFullDepth) {
          geom.translate(0, 0, bounds.min.z - 50);
        } else if (faceCoord > 0.05) {
          geom.translate(0, 0, faceCoord - depthSpan);
        } else {
          geom.translate(0, 0, -0.05);
        }
      }
    } else if (planeType === 'ZY') {
      geom.rotateY(-Math.PI / 2);
      if (op === 'add') {
        geom.translate((faceCoord > 0.05) ? (faceCoord + depthSpan) : faceCoord, 0, 0);
      } else {
        if (isFullDepth) {
          geom.translate(bounds.max.x + 50, 0, 0);
        } else if (faceCoord > 0.05) {
          geom.translate(faceCoord, 0, 0);
        } else {
          geom.translate(faceCoord + depthSpan + 0.05, 0, 0);
        }
      }
    } else if (planeType === 'XZ') {
      geom.rotateX(Math.PI / 2);
      if (op === 'add') {
        geom.translate(0, (faceCoord > 0.05) ? (faceCoord + depthSpan) : faceCoord, 0);
      } else {
        if (isFullDepth) {
          geom.translate(0, bounds.max.y + 50, 0);
        } else if (faceCoord > 0.05) {
          geom.translate(0, faceCoord, 0);
        } else {
          geom.translate(0, faceCoord + depthSpan + 0.05, 0);
        }
      }
    }

    geom.computeVertexNormals();
    const uvCount = geom.attributes.position.count * 2;
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(uvCount), 2));

    const cutter = new Brush(geom);
    cutter.updateMatrixWorld();
    targetBrush.updateMatrixWorld();

    const result = this.evaluator.evaluate(targetBrush, cutter, (op === 'add') ? ADDITION : SUBTRACTION);
    cutter.geometry.dispose();
    result.material = this.material;
    result.geometry.computeVertexNormals();
    result.geometry.computeBoundingBox();
    return result;
  }

  // Cắt rãnh chữ V (V-Groove):
  // Apex giữ nguyên chuẩn tọa độ grid, chỉ mở nhẹ 2 chân base ra ngoài để đục thủng
  cutVGroove(targetBrush, planeType, apex, base1, base2, depthMin, depthMax, op = 'cut') {
    const depth = Math.abs(depthMax - depthMin);
    if (depth <= 0.0001) return targetBrush;

    const d1 = { u: base1.u - apex.u, v: base1.v - apex.v };
    const len1 = Math.hypot(d1.u, d1.v) || 1;
    const extBase1 = { u: base1.u + (d1.u / len1) * 0.4, v: base1.v + (d1.v / len1) * 0.4 };

    const d2 = { u: base2.u - apex.u, v: base2.v - apex.v };
    const len2 = Math.hypot(d2.u, d2.v) || 1;
    const extBase2 = { u: base2.u + (d2.u / len2) * 0.4, v: base2.v + (d2.v / len2) * 0.4 };

    if (isOCCTReady() && targetBrush?._replicadShape) {
      try {
        const dMin = Math.min(depthMin, depthMax) - 0.15;
        const dMax = Math.max(depthMin, depthMax) + 0.15;
        const extLen = dMax - dMin;
        let cutter;
        if (planeType === 'XY') {
          cutter = replicad.draw([apex.u, apex.v])
            .lineTo([extBase1.u, extBase1.v])
            .lineTo([extBase2.u, extBase2.v])
            .close()
            .sketchOnPlane('XY', dMin)
            .extrude(extLen);
        } else if (planeType === 'ZY') {
          cutter = replicad.draw([-apex.u, apex.v])
            .lineTo([-extBase1.u, extBase1.v])
            .lineTo([-extBase2.u, extBase2.v])
            .close()
            .sketchOnPlane('XY', dMin)
            .extrude(extLen)
            .rotate(90, [0, 0, 0], [0, 1, 0]);
        } else {
          cutter = replicad.draw([apex.u, -apex.v])
            .lineTo([extBase1.u, -extBase1.v])
            .lineTo([extBase2.u, -extBase2.v])
            .close()
            .sketchOnPlane('XY', dMin)
            .extrude(extLen)
            .rotate(-90, [0, 0, 0], [1, 0, 0]);
        }
        const targetShape = targetBrush._replicadShape || targetBrush.userData?.replicadShape;
        const nextShape = (op === 'add') ? targetShape.fuse(cutter) : targetShape.cut(cutter);
        return replicadToBrush(nextShape, this.material);
      } catch (err) {
        console.warn('OCCT cutVGroove fallback:', err);
      }
    }

    const geom = this.createPrismGeometry(apex, extBase1, extBase2, planeType, depthMin, depthMax);

    const cutter = new Brush(geom);
    cutter.updateMatrixWorld();
    targetBrush.updateMatrixWorld();

    const result = this.evaluator.evaluate(targetBrush, cutter, (op === 'add') ? ADDITION : SUBTRACTION);
    cutter.geometry.dispose();
    result.material = this.material;
    result.geometry.computeVertexNormals();
    return result;
  }

  // Helper tạo hình lăng trụ tam giác 3D cho rãnh V với chuẩn pháp tuyến hướng ra ngoài
  createPrismGeometry(pA, pB, pC, planeType, depthMin, depthMax) {
    let dMin = Math.min(depthMin, depthMax) - 0.15;
    let dMax = Math.max(depthMin, depthMax) + 0.15;

    const to3D = (u, v, depth) => {
      if (planeType === 'XY') return new THREE.Vector3(u, v, depth);
      if (planeType === 'ZY') return new THREE.Vector3(depth, v, u);
      return new THREE.Vector3(u, depth, v); // 'XZ'
    };

    const A0 = to3D(pA.u, pA.v, dMin), B0 = to3D(pB.u, pB.v, dMin), C0 = to3D(pC.u, pC.v, dMin);
    const A1 = to3D(pA.u, pA.v, dMax), B1 = to3D(pB.u, pB.v, dMax), C1 = to3D(pC.u, pC.v, dMax);

    // Trọng tâm của hình lăng trụ
    const centroid = new THREE.Vector3()
      .add(A0).add(B0).add(C0).add(A1).add(B1).add(C1)
      .multiplyScalar(1 / 6);

    let rawTriangles = [
      // 2 mặt đáy
      [A0, B0, C0],
      [A1, C1, B1],
      // 3 mặt bên
      [A0, A1, B1],
      [A0, B1, B0],
      [B0, B1, C1],
      [B0, C1, C0],
      [C0, C1, A1],
      [C0, A1, A0]
    ];

    // Chuẩn hóa winding order: mọi tam giác đều phải có pháp tuyến hướng RA NGOÀI lăng trụ
    const positions = [];
    for (let tri of rawTriangles) {
      let p0 = tri[0], p1 = tri[1], p2 = tri[2];
      const norm = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0));
      const mid = new THREE.Vector3().add(p0).add(p1).add(p2).multiplyScalar(1 / 3);
      const toMid = new THREE.Vector3().subVectors(mid, centroid);

      // Nếu pháp tuyến chĩa vào trong tâm, đổi thứ tự đỉnh để quay ra ngoài
      if (norm.dot(toMid) < 0) {
        const tmp = p1; p1 = p2; p2 = tmp;
      }
      positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
    geom.computeVertexNormals();
    return geom;
  }

  // Tìm danh sách đỉnh góc hộp phù hợp cho 3 điểm vát P1, P2, P3
  findCandidateCornersFor3Points(p1, p2, p3) {
    const xs = [p1.x, p2.x, p3.x];
    const ys = [p1.y, p2.y, p3.y];
    const zs = [p1.z, p2.z, p3.z];

    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const minZ = Math.min(...zs), maxZ = Math.max(...zs);

    const candidates = [
      new THREE.Vector3(minX, minY, minZ),
      new THREE.Vector3(minX, minY, maxZ),
      new THREE.Vector3(minX, maxY, minZ),
      new THREE.Vector3(minX, maxY, maxZ),
      new THREE.Vector3(maxX, minY, minZ),
      new THREE.Vector3(maxX, minY, maxZ),
      new THREE.Vector3(maxX, maxY, minZ),
      new THREE.Vector3(maxX, maxY, maxZ),
    ];

    const scored = [];
    for (const c of candidates) {
      let score = 0;
      if (p1.x === c.x) score++;
      if (p1.y === c.y) score++;
      if (p1.z === c.z) score++;

      if (p2.x === c.x) score++;
      if (p2.y === c.y) score++;
      if (p2.z === c.z) score++;

      if (p3.x === c.x) score++;
      if (p3.y === c.y) score++;
      if (p3.z === c.z) score++;

      const v1 = new THREE.Vector3().subVectors(p1, c);
      const v2 = new THREE.Vector3().subVectors(p2, c);
      const v3 = new THREE.Vector3().subVectors(p3, c);
      const vol = Math.abs(v1.dot(v2.clone().cross(v3)));

      if (vol > 0.0001) {
        scored.push({ corner: c, score, vol });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.vol - b.vol);
    return scored.map(s => s.corner);
  }

  // Cắt vát góc 3D xác định trực tiếp bởi 3 điểm lưới trên hình
  cutCorner3Points(targetBrush, p1, p2, p3, customCorner = null, op = 'cut') {
    let o = customCorner;
    if (!o) {
      const candidates = this.findCandidateCornersFor3Points(p1, p2, p3);
      if (candidates.length === 0) return targetBrush;
      o = candidates[0];
    }

    const P1 = new THREE.Vector3(p1.x, p1.y, p1.z);
    const P2 = new THREE.Vector3(p2.x, p2.y, p2.z);
    const P3 = new THREE.Vector3(p3.x, p3.y, p3.z);
    const O = new THREE.Vector3(o.x, o.y, o.z);

    if (isOCCTReady() && targetBrush?._replicadShape) {
      try {
        const v1 = new THREE.Vector3().subVectors(P2, P1);
        const v2 = new THREE.Vector3().subVectors(P3, P1);
        const normal = new THREE.Vector3().crossVectors(v1, v2);
        if (normal.lengthSq() >= 1e-8) {
          normal.normalize();
          if (normal.dot(new THREE.Vector3().subVectors(O, P1)) < 0) normal.negate();
          const pad = 0.25;
          const minPt = [
            Math.min(P1.x, P2.x, P3.x, O.x) - pad,
            Math.min(P1.y, P2.y, P3.y, O.y) - pad,
            Math.min(P1.z, P2.z, P3.z, O.z) - pad
          ];
          const maxPt = [
            Math.max(P1.x, P2.x, P3.x, O.x) + pad,
            Math.max(P1.y, P2.y, P3.y, O.y) + pad,
            Math.max(P1.z, P2.z, P3.z, O.z) + pad
          ];
          const cutter = this._makeReplicadHalfSpace(P1, normal, 500).intersect(replicad.makeBox(minPt, maxPt));
          const targetShape = targetBrush._replicadShape || targetBrush.userData?.replicadShape;
          const nextShape = (op === 'add') ? targetShape.fuse(cutter) : targetShape.cut(cutter);
          return replicadToBrush(nextShape, this.material);
        }
      } catch (err) {
        console.warn('OCCT cutCorner3Points fallback:', err);
      }
    }

    // Mở rộng đỉnh O nhẹ ra ngoài để đảm bảo dao cắt đục thủng hoàn toàn vỏ ngoài của góc
    const triCenter = new THREE.Vector3().add(P1).add(P2).add(P3).multiplyScalar(1 / 3);
    const outDir = new THREE.Vector3().subVectors(O, triCenter).normalize();
    const oExt = O.clone().addScaledVector(outDir, 0.25);

    // Tứ diện dao cắt gồm đỉnh mở rộng oExt và 3 điểm vát chuẩn xác P1, P2, P3
    const centroid = new THREE.Vector3().add(oExt).add(P1).add(P2).add(P3).multiplyScalar(0.25);

    let rawTris = [
      [oExt, P1, P2],
      [oExt, P2, P3],
      [oExt, P3, P1],
      [P1, P3, P2]
    ];

    const positions = [];
    for (let tri of rawTris) {
      let v0 = tri[0], v1 = tri[1], v2 = tri[2];
      const norm = new THREE.Vector3().subVectors(v1, v0).cross(new THREE.Vector3().subVectors(v2, v0));
      const mid = new THREE.Vector3().add(v0).add(v1).add(v2).multiplyScalar(1 / 3);
      if (norm.dot(mid.clone().sub(centroid)) < 0) {
        const tmp = v1; v1 = v2; v2 = tmp;
      }
      positions.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
    geom.computeVertexNormals();

    const cutter = new Brush(geom);
    cutter.updateMatrixWorld();
    targetBrush.updateMatrixWorld();

    const result = this.evaluator.evaluate(targetBrush, cutter, (op === 'add') ? ADDITION : SUBTRACTION);
    cutter.geometry.dispose();
    result.material = this.material;
    result.geometry.computeVertexNormals();
    return result;
  }

  // Cắt vát góc tam giác 3D (Corner Chamfer):
  cutCorner3D(targetBrush, ox, oy, oz, dx, dy, dz, op = 'cut') {
    if (Math.abs(dx) <= 0.0001 || Math.abs(dy) <= 0.0001 || Math.abs(dz) <= 0.0001) return targetBrush;

    const EPS = 0.15;
    const pox = ox + (dx > 0 ? -EPS : EPS);
    const poy = oy + (dy > 0 ? -EPS : EPS);
    const poz = oz + (dz > 0 ? -EPS : EPS);

    const p0 = new THREE.Vector3(pox, poy, poz);
    const p1 = new THREE.Vector3(ox + dx, poy, poz);
    const p2 = new THREE.Vector3(pox, oy + dy, poz);
    const p3 = new THREE.Vector3(pox, poy, oz + dz);

    if (isOCCTReady() && targetBrush?._replicadShape) {
      try {
        const v1 = new THREE.Vector3().subVectors(p2, p1);
        const v2 = new THREE.Vector3().subVectors(p3, p1);
        const normal = new THREE.Vector3().crossVectors(v1, v2);
        if (normal.lengthSq() >= 1e-8) {
          normal.normalize();
          if (normal.dot(new THREE.Vector3().subVectors(p0, p1)) < 0) normal.negate();
          const minPt = [Math.min(p0.x, p1.x, p2.x, p3.x) - 0.1, Math.min(p0.y, p1.y, p2.y, p3.y) - 0.1, Math.min(p0.z, p1.z, p2.z, p3.z) - 0.1];
          const maxPt = [Math.max(p0.x, p1.x, p2.x, p3.x) + 0.1, Math.max(p0.y, p1.y, p2.y, p3.y) + 0.1, Math.max(p0.z, p1.z, p2.z, p3.z) + 0.1];
          const cutter = this._makeReplicadHalfSpace(p1, normal, 500).intersect(replicad.makeBox(minPt, maxPt));
          const targetShape = targetBrush._replicadShape || targetBrush.userData?.replicadShape;
          const nextShape = (op === 'add') ? targetShape.fuse(cutter) : targetShape.cut(cutter);
          return replicadToBrush(nextShape, this.material);
        }
      } catch (err) {
        console.warn('OCCT cutCorner3D fallback:', err);
      }
    }

    const centroid = new THREE.Vector3().add(p0).add(p1).add(p2).add(p3).multiplyScalar(0.25);

    let rawTris = [
      [p0, p1, p2],
      [p0, p2, p3],
      [p0, p3, p1],
      [p1, p3, p2]
    ];

    const positions = [];
    for (let tri of rawTris) {
      let v0 = tri[0], v1 = tri[1], v2 = tri[2];
      const norm = new THREE.Vector3().subVectors(v1, v0).cross(new THREE.Vector3().subVectors(v2, v0));
      const mid = new THREE.Vector3().add(v0).add(v1).add(v2).multiplyScalar(1 / 3);
      if (norm.dot(mid.clone().sub(centroid)) < 0) {
        const tmp = v1; v1 = v2; v2 = tmp;
      }
      positions.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
    geom.computeVertexNormals();

    const cutter = new Brush(geom);
    cutter.updateMatrixWorld();
    targetBrush.updateMatrixWorld();

    const result = this.evaluator.evaluate(targetBrush, cutter, (op === 'add') ? ADDITION : SUBTRACTION);
    cutter.geometry.dispose();
    result.material = this.material;
    result.geometry.computeVertexNormals();
    return result;
  }

  // Tạo khối dao cắt hình trụ để khoan lỗ tròn (Hole / Cylinder Cut) - Tối ưu lưới 28 phân đoạn nhẹ nhàng
  createHoleCutterGeometry(hitPoint, hitNormal, radius, depth = 0, isThrough = true, maxSpan = 100) {
    const span = Math.min(220, Math.max(25, maxSpan * 1.5));
    const len = isThrough ? (span * 2 + 10) : (depth + 0.08);
    const geom = new THREE.CylinderGeometry(radius, radius, len, 64);
    const n = hitNormal.clone().normalize();
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    geom.applyQuaternion(quat);

    const center = hitPoint.clone();
    if (isThrough) {
      center.addScaledVector(n, -span * 0.5);
    } else {
      center.addScaledVector(n, -(depth * 0.5 - 0.04));
    }
    geom.translate(center.x, center.y, center.z);
    return geom;
  }

  cutHole(targetBrush, hitPoint, hitNormal, radius, depth = 0, isThrough = true, maxSpan = 100, op = 'cut') {
    if (isOCCTReady() && targetBrush?._replicadShape) {
      try {
        const n = hitNormal.clone().normalize();
        const targetShape = targetBrush._replicadShape || targetBrush.userData.replicadShape;
        if (op === 'add') {
          const bossLen = depth > 0.01 ? depth : 10;
          const boss = replicad.makeCylinder(
            radius,
            bossLen,
            [hitPoint.x, hitPoint.y, hitPoint.z],
            [n.x, n.y, n.z]
          );
          const nextShape = targetShape.fuse(boss);
          return this._attachOpMeta(replicadToBrush(nextShape, this.material), {
            type: 'holeOp', op,
            center: { x: hitPoint.x, y: hitPoint.y, z: hitPoint.z },
            normal: { x: n.x, y: n.y, z: n.z },
            radius, depth: bossLen, isThrough: false
          });
        } else {
          const span = Math.min(220, Math.max(25, maxSpan * 1.5));
          const len = isThrough ? (span * 2) : (depth + 0.08);
          const startOffset = isThrough ? span : 0.04;
          const start = hitPoint.clone().addScaledVector(n, startOffset);
          const cutter = replicad.makeCylinder(
            radius,
            len,
            [start.x, start.y, start.z],
            [-n.x, -n.y, -n.z]
          );
          const nextShape = targetShape.cut(cutter);
          return this._attachOpMeta(replicadToBrush(nextShape, this.material), {
            type: 'holeOp', op,
            center: { x: hitPoint.x, y: hitPoint.y, z: hitPoint.z },
            normal: { x: n.x, y: n.y, z: n.z },
            radius, depth, isThrough
          });
        }
      } catch (err) {
        console.warn('OCCT cutHole fallback:', err);
      }
    }

    let geom;
    if (op === 'add') {
      const bossLen = depth > 0.01 ? depth : 10;
      geom = new THREE.CylinderGeometry(radius, radius, bossLen, 64);
      geom.translate(0, bossLen / 2, 0);
      const defaultDir = new THREE.Vector3(0, 1, 0);
      const quat = new THREE.Quaternion().setFromUnitVectors(defaultDir, hitNormal.clone().normalize());
      geom.applyQuaternion(quat);
      geom.translate(hitPoint.x, hitPoint.y, hitPoint.z);
    } else {
      geom = this.createHoleCutterGeometry(hitPoint, hitNormal, radius, depth, isThrough, maxSpan);
    }
    const toolBrush = new Brush(geom);
    toolBrush.updateMatrixWorld();

    const result = this.evaluator.evaluate(targetBrush, toolBrush, (op === 'add') ? ADDITION : SUBTRACTION);
    toolBrush.geometry.dispose();
    result.material = this.material;
    result.geometry.computeVertexNormals();
    result.geometry.computeBoundingBox();
    return this._attachOpMeta(result, {
      type: 'holeOp', op,
      center: { x: hitPoint.x, y: hitPoint.y, z: hitPoint.z },
      normal: { x: hitNormal.x, y: hitNormal.y, z: hitNormal.z },
      radius, depth, isThrough
    });
  }

  // Tạo khối dao cắt bo tròn cạnh 3D (Fillet Edge) cho góc bất kỳ
  createFilletCutterGeometry(edgeStart, edgeEnd, n1, n2, radius, segments = 48) {
    const dir = new THREE.Vector3().subVectors(edgeEnd, edgeStart);
    const len = dir.length();
    if (len < 1e-4 || radius <= 1e-4) return null;
    const eDir = dir.clone().divideScalar(len);

    const n1p = n1.clone().addScaledVector(eDir, -n1.dot(eDir));
    const n2p = n2.clone().addScaledVector(eDir, -n2.dot(eDir));
    if (n1p.lengthSq() < 1e-6 || n2p.lengthSq() < 1e-6) return null;
    n1p.normalize();
    n2p.normalize();

    const outBisector = new THREE.Vector3().addVectors(n1p, n2p);
    if (outBisector.lengthSq() < 1e-6) return null;
    outBisector.normalize();
    const inBisector = outBisector.clone().negate();

    const cosPhi = Math.max(-0.999, Math.min(0.999, n1p.dot(n2p)));
    const halfAlpha = (Math.PI - Math.acos(cosPhi)) * 0.5;
    if (halfAlpha <= 0.05 || halfAlpha >= Math.PI * 0.49) return null;

    const distCenter = radius / Math.sin(halfAlpha);
    const tDist = radius / Math.tan(halfAlpha);

    const t1 = new THREE.Vector3().crossVectors(eDir, n1p).normalize();
    if (t1.dot(inBisector) < 0) t1.negate();

    const t2 = new THREE.Vector3().crossVectors(eDir, n2p).normalize();
    if (t2.dot(inBisector) < 0) t2.negate();

    // Hệ trục phải (uAxis, vAxis, eDir)
    const uAxis = t1.clone();
    const vAxis = new THREE.Vector3().crossVectors(eDir, uAxis).normalize();
    const to2D = (v) => ({ x: v.dot(uAxis), y: v.dot(vAxis) });

    const eps = 0.025;
    const pCorner = to2D(outBisector.clone().multiplyScalar(eps));
    let pA = to2D(t1.clone().multiplyScalar(tDist).addScaledVector(n1p, eps));
    let tA = to2D(t1.clone().multiplyScalar(tDist));
    let pB = to2D(t2.clone().multiplyScalar(tDist).addScaledVector(n2p, eps));
    let tB = to2D(t2.clone().multiplyScalar(tDist));
    const c2d = to2D(inBisector.clone().multiplyScalar(distCenter));

    // Đảm bảo thứ tự đỉnh đi ngược chiều kim đồng hồ (CCW) trong mặt phẳng 2D
    const area2 = (tA.x - pCorner.x) * (tB.y - pCorner.y) - (tA.y - pCorner.y) * (tB.x - pCorner.x);
    if (area2 < 0) {
      [pA, pB] = [pB, pA];
      [tA, tB] = [tB, tA];
    }

    const aStart = Math.atan2(tA.y - c2d.y, tA.x - c2d.x);
    const aEnd = Math.atan2(tB.y - c2d.y, tB.x - c2d.x);
    // Cung tròn phải đi cùng chiều kim đồng hồ (lõm về phía tâm c2d, ngược với pCorner)
    let diffCCW = aEnd - aStart;
    while (diffCCW < 0) diffCCW += Math.PI * 2;
    const isClockwise = diffCCW > Math.PI;

    const shape = new THREE.Shape();
    shape.moveTo(pCorner.x, pCorner.y);
    shape.lineTo(pA.x, pA.y);
    shape.lineTo(tA.x, tA.y);
    shape.absarc(c2d.x, c2d.y, radius, aStart, aEnd, isClockwise);
    shape.lineTo(pB.x, pB.y);
    shape.closePath();

    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: len + 0.04,
      bevelEnabled: false,
      curveSegments: segments
    });
    geom.translate(0, 0, -0.02);

    const basis = new THREE.Matrix4().makeBasis(uAxis, vAxis, eDir);
    basis.setPosition(edgeStart);
    geom.applyMatrix4(basis);
    return geom;
  }

  cutFilletEdge(targetBrush, edgeStart, edgeEnd, n1, n2, radius, segments = 20, op = 'cut') {
    if (isOCCTReady() && targetBrush?._replicadShape && radius > 1e-4) {
      try {
        const midTarget = new THREE.Vector3().addVectors(edgeStart, edgeEnd).multiplyScalar(0.5);
        const targetShape = targetBrush._replicadShape || targetBrush.userData.replicadShape;
        const nextShape = targetShape.fillet(radius, (ef) =>
          ef.inBox(
            [midTarget.x - 0.5, midTarget.y - 0.5, midTarget.z - 0.5],
            [midTarget.x + 0.5, midTarget.y + 0.5, midTarget.z + 0.5]
          )
        );
        return this._attachOpMeta(replicadToBrush(nextShape, this.material), {
          type: 'filletOp', radius,
          edgeStart: { x: edgeStart.x, y: edgeStart.y, z: edgeStart.z },
          edgeEnd: { x: edgeEnd.x, y: edgeEnd.y, z: edgeEnd.z }
        });
      } catch (err) {
        console.warn('OCCT cutFilletEdge fallback:', err);
      }
    }

    const geom = this.createFilletCutterGeometry(edgeStart, edgeEnd, n1, n2, radius, segments);
    if (!geom) return targetBrush;
    const cutter = new Brush(geom);
    cutter.updateMatrixWorld();

    const result = this.evaluator.evaluate(targetBrush, cutter, (op === 'add') ? ADDITION : SUBTRACTION);
    cutter.geometry.dispose();
    result.material = this.material;
    result.geometry.computeVertexNormals();
    return this._attachOpMeta(result, {
      type: 'filletOp', radius,
      edgeStart: { x: edgeStart.x, y: edgeStart.y, z: edgeStart.z },
      edgeEnd: { x: edgeEnd.x, y: edgeEnd.y, z: edgeEnd.z }
    });
  }

      // TẠO ĐƯỜNG VIỀN KỸ THUẬT SẠCH SẼ (LỌC NÉT CHÉO NỘI BỘ & NÉT DƯ APEX RÃNH V)
  createEdges(mesh) {
    if (mesh?._occtEdges || mesh?.userData?.occtEdges) {
      return new THREE.LineSegments(mesh._occtEdges || mesh.userData.occtEdges, this.edgeMaterial);
    }
    const nonIndexedGeom = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const cleanGeom = mergeVertices(nonIndexedGeom, 0.005);
    const rawEdges = new THREE.EdgesGeometry(cleanGeom, 25);
    const ePos = rawEdges.attributes.position;
    if (!ePos || ePos.count === 0) {
      if (mesh.geometry.index && nonIndexedGeom !== mesh.geometry) {
        nonIndexedGeom.dispose();
      }
      cleanGeom.dispose();
      return new THREE.LineSegments(rawEdges, this.edgeMaterial);
    }

    const pos = nonIndexedGeom.attributes.position;
    const triCount = Math.floor(pos.count / 3);

    // O(T) edge -> adjacent face normals lookup + plane-bucketed T-junction filter
    const vKey = (x, y, z) => `${Math.round(x * 200)}_${Math.round(y * 200)}_${Math.round(z * 200)}`;
    const getPlaneKey = (n, p) =>
      `${Math.round(n.x * 20)}_${Math.round(n.y * 20)}_${Math.round(n.z * 20)}_${Math.round(n.dot(p) * 10)}`;

    const edgeNormsMap = new Map();
    const planeBuckets = new Map();
    const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), norm = new THREE.Vector3();

    for (let i = 0; i < triCount; i++) {
      p0.fromBufferAttribute(pos, i * 3);
      p1.fromBufferAttribute(pos, i * 3 + 1);
      p2.fromBufferAttribute(pos, i * 3 + 2);
      e1.subVectors(p1, p0);
      e2.subVectors(p2, p0);
      norm.crossVectors(e1, e2);
      if (norm.lengthSq() <= 1e-12) continue;
      norm.normalize();
      const nCopy = norm.clone();

      const tri = {
        p0: p0.clone(),
        p1: p1.clone(),
        p2: p2.clone(),
        norm: nCopy,
        minX: Math.min(p0.x, p1.x, p2.x) - 0.01,
        maxX: Math.max(p0.x, p1.x, p2.x) + 0.01,
        minY: Math.min(p0.y, p1.y, p2.y) - 0.01,
        maxY: Math.max(p0.y, p1.y, p2.y) + 0.01,
        minZ: Math.min(p0.z, p1.z, p2.z) - 0.01,
        maxZ: Math.max(p0.z, p1.z, p2.z) + 0.01
      };
      const pk = getPlaneKey(nCopy, p0);
      let bucket = planeBuckets.get(pk);
      if (!bucket) {
        bucket = [];
        planeBuckets.set(pk, bucket);
      }
      bucket.push(tri);

      const verts = [p0, p1, p2];
      for (let e = 0; e < 3; e++) {
        const a = verts[e];
        const b = verts[(e + 1) % 3];
        const ka = vKey(a.x, a.y, a.z);
        const kb = vKey(b.x, b.y, b.z);
        if (ka === kb) continue;
        const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        let list = edgeNormsMap.get(key);
        if (!list) {
          list = [nCopy];
          edgeNormsMap.set(key, list);
        } else if (!list.some(n => n.dot(nCopy) > 0.95)) {
          list.push(nCopy);
        }
      }
    }

    const _sc0 = new THREE.Vector3(), _sc1 = new THREE.Vector3(), _sc2 = new THREE.Vector3();
    const _sd = new THREE.Vector3(), _c0 = new THREE.Vector3(), _c1 = new THREE.Vector3(), _c2 = new THREE.Vector3();

    const isPointInTriFast = (P, t) => {
      if (P.x < t.minX || P.x > t.maxX || P.y < t.minY || P.y > t.maxY || P.z < t.minZ || P.z > t.maxZ) {
        return false;
      }
      _sd.subVectors(P, t.p0);
      if (Math.abs(t.norm.dot(_sd)) > 0.008) return false;

      _sc0.subVectors(t.p1, t.p0);
      _sc1.subVectors(t.p2, t.p1);
      _sc2.subVectors(t.p0, t.p2);

      _c0.subVectors(P, t.p0).cross(_sc0);
      _c1.subVectors(P, t.p1).cross(_sc1);
      _c2.subVectors(P, t.p2).cross(_sc2);

      const d0 = _c0.dot(t.norm);
      const d1 = _c1.dot(t.norm);
      const d2 = _c2.dot(t.norm);
      return (d0 <= 1e-4 && d1 <= 1e-4 && d2 <= 1e-4) || (d0 >= -1e-4 && d1 >= -1e-4 && d2 >= -1e-4);
    };

    const isPointInPlaneBucket = (P, bucket) => {
      for (let i = 0; i < bucket.length; i++) {
        if (isPointInTriFast(P, bucket[i])) return true;
      }
      return false;
    };

    const filteredPositions = [];
    const A = new THREE.Vector3(), B = new THREE.Vector3();
    const _dir = new THREE.Vector3(), _mid = new THREE.Vector3(), _perp = new THREE.Vector3();
    const _pLeft = new THREE.Vector3(), _pRight = new THREE.Vector3();

    for (let i = 0; i < ePos.count; i += 2) {
      A.fromBufferAttribute(ePos, i);
      B.fromBufferAttribute(ePos, i + 1);
      if (A.distanceToSquared(B) < 1e-8) continue;

      const ka = vKey(A.x, A.y, A.z);
      const kb = vKey(B.x, B.y, B.z);
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const adjNorms = edgeNormsMap.get(key);

      // 1. Lọc nét dư apex rãnh chữ V & nét ranh giới đồng phẳng
      if (adjNorms && adjNorms.length >= 2) {
        let allCoplanar = true;
        for (let j = 1; j < adjNorms.length; j++) {
          if (adjNorms[0].dot(adjNorms[j]) < 0.96) {
            allCoplanar = false;
            break;
          }
        }
        if (allCoplanar) continue;

        const n1 = adjNorms[0], n2 = adjNorms[1];
        const dot = n1.dot(n2);
        const oppX = n1.x * n2.x < -0.2;
        const oppY = n1.y * n2.y < -0.2;
        const oppZ = n1.z * n2.z < -0.2;
        if ((oppX || oppY || oppZ) && Math.abs(dot) < 0.3) {
          continue;
        }
      }

      // 2. Lọc nét T-junction / nét chéo nội bộ trên cùng một mặt phẳng (O(1) bucket lookup)
      if (adjNorms && adjNorms.length === 1) {
        const n = adjNorms[0];
        const bucket = planeBuckets.get(getPlaneKey(n, A));
        if (bucket && bucket.length > 1) {
          _dir.subVectors(B, A).normalize();
          _mid.addVectors(A, B).multiplyScalar(0.5);
          _perp.crossVectors(n, _dir).normalize();
          _pLeft.copy(_mid).addScaledVector(_perp, 0.02);
          _pRight.copy(_mid).addScaledVector(_perp, -0.02);
          if (isPointInPlaneBucket(_pLeft, bucket) && isPointInPlaneBucket(_pRight, bucket)) {
            continue;
          }
        }
      }

      filteredPositions.push(A.x, A.y, A.z, B.x, B.y, B.z);
    }

    // 2. Gộp các đoạn thẳng cùng phương thành nét liền hoàn chỉnh (chỉ chạy khi số đoạn <= 150 để tránh đơ với mặt cong/bo góc)
    const segments = [];
    for (let i = 0; i < filteredPositions.length; i += 6) {
      const sp1 = new THREE.Vector3(filteredPositions[i], filteredPositions[i+1], filteredPositions[i+2]);
      const sp2 = new THREE.Vector3(filteredPositions[i+3], filteredPositions[i+4], filteredPositions[i+5]);
      const len = sp1.distanceTo(sp2);
      if (len > 0.005) {
        segments.push({ p1: sp1, p2: sp2, len, dir: new THREE.Vector3().subVectors(sp2, sp1).normalize(), merged: false });
      }
    }

    let changed = segments.length <= 150;
    while (changed) {
      changed = false;
      for (let i = 0; i < segments.length; i++) {
        if (segments[i].merged) continue;
        const s1 = segments[i];
        const u = s1.dir;
        const p0 = s1.p1;

        for (let j = i + 1; j < segments.length; j++) {
          if (segments[j].merged) continue;
          const s2 = segments[j];

          // 1. Kiểm tra cùng phương (song song hoặc ngược chiều)
          if (Math.abs(u.dot(s2.dir)) < 0.99) continue;

          // 2. Kiểm tra khoảng cách vuông góc từ s2 tới đường thẳng s1
          const v1 = new THREE.Vector3().subVectors(s2.p1, p0);
          const proj1 = v1.dot(u);
          const perpDist1 = new THREE.Vector3().subVectors(v1, u.clone().multiplyScalar(proj1)).length();
          if (perpDist1 > 0.05) continue;

          const v2 = new THREE.Vector3().subVectors(s2.p2, p0);
          const proj2 = v2.dot(u);
          const perpDist2 = new THREE.Vector3().subVectors(v2, u.clone().multiplyScalar(proj2)).length();
          if (perpDist2 > 0.05) continue;

          // 3. Chiếu 1D và kiểm tra tiếp giáp / giao nhau
          const int1Min = 0;
          const int1Max = s1.len;
          const int2Min = Math.min(proj1, proj2);
          const int2Max = Math.max(proj1, proj2);

          const gap = Math.max(0, -int2Max, int2Min - int1Max);
          if (gap <= 0.06) {
            const newMin = Math.min(int1Min, int2Min);
            const newMax = Math.max(int1Max, int2Max);

            s1.p1 = p0.clone().addScaledVector(u, newMin);
            s1.p2 = p0.clone().addScaledVector(u, newMax);
            s1.len = newMax - newMin;
            s1.dir = u;
            s2.merged = true;
            changed = true;
            break;
          }
        }
      }
    }

    const finalPositions = [];
    for (const s of segments) {
      if (!s.merged && s.len > 0.01) {
        finalPositions.push(s.p1.x, s.p1.y, s.p1.z, s.p2.x, s.p2.y, s.p2.z);
      }
    }

    const finalGeom = new THREE.BufferGeometry();
    finalGeom.setAttribute('position', new THREE.Float32BufferAttribute(finalPositions, 3));

    // Giải phóng bộ nhớ hình học trung gian
    if (mesh.geometry.index && nonIndexedGeom !== mesh.geometry) {
      nonIndexedGeom.dispose();
    }
    cleanGeom.dispose();
    rawEdges.dispose();

    const edges = new THREE.LineSegments(finalGeom, this.edgeMaterial);
    edges.position.copy(mesh.position);
    edges.rotation.copy(mesh.rotation);
    edges.scale.copy(mesh.scale);
    return edges;
  }
}
