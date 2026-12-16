/**
 * DXFExporter
 * Xuất bản vẽ 2D và lưới 3D sang định dạng chuẩn AutoCAD (.DXF)
 * Tương thích AutoCAD 2007 - 2025+, SolidWorks, LibreCAD
 */
export class DXFExporter {
  static _createHeaderAndTables(layers, vport3D = null) {
    const out = [];
    out.push('0', 'SECTION', '2', 'HEADER');
    out.push('9', '$ACADVER', '1', 'AC1009'); // AutoCAD R12 standard
    out.push('9', '$INSUNITS', '70', '4');    // Millimeters
    out.push('0', 'ENDSEC');

    out.push('0', 'SECTION', '2', 'TABLES');
    if (vport3D) {
      const { cx, cy, cz, height } = vport3D;
      out.push(
        '0', 'TABLE', '2', 'VPORT', '70', '1',
        '0', 'VPORT', '2', '*ACTIVE', '70', '0',
        '10', '0.0', '20', '0.0',
        '11', '1.0', '21', '1.0',
        '12', '0.0', '22', '0.0',
        '13', '0.0', '23', '0.0',
        '14', '10.0', '24', '10.0',
        '15', '10.0', '25', '10.0',
        '16', '1.0', '26', '-1.0', '36', '1.0',
        '17', cx.toFixed(3), '27', cy.toFixed(3), '37', cz.toFixed(3),
        '40', Math.max(10, height).toFixed(3),
        '41', '1.5',
        '42', '50.0',
        '43', '0.0', '44', '0.0',
        '50', '0.0', '51', '0.0',
        '71', '0', '72', '100', '73', '1', '74', '3',
        '75', '0', '76', '0', '77', '0', '78', '0',
        '0', 'ENDTAB'
      );
    }
    out.push('0', 'TABLE', '2', 'LTYPE', '70', '2');
    out.push('0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0.0');
    out.push('0', 'LTYPE', '2', 'HIDDEN', '70', '0', '3', 'Dashed __ __', '72', '65', '73', '2', '40', '9.0', '49', '6.0', '49', '-3.0');
    out.push('0', 'ENDTAB');

    out.push('0', 'TABLE', '2', 'LAYER', '70', String(layers.length));
    for (const [name, color, ltype] of layers) {
      out.push('0', 'LAYER', '2', name, '70', '0', '62', String(color), '6', ltype);
    }
    out.push('0', 'ENDTAB');
    out.push('0', 'ENDSEC');
    return out;
  }

  static _createEntityWriters(out) {
    const addLine = (layer, x1, y1, x2, y2) => {
      out.push(
        '0', 'LINE',
        '8', layer,
        '10', x1.toFixed(3), '20', y1.toFixed(3), '30', '0.0',
        '11', x2.toFixed(3), '21', y2.toFixed(3), '31', '0.0'
      );
    };

    const addCircle = (layer, cx, cy, r) => {
      out.push(
        '0', 'CIRCLE',
        '8', layer,
        '10', cx.toFixed(3), '20', cy.toFixed(3), '30', '0.0',
        '40', r.toFixed(3)
      );
    };

    const addArc = (layer, cx, cy, r, startAngleDeg, endAngleDeg) => {
      out.push(
        '0', 'ARC',
        '8', layer,
        '10', cx.toFixed(3), '20', cy.toFixed(3), '30', '0.0',
        '40', r.toFixed(3),
        '50', startAngleDeg.toFixed(2),
        '51', endAngleDeg.toFixed(2)
      );
    };

    const addText = (layer, text, x, y, height = 3.5) => {
      out.push(
        '0', 'TEXT',
        '8', layer,
        '10', x.toFixed(3), '20', y.toFixed(3), '30', '0.0',
        '40', height.toFixed(2),
        '1', String(text)
      );
    };

    const add3DFace = (layer, p1, p2, p3, invisibleFlags = 8, color = null) => {
      out.push(
        '0', '3DFACE',
        '8', layer,
        ...(color !== null ? ['62', String(color)] : []),
        '10', p1[0].toFixed(3), '20', p1[1].toFixed(3), '30', p1[2].toFixed(3),
        '11', p2[0].toFixed(3), '21', p2[1].toFixed(3), '31', p2[2].toFixed(3),
        '12', p3[0].toFixed(3), '22', p3[1].toFixed(3), '32', p3[2].toFixed(3),
        '13', p3[0].toFixed(3), '23', p3[1].toFixed(3), '33', p3[2].toFixed(3),
        '70', String(invisibleFlags)
      );
    };

    return { addLine, addCircle, addArc, addText, add3DFace };
  }

