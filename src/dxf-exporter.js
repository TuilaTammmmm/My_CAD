/**
 * DXFExporter
 * Xuất bản vẽ 2D và lưới 3D sang định dạng chuẩn AutoCAD (.DXF)
 * Tương thích AutoCAD 2007 - 2025+, SolidWorks, LibreCAD
 */
export class DXFExporter {
  static _createHeaderAndTables(layers) {
    const out = [];
    out.push('0', 'SECTION', '2', 'HEADER');
    out.push('9', '$ACADVER', '1', 'AC1009'); // AutoCAD R12 standard
    out.push('9', '$INSUNITS', '70', '4');    // Millimeters
    out.push('0', 'ENDSEC');

    out.push('0', 'SECTION', '2', 'TABLES');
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

    const add3DFace = (layer, p1, p2, p3) => {
      out.push(
        '0', '3DFACE',
        '8', layer,
        '10', p1[0].toFixed(3), '20', p1[1].toFixed(3), '30', p1[2].toFixed(3),
        '11', p2[0].toFixed(3), '21', p2[1].toFixed(3), '31', p2[2].toFixed(3),
        '12', p3[0].toFixed(3), '22', p3[1].toFixed(3), '32', p3[2].toFixed(3),
        '13', p3[0].toFixed(3), '23', p3[1].toFixed(3), '33', p3[2].toFixed(3)
      );
    };

    return { addLine, addCircle, addArc, addText, add3DFace };
  }

  static _addA4TitleBlock({ addLine, addText }, subtitle) {
    const paperW = 297, paperH = 210;
    addLine('KHUNG_TEN', 0, 0, paperW, 0);
    addLine('KHUNG_TEN', paperW, 0, paperW, paperH);
    addLine('KHUNG_TEN', paperW, paperH, 0, paperH);
    addLine('KHUNG_TEN', 0, paperH, 0, 0);

    const marginL = 20, marginR = 292, marginB = 5, marginT = 205;
    addLine('KHUNG_TEN', marginL, marginB, marginR, marginB);
    addLine('KHUNG_TEN', marginR, marginB, marginR, marginT);
    addLine('KHUNG_TEN', marginR, marginT, marginL, marginT);
    addLine('KHUNG_TEN', marginL, marginT, marginL, marginB);

    const tbW = 140, tbH = 30;
    const tbX = marginR - tbW, tbY = marginB;
    addLine('KHUNG_TEN', tbX, tbY, tbX, tbY + tbH);
    addLine('KHUNG_TEN', tbX, tbY + tbH, marginR, tbY + tbH);
    addLine('KHUNG_TEN', tbX, tbY + 15, marginR, tbY + 15);
    addText('KHUNG_TEN', '3D BLOCK CAD - BAN VE 2D MAT PHANG', tbX + 5, tbY + 18, 4.0);
    addText('KHUNG_TEN', subtitle, tbX + 5, tbY + 5, 3.0);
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

    const scale = 10; // 1 đơn vị grid = 10mm
    const originX = 50;
    const originY = 50;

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

    if (includeTitleBlock) {
      addText('KHUNG_TEN', `BAN VE 2D: ${planeName.toUpperCase()}`, originX, originY + (h + 1) * scale + 6, 4.5);
    }

    if (includeVisible) {
      for (const line of visibleLines) {
        addLine('NET_THAY', originX + line.p1.u * scale, originY + line.p1.v * scale, originX + line.p2.u * scale, originY + line.p2.v * scale);
      }
    }

    if (includeHidden) {
      for (const line of hiddenLines) {
        addLine('NET_KHUAT', originX + line.p1.u * scale, originY + line.p1.v * scale, originX + line.p2.u * scale, originY + line.p2.v * scale);
      }
    }

    if (includeCircles) {
      for (const c of circles) {
        const isHidden = c.style === 'hidden';
        if (isHidden && !includeHidden) continue;
        if (!isHidden && !includeVisible) continue;
        addCircle(isHidden ? 'NET_KHUAT' : 'NET_THAY', originX + c.cx * scale, originY + c.cy * scale, c.r * scale);
      }

      for (const a of arcs) {
        const isHidden = a.style === 'hidden';
        if (isHidden && !includeHidden) continue;
        if (!isHidden && !includeVisible) continue;
        let deg1 = (a.startAngle * 180 / Math.PI) % 360;
        if (deg1 < 0) deg1 += 360;
        let deg2 = (a.endAngle * 180 / Math.PI) % 360;
        if (deg2 < 0) deg2 += 360;
        addArc(isHidden ? 'NET_KHUAT' : 'NET_THAY', originX + a.cx * scale, originY + a.cy * scale, a.r * scale, deg1, deg2);
      }
    }

    if (includeDims) {
      for (const d of dims) {
        if (d.p1 && d.p2) {
          addLine('KICH_THUOC', originX + d.p1.u * scale, originY + d.p1.v * scale, originX + d.p2.u * scale, originY + d.p2.v * scale);
        }
        if (d.label) {
          const tx = d.textPos ? d.textPos.u : (d.p1 && d.p2 ? (d.p1.u + d.p2.u) / 2 : 0);
          const ty = d.textPos ? d.textPos.v : (d.p1 && d.p2 ? (d.p1.v + d.p2.v) / 2 : 0);
          addText('KICH_THUOC', d.label, originX + tx * scale, originY + ty * scale + 2, 3.0);
        }
      }
    }

    if (includeTitleBlock) {
      this._addA4TitleBlock(writers, `MAT VE: ${planeName.toUpperCase()} | TY LE 1:1`);
    }

    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\r\n');
  }

