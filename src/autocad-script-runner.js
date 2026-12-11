import { circleFrom3Points2D } from './curve-fitter.js';

/**
 * Nhận diện xem đoạn mã người dùng nhập có phải là Script/lệnh AutoCAD (.SCR) hay không.
 */
export function isAutoCADScript(code) {
  if (!code || typeof code !== 'string') return false;
  const trimmed = code.trim();
  if (!trimmed) return false;

  // Nếu có từ khóa JS rõ ràng của CAD Script nội bộ -> không phải AutoCAD
  if (/\b(const|let|var|function|return)\b/.test(trimmed)) {
    return false;
  }

  return /(^|\n)\s*(_?-?(?:LINE|CIRCLE|ARC|RECTANG|REC|PLINE|BOX|CYLINDER|SUBTRACT|UNION|FILLETEDGE|EXTRUDE|UCS|LAYER|UNITS|OSMODE|ZOOM|VIEW|VSCURRENT)\b|;)/i.test(trimmed);
}

function tokenizeAutoCAD(code) {
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  const tokens = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith(';')) continue;
    // Bỏ qua các lệnh _TEXT có khoảng trắng nội dung phía sau
    if (/^_?TEXT\b/i.test(trimmed)) continue;
    const parts = trimmed.split(/\s+/).filter(Boolean);
    tokens.push(...parts);
  }
  return tokens;
}

function parsePoint(tok) {
  if (!tok || !tok.includes(',')) return null;
  const nums = tok.split(',').map(Number);
  if (nums.length < 2 || nums.some((n) => !Number.isFinite(n))) return null;
  return { x: nums[0], y: nums[1], z: nums.length >= 3 ? nums[2] : 0 };
}

function isCommandToken(tok) {
  if (!tok) return false;
  return /^_?-?[A-Z][A-Z0-9_]*$/i.test(tok) && !parsePoint(tok);
}

/**
 * Phân tích mã AutoCAD 2D (.SCR / lệnh LINE, CIRCLE, ARC, RECTANG, PLINE)
 * thành danh sách phần tử 2D chuẩn (line, circle, arc) cho CAD2DEditor.
 */