  static _addDynamicTitleBlock({ addLine, addText }, contentBox, subtitle) {
    const padL = 25;
    const padR = 20;
    const padT = 20;
    const padB = 45;

    const rawW = (contentBox.maxX - contentBox.minX) + padL + padR;
    const rawH = (contentBox.maxY - contentBox.minY) + padT + padB;
    const paperW = Math.max(297, rawW);
    const paperH = Math.max(210, rawH);

    const frameX0 = contentBox.minX - padL;
    const frameY0 = contentBox.minY - padB;
    const frameX1 = frameX0 + paperW;
    const frameY1 = frameY0 + paperH;

    // Khung ngoài
    addLine('KHUNG_TEN', frameX0, frameY0, frameX1, frameY0);
    addLine('KHUNG_TEN', frameX1, frameY0, frameX1, frameY1);
    addLine('KHUNG_TEN', frameX1, frameY1, frameX0, frameY1);
    addLine('KHUNG_TEN', frameX0, frameY1, frameX0, frameY0);

    // Khung trong
    const insetL = 10, inset = 5;
    const inX0 = frameX0 + insetL;
    const inY0 = frameY0 + inset;
    const inX1 = frameX1 - inset;
    const inY1 = frameY1 - inset;
    addLine('KHUNG_TEN', inX0, inY0, inX1, inY0);
    addLine('KHUNG_TEN', inX1, inY0, inX1, inY1);
    addLine('KHUNG_TEN', inX1, inY1, inX0, inY1);
    addLine('KHUNG_TEN', inX0, inY1, inX0, inY0);

    // Khung tên góc dưới bên phải (scale nhẹ theo khổ giấy để dễ đọc)
    const uiScale = Math.max(1, Math.min(3, paperW / 297));
    const tbW = 140 * uiScale;
    const tbH = 28 * uiScale;
    const tbX = inX1 - tbW;
    const tbY = inY0;
    addLine('KHUNG_TEN', tbX, tbY, tbX, tbY + tbH);
    addLine('KHUNG_TEN', tbX, tbY + tbH, inX1, tbY + tbH);
    addLine('KHUNG_TEN', tbX, tbY + tbH * 0.5, inX1, tbY + tbH * 0.5);
    addText('KHUNG_TEN', '3D BLOCK CAD - AUTOCAD EXPORT', tbX + 4 * uiScale, tbY + tbH * 0.62, 3.8 * uiScale);
    addText('KHUNG_TEN', subtitle, tbX + 4 * uiScale, tbY + tbH * 0.16, 2.8 * uiScale);
  }

