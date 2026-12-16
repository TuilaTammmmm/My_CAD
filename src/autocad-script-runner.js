import { circleFrom3Points2D } from './curve-fitter.js';

const ACAD_3D_CMD_RE = /\b_?-?(?:BOX|CYLINDER|SPHERE|CONE|WEDGE|EXTRUDE|EXT|SUBTRACT|UNION|INTERSECT|FILLETEDGE|CHAMFEREDGE|SLICE|ROTATE3D|UCS|VSCURRENT)\b/i;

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

  return /(^|\n)\s*(_?-?(?:LINE|CIRCLE|ARC|RECTANG|REC|PLINE|PL|BOX|CYLINDER|SPHERE|CONE|WEDGE|EXTRUDE|EXT|SUBTRACT|UNION|INTERSECT|FILLETEDGE|CHAMFEREDGE|SLICE|ROTATE3D|MOVE|UCS|LAYER|UNITS|OSMODE|ORTHOMODE|DELOBJ|ZOOM|VIEW|VPOINT|VSCURRENT)\b|;|\(setq\b)/i.test(trimmed);
}

/**
 * Nhận diện Script AutoCAD 3D (dùng chung cho Bottom Dock & Script Modal).
 */
export function isAutoCAD3DScript(code) {
  if (!isAutoCADScript(code)) return false;
  return ACAD_3D_CMD_RE.test(code) || /_-?VIEW\s+_SWISO/i.test(code);
}