export function parseAutoCAD2DScript(code, options = {}) {
  const { append = false, defaultStyle = 'visible' } = options;
  const tokens = tokenizeAutoCAD(code);
  const elements = [];
  let currentStyle = defaultStyle === 'hidden' ? 'hidden' : 'visible';
  let skipLayer = false;

  let i = 0;
  while (i < tokens.length) {
    const raw = tokens[i];
    const cmd = raw.toUpperCase().replace(/^_?-?/, '');

    if (cmd === 'LAYER') {
      // Đọc đến hết lệnh LAYER (thường: _-LAYER _S NET_THAY hoặc _-LAYER _M ...)
      i++;
      while (i < tokens.length && !isCommandToken(tokens[i])) {
        const up = tokens[i].toUpperCase();
        if (up === 'NET_KHUAT' || up === 'HIDDEN') {
          currentStyle = 'hidden';
          skipLayer = false;
        } else if (up === 'NET_THAY' || up === '0' || up === 'CONTINUOUS') {
          currentStyle = 'visible';
          skipLayer = false;
        } else if (up === 'KHUNG_TEN' || up === 'KICH_THUOC') {
          skipLayer = true;
        }
        i++;
      }
      // Nếu có sub-tokens như _S NET_THAY (đều bắt đầu bằng _ hoặc chữ)
      while (i < tokens.length && !/^(LINE|CIRCLE|ARC|RECTANG|REC|PLINE|ZOOM|OSMODE|UNITS|LAYER|BOX|CYLINDER|UCS)$/i.test(tokens[i].replace(/^_?-?/, ''))) {
        const up = tokens[i].toUpperCase();
        if (up === 'NET_KHUAT' || up === 'HIDDEN') {
          currentStyle = 'hidden';
          skipLayer = false;
        } else if (up === 'NET_THAY') {
          currentStyle = 'visible';
          skipLayer = false;
        } else if (up === 'KHUNG_TEN' || up === 'KICH_THUOC') {
          skipLayer = true;
        }
        i++;
      }
      continue;
    }

    if (cmd === 'LINE' || cmd === 'L') {
      i++;
      const pts = [];
      while (i < tokens.length) {
        const pt = parsePoint(tokens[i]);
        if (pt) {
          pts.push(pt);
          i++;
        } else if (tokens[i].toUpperCase() === '_C' || tokens[i].toUpperCase() === 'C') {
          if (pts.length >= 2) pts.push(pts[0]);
          i++;
          break;
        } else {
          break;
        }
      }
      if (!skipLayer && pts.length >= 2) {
        for (let k = 0; k < pts.length - 1; k++) {
          elements.push({
            type: 'line',
            style: currentStyle,
            p1: { u: pts[k].x, v: pts[k].y },
            p2: { u: pts[k + 1].x, v: pts[k + 1].y }
          });
        }
      }
      continue;
    }

    if (cmd === 'PLINE' || cmd === 'PL') {
      i++;
      const pts = [];
      while (i < tokens.length) {
        const pt = parsePoint(tokens[i]);
        if (pt) {
          pts.push(pt);
          i++;
        } else if (/^_?C(LOSE)?$/i.test(tokens[i])) {
          if (pts.length >= 2) pts.push(pts[0]);
          i++;
          break;
        } else {
          break;
        }
      }
      if (!skipLayer && pts.length >= 2) {
        for (let k = 0; k < pts.length - 1; k++) {
          elements.push({
            type: 'line',
            style: currentStyle,
            p1: { u: pts[k].x, v: pts[k].y },
            p2: { u: pts[k + 1].x, v: pts[k + 1].y }
          });
        }
      }
      continue;
    }

    if (cmd === 'RECTANG' || cmd === 'REC') {
      i++;
      const p1 = parsePoint(tokens[i]);
      const p2 = parsePoint(tokens[i + 1]);
      if (p1 && p2) {
        i += 2;
        if (!skipLayer) {
          const corners = [
            { u: p1.x, v: p1.y },
            { u: p2.x, v: p1.y },
            { u: p2.x, v: p2.y },
            { u: p1.x, v: p2.y }
          ];
          for (let k = 0; k < 4; k++) {
            elements.push({
              type: 'line',
              style: currentStyle,
              p1: corners[k],
              p2: corners[(k + 1) % 4]
            });
          }
        }
      }
      continue;
    }

    if (cmd === 'CIRCLE' || cmd === 'C') {
      i++;
      const center = parsePoint(tokens[i]);
      if (center) {
        i++;
        let isDiameter = false;
        if (tokens[i] && /^_?D$/i.test(tokens[i])) {
          isDiameter = true;
          i++;
        }
        const val = Number(tokens[i]);
        if (Number.isFinite(val) && val > 0) {
          i++;
          if (!skipLayer) {
            elements.push({
              type: 'circle',
              style: currentStyle,
              cx: center.x,
              cy: center.y,
              r: isDiameter ? val / 2 : val
            });
          }
        }
      }
      continue;
    }

    if (cmd === 'ARC' || cmd === 'A') {
      i++;
      if (tokens[i] && /^_?C$/i.test(tokens[i])) {
        // _ARC _C cx,cy sx,sy ex,ey
        i++;
        const c = parsePoint(tokens[i]);
        const s = parsePoint(tokens[i + 1]);
        const e = parsePoint(tokens[i + 2]);
        if (c && s && e) {
          i += 3;
          if (!skipLayer) {
            const r = Math.hypot(s.x - c.x, s.y - c.y);
            if (r > 1e-4) {
              elements.push({
                type: 'arc',
                style: currentStyle,
                cx: c.x,
                cy: c.y,
                r,
                startAngle: Math.atan2(s.y - c.y, s.x - c.x),
                endAngle: Math.atan2(e.y - c.y, e.x - c.x)
              });
            }
          }
        }
      } else {
        // ARC p1 p2 p3
        const p1 = parsePoint(tokens[i]);
        const p2 = parsePoint(tokens[i + 1]);
        const p3 = parsePoint(tokens[i + 2]);
        if (p1 && p2 && p3) {
          i += 3;
          if (!skipLayer) {
            const fit = circleFrom3Points2D(
              { u: p1.x, v: p1.y },
              { u: p2.x, v: p2.y },
              { u: p3.x, v: p3.y }
            );
            if (fit) {
              elements.push({
                type: 'arc',
                style: currentStyle,
                cx: fit.cx,
                cy: fit.cy,
                r: fit.r,
                startAngle: Math.atan2(p1.y - fit.cy, p1.x - fit.cx),
                endAngle: Math.atan2(p3.y - fit.cy, p3.x - fit.cx)
              });
            }
          }
        }
      }
      continue;
    }

    i++;
  }

  if (elements.length === 0) {
    throw new Error('Không tìm thấy lệnh hình học 2D hợp lệ (_LINE, _CIRCLE, _ARC, _RECTANG) trong Script AutoCAD.');
  }

  // Tính bounding box để căn lề gọn về gốc (0, 0) nếu toàn bộ tọa độ đang bị dời (vd +40,+40)
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (const el of elements) {
    if (el.type === 'line') {
      minU = Math.min(minU, el.p1.u, el.p2.u);
      maxU = Math.max(maxU, el.p1.u, el.p2.u);
      minV = Math.min(minV, el.p1.v, el.p2.v);
      maxV = Math.max(maxV, el.p1.v, el.p2.v);
    } else {
      minU = Math.min(minU, el.cx - el.r);
      maxU = Math.max(maxU, el.cx + el.r);
      minV = Math.min(minV, el.cy - el.r);
      maxV = Math.max(maxV, el.cy + el.r);
    }
  }

  if (!append) {
    const shiftU = minU > 5 ? -minU : 0;
    const shiftV = minV > 5 ? -minV : 0;
    if (shiftU !== 0 || shiftV !== 0) {
      for (const el of elements) {
        if (el.type === 'line') {
          el.p1.u = Number((el.p1.u + shiftU).toFixed(3));
          el.p1.v = Number((el.p1.v + shiftV).toFixed(3));
          el.p2.u = Number((el.p2.u + shiftU).toFixed(3));
          el.p2.v = Number((el.p2.v + shiftV).toFixed(3));
        } else {
          el.cx = Number((el.cx + shiftU).toFixed(3));
          el.cy = Number((el.cy + shiftV).toFixed(3));
        }
      }
    }
  }

  const w = Math.max(10, Math.ceil(maxU - minU));
  const h = Math.max(10, Math.ceil(maxV - minV));
  return { elements, bounds: { w, h } };
}