  static _triggerDownload(dxfString, filename) {
    const blob = new Blob([dxfString], { type: 'application/dxf;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  /**
   * Tạo nội dung DXF cho một mặt phẳng 2D đơn lẻ với tuỳ chọn lọc thành phần.
   */
  static buildPlaneDXFString(planeData, options = {}) {
    const {
      visibleLines = [],
      hiddenLines = [],
      circles = [],
      arcs = [],
      dims = [],
      planeName = 'MAT_DUNG',
      bounds = { w: 6, h: 4, d: 4 }
    } = planeData;
    const {
      includeVisible = true,
      includeHidden = true,
      includeCircles = true,
      includeDims = true,
      includeTitleBlock = true
    } = options;
    const { h } = bounds;

    const scale = 1; // 1 đơn vị = 1mm
    const originX = 40;
    const originY = 40;

    const out = this._createHeaderAndTables([
      ['0', 7, 'CONTINUOUS'],
      ['NET_THAY', 7, 'CONTINUOUS'],
      ['NET_KHUAT', 1, 'HIDDEN'],
      ['KICH_THUOC', 2, 'CONTINUOUS'],
      ['KHUNG_TEN', 3, 'CONTINUOUS']
    ]);

    out.push('0', 'SECTION', '2', 'ENTITIES');
    const writers = this._createEntityWriters(out);
    const { addLine, addCircle, addArc, addText } = writers;

    const contentBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const expandBox = (x, y) => {
      if (x < contentBox.minX) contentBox.minX = x;
      if (y < contentBox.minY) contentBox.minY = y;
      if (x > contentBox.maxX) contentBox.maxX = x;
      if (y > contentBox.maxY) contentBox.maxY = y;
    };

    if (includeVisible) {
      for (const line of visibleLines) {
        const x1 = originX + line.p1.u * scale, y1 = originY + line.p1.v * scale;
        const x2 = originX + line.p2.u * scale, y2 = originY + line.p2.v * scale;
        addLine('NET_THAY', x1, y1, x2, y2);
        expandBox(x1, y1); expandBox(x2, y2);
      }
    }

    if (includeHidden) {
      for (const line of hiddenLines) {
        const x1 = originX + line.p1.u * scale, y1 = originY + line.p1.v * scale;
        const x2 = originX + line.p2.u * scale, y2 = originY + line.p2.v * scale;
        addLine('NET_KHUAT', x1, y1, x2, y2);
        expandBox(x1, y1); expandBox(x2, y2);
      }
    }

    if (includeCircles) {
      for (const c of circles) {
        const isHidden = c.style === 'hidden';
        if (isHidden && !includeHidden) continue;
        if (!isHidden && !includeVisible) continue;
        const cx = originX + c.cx * scale, cy = originY + c.cy * scale, r = c.r * scale;
        addCircle(isHidden ? 'NET_KHUAT' : 'NET_THAY', cx, cy, r);
        expandBox(cx - r, cy - r); expandBox(cx + r, cy + r);
      }

      for (const a of arcs) {
        const isHidden = a.style === 'hidden';
        if (isHidden && !includeHidden) continue;
        if (!isHidden && !includeVisible) continue;
        let deg1 = (a.startAngle * 180 / Math.PI) % 360;
        if (deg1 < 0) deg1 += 360;
        let deg2 = (a.endAngle * 180 / Math.PI) % 360;
        if (deg2 < 0) deg2 += 360;
        const cx = originX + a.cx * scale, cy = originY + a.cy * scale, r = a.r * scale;
        addArc(isHidden ? 'NET_KHUAT' : 'NET_THAY', cx, cy, r, deg1, deg2);
        expandBox(cx - r, cy - r); expandBox(cx + r, cy + r);
      }
    }

    if (includeDims) {
      for (const d of dims) {
        if (d.p1 && d.p2) {
          const x1 = originX + d.p1.u * scale, y1 = originY + d.p1.v * scale;
          const x2 = originX + d.p2.u * scale, y2 = originY + d.p2.v * scale;
          addLine('KICH_THUOC', x1, y1, x2, y2);
          expandBox(x1, y1); expandBox(x2, y2);
        }
        if (d.label) {
          const tx = d.textPos ? d.textPos.u : (d.p1 && d.p2 ? (d.p1.u + d.p2.u) / 2 : 0);
          const ty = d.textPos ? d.textPos.v : (d.p1 && d.p2 ? (d.p1.v + d.p2.v) / 2 : 0);
          const lx = originX + tx * scale, ly = originY + ty * scale + 2;
          addText('KICH_THUOC', d.label, lx, ly, 3.0);
          expandBox(lx, ly);
        }
      }
    }

    if (!Number.isFinite(contentBox.minX)) {
      contentBox.minX = originX;
      contentBox.minY = originY;
      contentBox.maxX = originX + (bounds.w || 6) * scale;
      contentBox.maxY = originY + (h || 4) * scale;
    }

    if (includeTitleBlock) {
      addText('KHUNG_TEN', `BAN VE 2D: ${planeName.toUpperCase()}`, contentBox.minX, contentBox.maxY + 8, 4.5);
      contentBox.maxY += 14;
      this._addDynamicTitleBlock(writers, contentBox, `MAT VE: ${planeName.toUpperCase()} | TY LE 1:1`);
    }

    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\r\n');
  }

  /**
   * Tạo nội dung DXF cho bộ 3 hình chiếu vuông góc từ mô hình 3D (1 ô = 10mm).
   * Tự động co giãn khung tên bao trọn bản vẽ để không bị tràn khung.
   */
  static buildMultiViewDXFString(views, options = {}) {
    const {
      front = { visible: [], hidden: [] },
      top = { visible: [], hidden: [] },
      side = { visible: [], hidden: [] },
      bounds = { w: 6, h: 4, d: 4 }
    } = views;
    const {
      includeFront = true,
      includeTop = true,
      includeSide = true,
      includeVisible = true,
      includeHidden = true,
      includeTitleBlock = true
    } = options;

    const scale = 1;
    const gap = 15;

    const getViewExtents = (viewData, fallbackW, fallbackH) => {
      let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
      const lines = [...(viewData?.visible || []), ...(viewData?.hidden || [])];
      for (const l of lines) {
        if (!l?.p1 || !l?.p2) continue;
        minU = Math.min(minU, l.p1.u, l.p2.u);
        maxU = Math.max(maxU, l.p1.u, l.p2.u);
        minV = Math.min(minV, l.p1.v, l.p2.v);
        maxV = Math.max(maxV, l.p1.v, l.p2.v);
      }
      const curves = [
        ...(viewData?.visibleCircles || []),
        ...(viewData?.hiddenCircles || []),
        ...(viewData?.visibleArcs || []),
        ...(viewData?.hiddenArcs || [])
      ];
      for (const c of curves) {
        if (!c) continue;
        minU = Math.min(minU, c.cx - c.r);
        maxU = Math.max(maxU, c.cx + c.r);
        minV = Math.min(minV, c.cy - c.r);
        maxV = Math.max(maxV, c.cy + c.r);
      }
      if (!Number.isFinite(minU)) {
        return { minU: 0, minV: 0, maxU: fallbackW, maxV: fallbackH };
      }
      return { minU, minV, maxU, maxV };
    };

    const frontExt = getViewExtents(front, bounds.w || 6, bounds.h || 4);
    const topExt = getViewExtents(top, bounds.w || 6, bounds.d || 4);
    const sideExt = getViewExtents(side, bounds.d || 4, bounds.h || 4);

    const frontW = (frontExt.maxU - frontExt.minU) * scale;
    const frontH = (frontExt.maxV - frontExt.minV) * scale;
    const topH = (topExt.maxV - topExt.minV) * scale;
    const sideH = (sideExt.maxV - sideExt.minV) * scale;

    const topOrigin = { x: 40 - topExt.minU * scale, y: 40 - topExt.minV * scale };
    const frontBaseY = includeTop ? (40 + topH + gap) : 40;
    const frontOrigin = { x: 40 - frontExt.minU * scale, y: frontBaseY - frontExt.minV * scale };
    const sideBaseX = includeFront ? (40 + frontW + gap) : 40;
    const sideOrigin = { x: sideBaseX - sideExt.minU * scale, y: frontBaseY - sideExt.minV * scale };

    const out = this._createHeaderAndTables([
      ['0', 7, 'CONTINUOUS'],
      ['NET_THAY', 7, 'CONTINUOUS'],
      ['NET_KHUAT', 1, 'HIDDEN'],
      ['KHUNG_TEN', 3, 'CONTINUOUS']
    ]);

    out.push('0', 'SECTION', '2', 'ENTITIES');
    const writers = this._createEntityWriters(out);
    const { addLine, addCircle, addArc, addText } = writers;

    const contentBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const expandBox = (x, y) => {
      if (x < contentBox.minX) contentBox.minX = x;
      if (y < contentBox.minY) contentBox.minY = y;
      if (x > contentBox.maxX) contentBox.maxX = x;
      if (y > contentBox.maxY) contentBox.maxY = y;
    };

    const emitArcList = (layer, arcList, origin) => {
      for (const a of arcList || []) {
        let deg1 = (a.startAngle * 180 / Math.PI) % 360;
        if (deg1 < 0) deg1 += 360;
        let deg2 = (a.endAngle * 180 / Math.PI) % 360;
        if (deg2 < 0) deg2 += 360;
        const cx = origin.x + a.cx * scale, cy = origin.y + a.cy * scale, r = a.r * scale;
        addArc(layer, cx, cy, r, deg1, deg2);
        expandBox(cx - r, cy - r); expandBox(cx + r, cy + r);
      }
    };

    const emitView = (viewData, origin, ext, label) => {
      if (!viewData) return;
      if (includeTitleBlock) {
        const lx = origin.x + ext.minU * scale;
        const ly = origin.y + ext.maxV * scale + 5;
        addText('KHUNG_TEN', label, lx, ly, 4.0);
        expandBox(lx, ly + 5);
      }
      if (includeVisible) {
        for (const line of viewData.visible || []) {
          const x1 = origin.x + line.p1.u * scale, y1 = origin.y + line.p1.v * scale;
          const x2 = origin.x + line.p2.u * scale, y2 = origin.y + line.p2.v * scale;
          addLine('NET_THAY', x1, y1, x2, y2);
          expandBox(x1, y1); expandBox(x2, y2);
        }
        for (const c of viewData.visibleCircles || []) {
          const cx = origin.x + c.cx * scale, cy = origin.y + c.cy * scale, r = c.r * scale;
          addCircle('NET_THAY', cx, cy, r);
          expandBox(cx - r, cy - r); expandBox(cx + r, cy + r);
        }
        emitArcList('NET_THAY', viewData.visibleArcs, origin);
      }
      if (includeHidden) {
        for (const line of viewData.hidden || []) {
          const x1 = origin.x + line.p1.u * scale, y1 = origin.y + line.p1.v * scale;
          const x2 = origin.x + line.p2.u * scale, y2 = origin.y + line.p2.v * scale;
          addLine('NET_KHUAT', x1, y1, x2, y2);
          expandBox(x1, y1); expandBox(x2, y2);
        }
        for (const c of viewData.hiddenCircles || []) {
          const cx = origin.x + c.cx * scale, cy = origin.y + c.cy * scale, r = c.r * scale;
          addCircle('NET_KHUAT', cx, cy, r);
          expandBox(cx - r, cy - r); expandBox(cx + r, cy + r);
        }
        emitArcList('NET_KHUAT', viewData.hiddenArcs, origin);
      }
    };

    if (includeFront) emitView(front, frontOrigin, frontExt, 'HINH CHIEU DUNG');
    if (includeTop) emitView(top, topOrigin, topExt, 'HINH CHIEU BANG');
    if (includeSide) emitView(side, sideOrigin, sideExt, 'HINH CHIEU CANH');

    if (!Number.isFinite(contentBox.minX)) {
      contentBox.minX = 40;
      contentBox.minY = 40;
      contentBox.maxX = 40 + frontW;
      contentBox.maxY = 40 + Math.max(frontH, sideH);
    }

    if (includeTitleBlock) {
      this._addDynamicTitleBlock(writers, contentBox, '3 HINH CHIEU VUONG GOC | TY LE 1:1 (MM)');
    }

    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\r\n');
  }

  /**
   * Tạo nội dung DXF 3D (3DFACE) từ Three.js BufferGeometry (1 ô = 10mm).
   * Tự động đổi hệ tọa độ Three.js (Y-up) sang AutoCAD (Z-up) và ẩn các cạnh chéo đồng phẳng.
   */
  static build3DFaceDXFString(geometry, scale = 1) {
    const pos = geometry?.attributes?.position;
    let vport3D = { cx: 0, cy: 0, cz: 0, height: 100 };
    if (pos) {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i) * scale;
        const vy = -pos.getZ(i) * scale;
        const vz = pos.getY(i) * scale;
        if (vx < minX) minX = vx;
        if (vy < minY) minY = vy;
        if (vz < minZ) minZ = vz;
        if (vx > maxX) maxX = vx;
        if (vy > maxY) maxY = vy;
        if (vz > maxZ) maxZ = vz;
      }
      if (Number.isFinite(minX)) {
        const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 10);
        vport3D = {
          cx: (minX + maxX) / 2,
          cy: (minY + maxY) / 2,
          cz: (minZ + maxZ) / 2,
          height: span * 1.4
        };
      }
    }

    const out = this._createHeaderAndTables([
      ['0', 7, 'CONTINUOUS'],
      ['KHOI_3D', 254, 'CONTINUOUS']
    ], vport3D);

    out.push('0', 'SECTION', '2', 'ENTITIES');
    const { add3DFace } = this._createEntityWriters(out);
    if (pos) {
      const idx = geometry.index;
      const getVert = (index) => [
        pos.getX(index) * scale,
        -pos.getZ(index) * scale,
        pos.getY(index) * scale
      ];

      const triangles = [];
      if (idx) {
        for (let i = 0; i + 2 < idx.count; i += 3) {
          triangles.push([getVert(idx.getX(i)), getVert(idx.getX(i + 1)), getVert(idx.getX(i + 2))]);
        }
      } else {
        for (let i = 0; i + 2 < pos.count; i += 3) {
          triangles.push([getVert(i), getVert(i + 1), getVert(i + 2)]);
        }
      }

      const keyOf = (p) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)},${Math.round(p[2] * 100)}`;
      const edgeKey = (a, b) => {
        const ka = keyOf(a);
        const kb = keyOf(b);
        return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      };
      const computeNormal = ([p1, p2, p3]) => {
        const ux = p2[0] - p1[0], uy = p2[1] - p1[1], uz = p2[2] - p1[2];
        const vx = p3[0] - p1[0], vy = p3[1] - p1[1], vz = p3[2] - p1[2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        return len > 1e-9 ? [nx / len, ny / len, nz / len] : [0, 0, 0];
      };

      const normals = triangles.map(computeNormal);
      const edgeMap = new Map();
      for (let t = 0; t < triangles.length; t++) {
        const tri = triangles[t];
        const edges = [
          edgeKey(tri[0], tri[1]),
          edgeKey(tri[1], tri[2]),
          edgeKey(tri[2], tri[0])
        ];
        for (const ek of edges) {
          let list = edgeMap.get(ek);
          if (!list) {
            list = [];
            edgeMap.set(ek, list);
          }
          list.push(t);
        }
      }

      const isCoplanarInternal = (ek, tIdx) => {
        const list = edgeMap.get(ek);
        if (!list || list.length !== 2) return false;
        const other = list[0] === tIdx ? list[1] : list[0];
        const n1 = normals[tIdx];
        const n2 = normals[other];
        const dot = n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2];
        return dot > 0.999;
      };

      const colorByNormal = ([nx, ny, nz]) => {
        if (Math.abs(nz) > 0.85) return 254; // Mặt trên / đáy: sáng nhất
        if (Math.abs(ny) > 0.85) return 252; // Mặt trước / sau: xám vừa
        if (Math.abs(nx) > 0.85) return 251; // Mặt trái / phải: xám đậm hơn
        return 253;                          // Mặt vát / mặt cong: xám bạc
      };

      for (let t = 0; t < triangles.length; t++) {
        const [p1, p2, p3] = triangles[t];
        let flags = 8; // Cạnh thứ 4 (p3 -> p3) luôn ẩn
        if (isCoplanarInternal(edgeKey(p1, p2), t)) flags |= 1;
        if (isCoplanarInternal(edgeKey(p2, p3), t)) flags |= 2;
        if (isCoplanarInternal(edgeKey(p3, p1), t)) flags |= 4;
        add3DFace('KHOI_3D', p1, p2, p3, flags, colorByNormal(normals[t]));
      }
    }

    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\r\n');
  }

  static downloadPlaneDXF(planeData, filename = 'ban_ve_2d.dxf', options = {}) {
    const dxfString = this.buildPlaneDXFString(planeData, options);
    this._triggerDownload(dxfString, filename);
  }

  static downloadMultiViewDXF(views, filename = 'ban_ve_3_hinh_chieu.dxf', options = {}) {
    const dxfString = this.buildMultiViewDXFString(views, options);
    this._triggerDownload(dxfString, filename);
  }

  static download3DFaceDXF(geometry, filename = 'khoi_3d_autocad.dxf', scale = 1) {
    const dxfString = this.build3DFaceDXFString(geometry, scale);
    this._triggerDownload(dxfString, filename);
  }
}