function tokenizeAutoCAD(code, { keepLisp = false } = {}) {
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  const tokens = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('(')) {
      if (keepLisp) {
        const setqMatch = trimmed.match(/^\(\s*setq\s+([A-Za-z_][A-Za-z0-9_]*)\s+\(\s*entlast\s*\)\s*\)$/i);
        if (setqMatch) {
          tokens.push(`__SETQ__:${setqMatch[1]}`);
        }
      }
      continue;
    }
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

  const tokens = tokenizeAutoCAD(code, { keepLisp: true });
  const hasSolidCmd = /\b_?(BOX|CYLINDER|SPHERE|EXTRUDE|EXT)\b/i.test(code);
  const solids = [];
  const namedSolids = new Map();
  const namedPolylines = new Map();
  let lastSolid = null;
  let lastPolyline = null;
  let lastCreatedType = null;

  if (!hasSolidCmd && existingBrush?._replicadShape && typeof existingBrush._replicadShape.clone === 'function') {
    const cloned = existingBrush._replicadShape.clone();
    solids.push(cloned);
    lastSolid = cloned;
    lastCreatedType = 'solid';
  }

  const registerSolid = (solid) => {
    solids.push(solid);
    lastSolid = solid;
    lastCreatedType = 'solid';
  };

  const replaceSolid = (oldSolid, newSolid) => {
    const idx = solids.indexOf(oldSolid);
    if (idx !== -1) solids[idx] = newSolid;
    else solids.push(newSolid);
    for (const [key, val] of namedSolids.entries()) {
      if (val === oldSolid) namedSolids.set(key, newSolid);
    }
    if (lastSolid === oldSolid) lastSolid = newSolid;
  };

  const removeSolids = (toRemove) => {
    for (const item of toRemove) {
      const idx = solids.indexOf(item);
      if (idx !== -1) solids.splice(idx, 1);
      for (const [key, val] of namedSolids.entries()) {
        if (val === item) namedSolids.delete(key);
      }
    }
  };

  let ucsOrigin = [0, 0, 0];
  let ucsX = [1, 0, 0];
  let ucsY = [0, 1, 0];
  let ucsZ = [0, 0, 1];

  const rotVec = (v, axis, deg) => {
    const rad = (deg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const dot = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
    const cross = [
      axis[1] * v[2] - axis[2] * v[1],
      axis[2] * v[0] - axis[0] * v[2],
      axis[0] * v[1] - axis[1] * v[0]
    ];
    return [
      v[0] * c + cross[0] * s + axis[0] * dot * (1 - c),
      v[1] * c + cross[1] * s + axis[1] * dot * (1 - c),
      v[2] * c + cross[2] * s + axis[2] * dot * (1 - c)
    ];
  };

  const ucsToWorldPt = (p) => ({
    x: ucsOrigin[0] + p.x * ucsX[0] + p.y * ucsY[0] + p.z * ucsZ[0],
    y: ucsOrigin[1] + p.x * ucsX[1] + p.y * ucsY[1] + p.z * ucsZ[1],
    z: ucsOrigin[2] + p.x * ucsX[2] + p.y * ucsY[2] + p.z * ucsZ[2]
  });

  const acadVecToReplicad = (v) => [v[0], v[2], -v[1]];

  const KNOWN_3D_STOP_CMDS = new Set([
    'UCS', 'PLINE', 'PL', 'EXTRUDE', 'EXT', 'BOX', 'CYLINDER', 'SPHERE',
    'SUBTRACT', 'UNION', 'INTERSECT', 'FILLETEDGE', 'CHAMFEREDGE', 'MOVE',
    'OSMODE', 'ORTHOMODE', 'DELOBJ', 'UNITS', 'VPOINT', 'ZOOM', 'VSCURRENT', 'VIEW', 'LAYER'
  ]);
  const isNext3DCmd = (tok) => {
    if (!tok) return true;
    if (tok.startsWith('__SETQ__:')) return true;
    const norm = tok.toUpperCase().replace(/^_?-?/, '');
    return KNOWN_3D_STOP_CMDS.has(norm);
  };

  const resolveSolidSelection = (refTokens) => {
    const picked = [];
    for (const tok of refTokens) {
      if (tok.startsWith('!')) {
        const s = namedSolids.get(tok.slice(1).toLowerCase());
        if (s && !picked.includes(s)) picked.push(s);
      } else if (/^_?L$/i.test(tok)) {
        if (lastSolid && !picked.includes(lastSolid)) picked.push(lastSolid);
      } else if (/^_?ALL$/i.test(tok)) {
        for (const s of solids) {
          if (!picked.includes(s)) picked.push(s);
        }
      }
    }
    return picked;
  };

  const runBooleanOp = (opName, refTokens) => {
    let base = null;
    let tools = [];
    const picked = resolveSolidSelection(refTokens);
    if (picked.length >= 2) {
      base = picked[0];
      tools = picked.slice(1);
    } else if (solids.length >= 2) {
      base = solids[0];
      tools = solids.slice(1);
    } else {
      return;
    }

    let result = base;
    for (const tool of tools) {
      if (!tool || tool === result) continue;
      try {
        if (opName === 'SUBTRACT') result = result.cut(tool);
        else if (opName === 'UNION') result = result.fuse(tool);
        else result = result.intersect(tool);
      } catch (err) {
        throw new Error(`Lỗi lệnh _${opName} trên OpenCASCADE: ${err?.message || err}`);
      }
    }
    replaceSolid(base, result);
    removeSolids(tools);
    lastSolid = result;
    lastCreatedType = 'solid';
  };

  let i = 0;
  while (i < tokens.length) {
    const rawTok = tokens[i];
    if (rawTok.startsWith('__SETQ__:')) {
      const varName = rawTok.slice('__SETQ__:'.length).toLowerCase();
      if (lastCreatedType === 'polyline' && lastPolyline) {
        namedPolylines.set(varName, lastPolyline);
      } else if (lastSolid) {
        namedSolids.set(varName, lastSolid);
      }
      i++;
      continue;
    }

    const cmd = rawTok.toUpperCase().replace(/^_?-?/, '');

    if (cmd === 'OSMODE' || cmd === 'ORTHOMODE' || cmd === 'DELOBJ' || cmd === 'UNITS' || cmd === 'VPOINT' || cmd === 'ZOOM' || cmd === 'VSCURRENT' || cmd === 'VIEW' || cmd === 'LAYER') {
      i++;
      while (i < tokens.length && !isNext3DCmd(tokens[i])) {
        i++;
      }
      continue;
    }

    if (cmd === 'UCS') {
      i++;
      const sub = (tokens[i] || '').toUpperCase().replace(/^_/, '');
      if (sub === 'W' || sub === 'WORLD') {
        ucsOrigin = [0, 0, 0];
        ucsX = [1, 0, 0];
        ucsY = [0, 1, 0];
        ucsZ = [0, 0, 1];
        i++;
      } else if (sub === 'O' || sub === 'ORIGIN' || sub === 'M' || sub === 'MOVE') {
        i++;
        const pt = parsePoint(tokens[i]);
        if (pt) {
          const wpt = ucsToWorldPt(pt);
          ucsOrigin = [wpt.x, wpt.y, wpt.z];
          i++;
        }
      } else if (sub === '3' || parsePoint(tokens[i])) {
        if (sub === '3') i++;
        const p0 = parsePoint(tokens[i]);
        if (p0) {
          i++;
          const w0 = ucsToWorldPt(p0);
          const pX = parsePoint(tokens[i]);
          if (pX) {
            i++;
            const wX = ucsToWorldPt(pX);
            const vx = [wX.x - w0.x, wX.y - w0.y, wX.z - w0.z];
            const lx = Math.hypot(vx[0], vx[1], vx[2]);
            const pY = parsePoint(tokens[i]);
            if (pY && lx > 1e-6) {
              i++;
              const wY = ucsToWorldPt(pY);
              const vyRaw = [wY.x - w0.x, wY.y - w0.y, wY.z - w0.z];
              const nx = [vx[0] / lx, vx[1] / lx, vx[2] / lx];
              const dot = vyRaw[0] * nx[0] + vyRaw[1] * nx[1] + vyRaw[2] * nx[2];
              const vy = [vyRaw[0] - dot * nx[0], vyRaw[1] - dot * nx[1], vyRaw[2] - dot * nx[2]];
              const ly = Math.hypot(vy[0], vy[1], vy[2]);
              if (ly > 1e-6) {
                const ny = [vy[0] / ly, vy[1] / ly, vy[2] / ly];
                const nz = [
                  nx[1] * ny[2] - nx[2] * ny[1],
                  nx[2] * ny[0] - nx[0] * ny[2],
                  nx[0] * ny[1] - nx[1] * ny[0]
                ];
                ucsX = nx;
                ucsY = ny;
                ucsZ = nz;
              }
            }
          }
          ucsOrigin = [w0.x, w0.y, w0.z];
        }
      } else if (sub === 'X' || sub === 'Y' || sub === 'Z') {
        i++;
        const deg = Number(tokens[i]);
        if (Number.isFinite(deg)) {
          i++;
          if (sub === 'X') {
            ucsY = rotVec(ucsY, ucsX, deg);
            ucsZ = rotVec(ucsZ, ucsX, deg);
          } else if (sub === 'Y') {
            ucsZ = rotVec(ucsZ, ucsY, deg);
            ucsX = rotVec(ucsX, ucsY, deg);
          } else {
            ucsX = rotVec(ucsX, ucsZ, deg);
            ucsY = rotVec(ucsY, ucsZ, deg);
          }
        }
      }
      continue;
    }

    if (cmd === 'PLINE' || cmd === 'PL') {
      i++;
      const pts = [];
      let closed = false;
      while (i < tokens.length) {
        const tok = tokens[i];
        if (/^_?C(LOSE)?$/i.test(tok)) {
          closed = true;
          i++;
          break;
        }
        if (/^_?(L|LINE)$/i.test(tok)) {
          i++;
          continue;
        }
        if (/^_?W$/i.test(tok)) {
          // Bỏ qua cặp tham số độ rộng nét _W start end
          i += 3;
          continue;
        }
        const pt = parsePoint(tok);
        if (pt) {
          pts.push(pt);
          i++;
        } else {
          break;
        }
      }
      if (pts.length >= 3) {
        lastPolyline = {
          pts,
          closed,
          origin: [...ucsOrigin],
          xAxis: [...ucsX],
          yAxis: [...ucsY],
          zAxis: [...ucsZ]
        };
        lastCreatedType = 'polyline';
      }
      continue;
    }

    if (cmd === 'EXTRUDE' || cmd === 'EXT') {
      i++;
      let targetPoly = lastPolyline;
      while (i < tokens.length && (/^_?L$/i.test(tokens[i]) || tokens[i].startsWith('!'))) {
        if (tokens[i].startsWith('!')) {
          const boundPoly = namedPolylines.get(tokens[i].slice(1).toLowerCase());
          if (boundPoly) targetPoly = boundPoly;
        }
        i++;
      }
      const hVal = Number(tokens[i]);
      if (Number.isFinite(hVal) && Math.abs(hVal) > 1e-4) {
        if (!targetPoly || targetPoly.pts.length < 3) {
          throw new Error('Lệnh _EXTRUDE cần một _PLINE khép kín (>= 3 đỉnh) ngay trước đó.');
        }
        i++;
        const { pts, origin, xAxis, zAxis } = targetPoly;
        const z0 = pts[0].z || 0;
        const planeOrigin = [
          origin[0] + z0 * zAxis[0],
          origin[1] + z0 * zAxis[1],
          origin[2] + z0 * zAxis[2]
        ];
        const plane = new replicad.Plane(
          acadVecToReplicad(planeOrigin),
          acadVecToReplicad(xAxis),
          acadVecToReplicad(zAxis)
        );
        const pen = replicad.draw([pts[0].x, pts[0].y]);
        for (let pIdx = 1; pIdx < pts.length; pIdx++) {
          pen.lineTo([pts[pIdx].x, pts[pIdx].y]);
        }
        const drawing = pen.close();
        const solid = drawing.sketchOnPlane(plane).extrude(hVal);
        registerSolid(solid);
      }
      continue;
    }

    if (cmd === 'BOX') {
      i++;
      const p1 = parsePoint(tokens[i]);
      if (p1) {
        i++;
        if (tokens[i] && /^_?L$/i.test(tokens[i])) {
          // _BOX x,y,z _L len width height
          i++;
          const lx = Number(tokens[i]);
          const ly = Number(tokens[i + 1]);
          const lz = Number(tokens[i + 2]);
          if (Number.isFinite(lx) && Number.isFinite(ly) && Number.isFinite(lz)) {
            i += 3;
            const p2 = { x: p1.x + lx, y: p1.y + ly, z: p1.z + lz };
            const a = acadToReplicad(ucsToWorldPt(p1));
            const b = acadToReplicad(ucsToWorldPt(p2));
            const minPt = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
            const maxPt = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
            registerSolid(replicad.makeBox(minPt, maxPt));
          }
        } else {
          const p2Raw = tokens[i];
          const p2 = parsePoint(p2Raw);
          if (p2) {
            i++;
            const p2HasZ = p2Raw.split(',').length >= 3;
            if (!p2HasZ && tokens[i] && !tokens[i].includes(',') && Number.isFinite(Number(tokens[i]))) {
              p2.z = p1.z + Number(tokens[i]);
              i++;
            }
            const a = acadToReplicad(ucsToWorldPt(p1));
            const b = acadToReplicad(ucsToWorldPt(p2));
            const minPt = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
            const maxPt = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
            registerSolid(replicad.makeBox(minPt, maxPt));
          }
        }
      }
      continue;
    }

    if (cmd === 'SPHERE') {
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
          const pos = acadToReplicad(ucsToWorldPt(center));
          registerSolid(replicad.makeSphere(radius).translate(pos));
        }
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
          const base = acadToReplicad(ucsToWorldPt(center));
          let dir = acadVecToReplicad(ucsZ);
          let height = 20;

          if (tokens[i] && /^_?A$/i.test(tokens[i])) {
            i++;
            const endPt = parsePoint(tokens[i]);
            if (endPt) {
              i++;
              const endRep = acadToReplicad(ucsToWorldPt(endPt));
              const dx = endRep[0] - base[0];
              const dy = endRep[1] - base[1];
              const dz = endRep[2] - base[2];
              const len = Math.hypot(dx, dy, dz);
              if (len > 1e-4) {
                height = len;
                dir = [dx / len, dy / len, dz / len];
              }
            }
          } else if (tokens[i] && !tokens[i].includes(',') && Number.isFinite(Number(tokens[i]))) {
            const hSigned = Number(tokens[i]);
            height = Math.abs(hSigned);
            if (hSigned < 0) {
              dir = [-dir[0], -dir[1], -dir[2]];
            }
            i++;
          }

          registerSolid(replicad.makeCylinder(radius, height, base, dir));
        }
      }
      continue;
    }

    if (cmd === 'SUBTRACT' || cmd === 'UNION' || cmd === 'INTERSECT') {
      i++;
      const refTokens = [];
      while (i < tokens.length && (tokens[i].startsWith('!') || /^_?(L|ALL)$/i.test(tokens[i]))) {
        refTokens.push(tokens[i]);
        i++;
      }
      runBooleanOp(cmd, refTokens);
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
        const target = lastSolid || solids[0];
        const rep = acadToReplicad(ucsToWorldPt(pt));
        const filleted = target.fillet(radius, (ef) =>
          ef.inBox(
            [rep[0] - 1.5, rep[1] - 1.5, rep[2] - 1.5],
            [rep[0] + 1.5, rep[1] + 1.5, rep[2] + 1.5]
          )
        );
        replaceSolid(target, filleted);
        lastSolid = filleted;
        lastCreatedType = 'solid';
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