/**
 * Chuyển tọa độ AutoCAD (Z-up: X, Y, Z) sang tọa độ Three.js / replicad (Y-up: X, Z, -Y)
 */
function acadToReplicad(p) {
  return [p.x, p.z, -p.y];
}

/**
 * Thực thi Script lệnh 3D AutoCAD (.SCR: _BOX, _CYLINDER, _SUBTRACT, _UNION, _FILLETEDGE)
 * trực tiếp trên nhân B-Rep OpenCASCADE (replicad).
 */
export async function executeAutoCAD3DScript(code, cadEngine, options = {}) {
  const { existingBrush = null, frontRotDeg = 0 } = options;
  const { initOCCT, replicad, replicadToBrush } = await import('./occt-kernel.js');
  await initOCCT();

  const tokens = tokenizeAutoCAD(code);
  const hasBox = /\b_?BOX\b/i.test(code);
  const solids = [];
  if (!hasBox && existingBrush?._replicadShape && typeof existingBrush._replicadShape.clone === 'function') {
    solids.push(existingBrush._replicadShape.clone());
  }

  let i = 0;
  while (i < tokens.length) {
    const cmd = tokens[i].toUpperCase().replace(/^_?-?/, '');

    if (cmd === 'BOX') {
      i++;
      const p1 = parsePoint(tokens[i]);
      const p2 = parsePoint(tokens[i + 1]);
      if (p1 && p2) {
        i += 2;
        const a = acadToReplicad(p1);
        const b = acadToReplicad(p2);
        const minPt = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
        const maxPt = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
        solids.push(replicad.makeBox(minPt, maxPt));
      }
      continue;
    }

    if (cmd === 'CYLINDER') {
      i++;
      const center = parsePoint(tokens[i]);
      if (center) {
        i++;
        let isDiameter = false;
        if (tokens[i] && /^_?D$/i.test(tokens[i])) {
          isDiameter = true;
          i++;
        }
        const rVal = Number(tokens[i]);
        if (Number.isFinite(rVal) && rVal > 0) {
          i++;
          const radius = isDiameter ? rVal / 2 : rVal;
          const base = acadToReplicad(center);
          let dir = [0, 1, 0];
          let height = 20;

          if (tokens[i] && /^_?A$/i.test(tokens[i])) {
            i++;
            const endPt = parsePoint(tokens[i]);
            if (endPt) {
              i++;
              const endRep = acadToReplicad(endPt);
              const dx = endRep[0] - base[0];
              const dy = endRep[1] - base[1];
              const dz = endRep[2] - base[2];
              const len = Math.hypot(dx, dy, dz);
              if (len > 1e-4) {
                height = len;
                dir = [dx / len, dy / len, dz / len];
              }
            }
          } else if (tokens[i] && Number.isFinite(Number(tokens[i]))) {
            height = Math.abs(Number(tokens[i]));
            i++;
          }

          solids.push(replicad.makeCylinder(radius, height, base, dir));
        }
      }
      continue;
    }

    if (cmd === 'SUBTRACT') {
      i++;
      if (solids.length >= 2) {
        let base = solids[0];
        for (let k = 1; k < solids.length; k++) {
          base = base.cut(solids[k]);
        }
        solids.splice(0, solids.length, base);
      }
      continue;
    }

    if (cmd === 'UNION') {
      i++;
      if (solids.length >= 2) {
        let base = solids[0];
        for (let k = 1; k < solids.length; k++) {
          base = base.fuse(solids[k]);
        }
        solids.splice(0, solids.length, base);
      }
      continue;
    }

    if (cmd === 'FILLETEDGE') {
      i++;
      let radius = 2;
      if (tokens[i] && /^_?R$/i.test(tokens[i])) {
        i++;
        const rv = Number(tokens[i]);
        if (Number.isFinite(rv) && rv > 0) {
          radius = rv;
          i++;
        }
      }
      const pt = parsePoint(tokens[i]);
      if (pt && solids.length >= 1) {
        i++;
        const rep = acadToReplicad(pt);
        solids[0] = solids[0].fillet(radius, (ef) =>
          ef.inBox(
            [rep[0] - 1, rep[1] - 1, rep[2] - 1],
            [rep[0] + 1, rep[1] + 1, rep[2] + 1]
          )
        );
      }
      continue;
    }

    i++;
  }

  if (solids.length === 0) {
    const dimMatch = code.match(/W\s*=\s*([\d.]+)\s*,\s*D\s*=\s*([\d.]+)\s*,\s*H\s*=\s*([\d.]+)/i);
    if (dimMatch) {
      solids.push(replicad.makeBox([0, 0, 0], [Number(dimMatch[1]), Number(dimMatch[3]), Number(dimMatch[2])]));
    } else {
      throw new Error('Không tìm thấy lệnh dựng khối 3D AutoCAD hợp lệ (_BOX, _CYLINDER, _SUBTRACT, _UNION, _FILLETEDGE).');
    }
  }

  // Nếu còn nhiều khối rời chưa UNION, tự động gộp lại
  let finalShape = solids[0];
  for (let k = 1; k < solids.length; k++) {
    finalShape = finalShape.fuse(solids[k]);
  }
  if (frontRotDeg !== 0) {
    finalShape = finalShape.rotate(frontRotDeg, [0, 0, 0], [0, 1, 0]);
  }

  const bounds = finalShape.boundingBox.bounds;
  const minX = bounds[0][0], minY = bounds[0][1], minZ = bounds[0][2];
  const maxX = bounds[1][0], maxY = bounds[1][1], maxZ = bounds[1][2];

  const alignedShape = finalShape.translate([-minX, -minY, -minZ]);
  const w = Math.max(1, Math.round((maxX - minX) * 100) / 100);
  const h = Math.max(1, Math.round((maxY - minY) * 100) / 100);
  const d = Math.max(1, Math.round((maxZ - minZ) * 100) / 100);

  const brush = replicadToBrush(alignedShape, cadEngine.material);
  return { brush, w, h, d };
}