  /**
   * Tạo nội dung DXF cho bộ 3 hình chiếu vuông góc từ mô hình 3D (1 ô = 10mm).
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

    const scale = 10;
    const gap = 25;
    const wMm = (bounds.w || 6) * scale;
    const hMm = (bounds.h || 4) * scale;
    const dMm = (bounds.d || 4) * scale;

    const frontOrigin = { x: 40, y: 40 + dMm + gap };
    const topOrigin = { x: 40, y: 40 };
    const sideOrigin = { x: 40 + wMm + gap, y: frontOrigin.y };

    const out = this._createHeaderAndTables([
      ['0', 7, 'CONTINUOUS'],
      ['NET_THAY', 7, 'CONTINUOUS'],
      ['NET_KHUAT', 1, 'HIDDEN'],
      ['KHUNG_TEN', 3, 'CONTINUOUS']
    ]);

    out.push('0', 'SECTION', '2', 'ENTITIES');
    const writers = this._createEntityWriters(out);
    const { addLine, addText } = writers;

    const emitView = (viewData, origin, label, labelYOffset) => {
      if (!viewData) return;
      if (includeTitleBlock) {
        addText('KHUNG_TEN', label, origin.x, origin.y + labelYOffset + 4, 4.0);
      }
      if (includeVisible) {
        for (const line of viewData.visible || []) {
          addLine('NET_THAY', origin.x + line.p1.u * scale, origin.y + line.p1.v * scale, origin.x + line.p2.u * scale, origin.y + line.p2.v * scale);
        }
      }
      if (includeHidden) {
        for (const line of viewData.hidden || []) {
          addLine('NET_KHUAT', origin.x + line.p1.u * scale, origin.y + line.p1.v * scale, origin.x + line.p2.u * scale, origin.y + line.p2.v * scale);
        }
      }
    };

    if (includeFront) emitView(front, frontOrigin, 'HINH CHIEU DUNG', hMm);
    if (includeTop) emitView(top, topOrigin, 'HINH CHIEU BANG', dMm);
    if (includeSide) emitView(side, sideOrigin, 'HINH CHIEU CANH', hMm);

    if (includeTitleBlock) {
      this._addA4TitleBlock(writers, '3 HINH CHIEU VUONG GOC | TY LE 1:1');
    }

    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\r\n');
  }

  /**
   * Tạo nội dung DXF 3D (3DFACE) từ Three.js BufferGeometry (1 ô = 10mm).
   */
  static build3DFaceDXFString(geometry, scale = 10) {
    const out = this._createHeaderAndTables([
      ['0', 7, 'CONTINUOUS'],
      ['KHOI_3D', 7, 'CONTINUOUS']
    ]);

    out.push('0', 'SECTION', '2', 'ENTITIES');
    const { add3DFace } = this._createEntityWriters(out);

    const pos = geometry?.attributes?.position;
    if (pos) {
      const idx = geometry.index;
      const getVert = (index) => [
        pos.getX(index) * scale,
        pos.getY(index) * scale,
        pos.getZ(index) * scale
      ];

      if (idx) {
        for (let i = 0; i + 2 < idx.count; i += 3) {
          add3DFace('KHOI_3D', getVert(idx.getX(i)), getVert(idx.getX(i + 1)), getVert(idx.getX(i + 2)));
        }
      } else {
        for (let i = 0; i + 2 < pos.count; i += 3) {
          add3DFace('KHOI_3D', getVert(i), getVert(i + 1), getVert(i + 2));
        }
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

  static download3DFaceDXF(geometry, filename = 'khoi_3d_autocad.dxf', scale = 10) {
    const dxfString = this.build3DFaceDXFString(geometry, scale);
    this._triggerDownload(dxfString, filename);
  }
}
