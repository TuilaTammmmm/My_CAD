/**
 * Sinh hướng dẫn từng bước và mã lệnh Script (.SCR) cho AutoCAD
 * từ dữ liệu bản vẽ 2D, 3 hình chiếu vuông góc, hoặc lịch sử dựng khối 3D.
 */

const fmt = (n) => Number(Number(n || 0).toFixed(3));
const pt2 = (x, y) => `${fmt(x)},${fmt(y)}`;
const pt3 = (x, y, z) => `${fmt(x)},${fmt(y)},${fmt(z)}`;

function toAcad3D(p) {
  return [fmt(p.x), fmt(-p.z), fmt(p.y)];
}

/**
 * Sinh hướng dẫn & Script AutoCAD 2D từ mặt phẳng 2D hiện tại
 */
export function generateAutoCAD2DGuide(planeData, options = {}) {
  const {
    visibleLines = [],
    hiddenLines = [],
    circles = [],
    arcs = [],
    dims = [],
    planeName = 'MAT_VE_2D',
    bounds = { w: 60, h: 40, d: 40 }
  } = planeData || {};

  const {
    includeSetup = true,
    includeVisible = true,
    includeHidden = true,
    includeCircles = true,
    includeDims = true,
    includeTitleBlock = true
  } = options;

  const originX = 40;
  const originY = 40;
  const steps = [];

  if (includeSetup) {
    const setupLines = [
      'OSMODE 0',
      '_-UNITS 2 2 1 2 0 N',
      '_-LAYER _M NET_THAY _C 7 NET_THAY _L CONTINUOUS NET_THAY ',
      '_-LAYER _M NET_KHUAT _C 1 NET_KHUAT _L HIDDEN NET_KHUAT ',
      '_-LAYER _M KICH_THUOC _C 2 KICH_THUOC _L CONTINUOUS KICH_THUOC ',
      '_-LAYER _M KHUNG_TEN _C 3 KHUNG_TEN _L CONTINUOUS KHUNG_TEN '
    ];
    steps.push({
      id: 'setup',
      title: 'Thiết lập đơn vị (mm) & tạo các Layer chuẩn',
      command: 'UNITS / LAYER',
      toolPath: 'Home → Layers → Layer Properties',
      description: 'Tắt bắt điểm tạm (OSMODE 0) để lệnh chạy chính xác tọa độ, đặt đơn vị Milimet và tạo 4 lớp nét: NET_THAY, NET_KHUAT, KICH_THUOC, KHUNG_TEN.',
      code: setupLines.join('\n')
    });
  }

  const visCircles = circles.filter((c) => c.style !== 'hidden');
  const hidCircles = circles.filter((c) => c.style === 'hidden');
  const visArcs = arcs.filter((a) => a.style !== 'hidden');
  const hidArcs = arcs.filter((a) => a.style === 'hidden');

  if (includeVisible && (visibleLines.length > 0 || (includeCircles && (visCircles.length > 0 || visArcs.length > 0)))) {
    const linesCode = ['_-LAYER _S NET_THAY '];
    for (const l of visibleLines) {
      linesCode.push(`_LINE ${pt2(originX + l.p1.u, originY + l.p1.v)} ${pt2(originX + l.p2.u, originY + l.p2.v)} `);
    }
    if (includeCircles) {
      for (const c of visCircles) {
        linesCode.push(`_CIRCLE ${pt2(originX + c.cx, originY + c.cy)} ${fmt(c.r)}`);
      }
      for (const a of visArcs) {
        const sx = originX + a.cx + a.r * Math.cos(a.startAngle);
        const sy = originY + a.cy + a.r * Math.sin(a.startAngle);
        const ex = originX + a.cx + a.r * Math.cos(a.endAngle);
        const ey = originY + a.cy + a.r * Math.sin(a.endAngle);
        linesCode.push(`_ARC _C ${pt2(originX + a.cx, originY + a.cy)} ${pt2(sx, sy)} ${pt2(ex, ey)}`);
      }
    }
    steps.push({
      id: 'visible',
      title: `Vẽ nét thấy (${visibleLines.length} đoạn, ${includeCircles ? visCircles.length : 0} tròn, ${includeCircles ? visArcs.length : 0} cung)`,
      command: 'LINE / CIRCLE / ARC',
      toolPath: 'Home → Draw → Line / Circle / Arc',
      description: 'Chuyển sang layer NET_THAY và vẽ lần lượt các đoạn thẳng, đường tròn thật (CIRCLE) và cung tròn thật (ARC).',
      code: linesCode.join('\n')
    });
  }

  if (includeHidden && (hiddenLines.length > 0 || (includeCircles && (hidCircles.length > 0 || hidArcs.length > 0)))) {
    const hidCode = ['_-LAYER _S NET_KHUAT '];
    for (const l of hiddenLines) {
      hidCode.push(`_LINE ${pt2(originX + l.p1.u, originY + l.p1.v)} ${pt2(originX + l.p2.u, originY + l.p2.v)} `);
    }
    if (includeCircles) {
      for (const c of hidCircles) {
        hidCode.push(`_CIRCLE ${pt2(originX + c.cx, originY + c.cy)} ${fmt(c.r)}`);
      }
      for (const a of hidArcs) {
        const sx = originX + a.cx + a.r * Math.cos(a.startAngle);
        const sy = originY + a.cy + a.r * Math.sin(a.startAngle);
        const ex = originX + a.cx + a.r * Math.cos(a.endAngle);
        const ey = originY + a.cy + a.r * Math.sin(a.endAngle);
        hidCode.push(`_ARC _C ${pt2(originX + a.cx, originY + a.cy)} ${pt2(sx, sy)} ${pt2(ex, ey)}`);
      }
    }
    steps.push({
      id: 'hidden',
      title: `Vẽ nét khuất (${hiddenLines.length} đoạn, ${includeCircles ? hidCircles.length + hidArcs.length : 0} đường cong)`,
      command: 'LINE / CIRCLE (Layer NET_KHUAT)',
      toolPath: 'Home → Draw → Line (Layer nét đứt HIDDEN)',
      description: 'Chuyển sang layer NET_KHUAT để vẽ các cạnh bị che khuất bằng nét đứt.',
      code: hidCode.join('\n')
    });
  }

  if (includeDims && dims.length > 0) {
    const dimCode = ['_-LAYER _S KICH_THUOC '];
    for (const d of dims) {
      if (d.p1 && d.p2) {
        const x1 = originX + d.p1.u;
        const y1 = originY + d.p1.v;
        const x2 = originX + d.p2.u;
        const y2 = originY + d.p2.v;
        const tx = d.textPos ? originX + d.textPos.u : (x1 + x2) / 2;
        const ty = d.textPos ? originY + d.textPos.v : (y1 + y2) / 2 + 6;
        dimCode.push(`_DIMALIGNED ${pt2(x1, y1)} ${pt2(x2, y2)} ${pt2(tx, ty)}`);
      }
    }
    steps.push({
      id: 'dims',
      title: `Ghi kích thước kỹ thuật (${dims.length} kích thước)`,
      command: 'DIMALIGNED / DIMLINEAR',
      toolPath: 'Annotate → Dimensions → Linear / Aligned',
      description: 'Chuyển sang layer KICH_THUOC và ghi các kích thước đo được trên bản vẽ.',
      code: dimCode.join('\n')
    });
  }

  if (includeTitleBlock) {
    const w = bounds.w || 60;
    const h = bounds.h || 40;
    const tbCode = [
      '_-LAYER _S KHUNG_TEN ',
      `_RECTANG ${pt2(15, 10)} ${pt2(Math.max(312, originX + w + 25), Math.max(220, originY + h + 30))}`,
      `_TEXT ${pt2(22, 16)} 3.5 0 BAN VE 2D: ${planeName.toUpperCase()} | TY LE 1:1 (MM)`
    ];
    steps.push({
      id: 'titleblock',
      title: 'Vẽ khung bản vẽ & khung tên A4',
      command: 'RECTANG / TEXT',
      toolPath: 'Home → Draw → Rectangle & Annotation → Text',
      description: 'Bao khung bản vẽ và ghi tiêu đề mặt phẳng, tỉ lệ 1:1 (mm).',
      code: tbCode.join('\n')
    });
  }

  const endCode = ['_ZOOM _E', 'OSMODE 4133'];
  if (steps.length > 0) {
    steps.push({
      id: 'finish',
      title: 'Phóng toàn màn hình & bật lại bắt điểm',
      command: 'ZOOM E / OSMODE',
      toolPath: 'Navigation Bar → Zoom Extents',
      description: 'Thu phóng vừa toàn bộ bản vẽ và khôi phục chế độ bắt điểm (OSNAP) mặc định.',
      code: endCode.join('\n')
    });
  }

  return {
    mode: '2d',
    steps,
    scriptText: steps.map((s) => `; --- ${s.title} ---\n${s.code}`).join('\n\n')
  };
}

/**
 * Sinh hướng dẫn & Script AutoCAD 2D cho bộ 3 hình chiếu vuông góc từ khối 3D
 */
export function generateAutoCADMultiViewGuide(views, options = {}) {
  const {
    front = { visible: [], hidden: [] },
    top = { visible: [], hidden: [] },
    side = { visible: [], hidden: [] },
    bounds = { w: 60, h: 40, d: 40 }
  } = views || {};

  const {
    includeSetup = true,
    includeFront = true,
    includeTop = true,
    includeSide = true,
    includeVisible = true,
    includeHidden = true,
    includeTitleBlock = true
  } = options;

  const gap = 25;
  const frontW = bounds.w || 60;
  const frontH = bounds.h || 40;
  const topH = bounds.d || 40;

  const topOrigin = { x: 40, y: 40 };
  const frontOrigin = { x: 40, y: includeTop ? (40 + topH + gap) : 40 };
  const sideOrigin = { x: includeFront ? (40 + frontW + gap) : 40, y: frontOrigin.y };

  const steps = [];

  if (includeSetup) {
    steps.push({
      id: 'setup',
      title: 'Thiết lập đơn vị (mm) & Layer hình chiếu',
      command: 'UNITS / LAYER',
      toolPath: 'Home → Layers → Layer Properties',
      description: 'Tạo sẵn 3 layer: NET_THAY (trắng, nét liền), NET_KHUAT (đỏ, nét đứt HIDDEN), KHUNG_TEN (xanh lá).',
      code: [
        'OSMODE 0',
        '_-UNITS 2 2 1 2 0 N',
        '_-LAYER _M NET_THAY _C 7 NET_THAY _L CONTINUOUS NET_THAY ',
        '_-LAYER _M NET_KHUAT _C 1 NET_KHUAT _L HIDDEN NET_KHUAT ',
        '_-LAYER _M KHUNG_TEN _C 3 KHUNG_TEN _L CONTINUOUS KHUNG_TEN '
      ].join('\n')
    });
  }

  const buildViewCode = (viewData, origin, label) => {
    const code = [];
    if (includeTitleBlock) {
      code.push('_-LAYER _S KHUNG_TEN ');
      code.push(`_TEXT ${pt2(origin.x, origin.y - 7)} 3.5 0 ${label}`);
    }
    if (includeVisible) {
      code.push('_-LAYER _S NET_THAY ');
      for (const l of viewData.visible || []) {
        code.push(`_LINE ${pt2(origin.x + l.p1.u, origin.y + l.p1.v)} ${pt2(origin.x + l.p2.u, origin.y + l.p2.v)} `);
      }
      for (const c of viewData.visibleCircles || []) {
        code.push(`_CIRCLE ${pt2(origin.x + c.cx, origin.y + c.cy)} ${fmt(c.r)}`);
      }
      for (const a of viewData.visibleArcs || []) {
        const sx = origin.x + a.cx + a.r * Math.cos(a.startAngle);
        const sy = origin.y + a.cy + a.r * Math.sin(a.startAngle);
        const ex = origin.x + a.cx + a.r * Math.cos(a.endAngle);
        const ey = origin.y + a.cy + a.r * Math.sin(a.endAngle);
        code.push(`_ARC _C ${pt2(origin.x + a.cx, origin.y + a.cy)} ${pt2(sx, sy)} ${pt2(ex, ey)}`);
      }
    }
    if (includeHidden) {
      const hasHidden = (viewData.hidden?.length || 0) + (viewData.hiddenCircles?.length || 0) + (viewData.hiddenArcs?.length || 0) > 0;
      if (hasHidden) {
        code.push('_-LAYER _S NET_KHUAT ');
        for (const l of viewData.hidden || []) {
          code.push(`_LINE ${pt2(origin.x + l.p1.u, origin.y + l.p1.v)} ${pt2(origin.x + l.p2.u, origin.y + l.p2.v)} `);
        }
        for (const c of viewData.hiddenCircles || []) {
          code.push(`_CIRCLE ${pt2(origin.x + c.cx, origin.y + c.cy)} ${fmt(c.r)}`);
        }
        for (const a of viewData.hiddenArcs || []) {
          const sx = origin.x + a.cx + a.r * Math.cos(a.startAngle);
          const sy = origin.y + a.cy + a.r * Math.sin(a.startAngle);
          const ex = origin.x + a.cx + a.r * Math.cos(a.endAngle);
          const ey = origin.y + a.cy + a.r * Math.sin(a.endAngle);
          code.push(`_ARC _C ${pt2(origin.x + a.cx, origin.y + a.cy)} ${pt2(sx, sy)} ${pt2(ex, ey)}`);
        }
      }
    }
    return code.join('\n');
  };

  if (includeFront) {
    steps.push({
      id: 'front',
      title: 'Vẽ Hình chiếu đứng (Front View)',
      command: 'LINE / CIRCLE / ARC',
      toolPath: 'Home → Draw → Line / Circle / Arc',
      description: 'Vẽ hình chiếu đứng tại góc trên bên trái theo đúng kích thước W×H.',
      code: buildViewCode(front, frontOrigin, 'HINH CHIEU DUNG')
    });
  }
  if (includeTop) {
    steps.push({
      id: 'top',
      title: 'Vẽ Hình chiếu bằng (Top View)',
      command: 'LINE / CIRCLE / ARC',
      toolPath: 'Home → Draw → Line / Circle / Arc',
      description: 'Gióng thẳng hàng xuống dưới hình chiếu đứng để vẽ hình chiếu bằng (W×D).',
      code: buildViewCode(top, topOrigin, 'HINH CHIEU BANG')
    });
  }
  if (includeSide) {
    steps.push({
      id: 'side',
      title: 'Vẽ Hình chiếu cạnh (Right View)',
      command: 'LINE / CIRCLE / ARC',
      toolPath: 'Home → Draw → Line / Circle / Arc',
      description: 'Gióng ngang sang phải hình chiếu đứng để vẽ hình chiếu cạnh (D×H).',
      code: buildViewCode(side, sideOrigin, 'HINH CHIEU CANH')
    });
  }

  if (steps.length > 0) {
    steps.push({
      id: 'finish',
      title: 'Phóng toàn màn hình & khôi phục OSNAP',
      command: 'ZOOM E',
      toolPath: 'View → Zoom → Extents',
      description: 'Hiển thị trọn vẹn cả 3 hình chiếu và bật lại chế độ bắt điểm.',
      code: '_ZOOM _E\nOSMODE 4133'
    });
  }

  return {
    mode: '3d-to-2d',
    steps,
    scriptText: steps.map((s) => `; --- ${s.title} ---\n${s.code}`).join('\n\n')
  };
}

function circleFrom3Points3D(p1, p2, p3) {
  const ax = p1[0], ay = p1[1], az = p1[2];
  const bx = p2[0], by = p2[1], bz = p2[2];
  const cx = p3[0], cy = p3[1], cz = p3[2];
  const ab = [bx - ax, by - ay, bz - az];
  const ac = [cx - ax, cy - ay, cz - az];
  const ab2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  const ac2 = ac[0] * ac[0] + ac[1] * ac[1] + ac[2] * ac[2];
  const cross = [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0]
  ];
  const denom = 2 * (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]);
  if (denom < 1e-8) return null;
  const acCross = [
    cross[1] * ab[2] - cross[2] * ab[1],
    cross[2] * ab[0] - cross[0] * ab[2],
    cross[0] * ab[1] - cross[1] * ab[0]
  ];
  const abCross = [
    ac[1] * cross[2] - ac[2] * cross[1],
    ac[2] * cross[0] - ac[0] * cross[2],
    ac[0] * cross[1] - ac[1] * cross[0]
  ];
  const center = [
    ax + (acCross[0] * ac2 + abCross[0] * ab2) / denom,
    ay + (acCross[1] * ac2 + abCross[1] * ab2) / denom,
    az + (acCross[2] * ac2 + abCross[2] * ab2) / denom
  ];
  const r = Math.hypot(center[0] - ax, center[1] - ay, center[2] - az);
  const nLen = Math.hypot(cross[0], cross[1], cross[2]) || 1;
  const axis = [cross[0] / nLen, cross[1] / nLen, cross[2] / nLen];
  return { center, r, axis };
}

/**
 * Phân tích các mặt trụ tròn (CYLINDER) trực tiếp từ khối B-Rep OpenCASCADE
 * để sinh lệnh _CYLINDER + _SUBTRACT / _UNION chính xác cho cả file tải từ thư viện.
 */
export function extractBRep3DFeatures(replicadShape) {
  if (!replicadShape || typeof replicadShape.faces !== 'object') return [];
  const cylinders = [];
  try {
    for (const face of replicadShape.faces) {
      if (face.geomType !== 'CYLINDER') continue;
      const circleEdge = face.edges?.find((e) => e.geomType === 'CIRCLE');
      if (!circleEdge) continue;
      const p0 = circleEdge.pointAt(0);
      const p1 = circleEdge.pointAt(1 / 3);
      const p2 = circleEdge.pointAt(2 / 3);
      const fit = circleFrom3Points3D(p0, p1, p2);
      if (!fit || !Number.isFinite(fit.r) || fit.r < 0.05) continue;

      const bb = face.boundingBox?.bounds;
      if (!bb) continue;
      const spanX = bb[1][0] - bb[0][0];
      const spanY = bb[1][1] - bb[0][1];
      const spanZ = bb[1][2] - bb[0][2];

      // Xác định hướng trục chính và chiều cao mặt trụ
      const ax = Math.abs(fit.axis[0]), ay = Math.abs(fit.axis[1]), az = Math.abs(fit.axis[2]);
      let height = spanY;
      let baseCenter = [...fit.center];
      let axisDir = [...fit.axis];

      if (ay >= ax && ay >= az) {
        height = Math.max(0.5, spanY);
        baseCenter[1] = bb[0][1];
        axisDir = [0, 1, 0];
      } else if (ax >= ay && ax >= az) {
        height = Math.max(0.5, spanX);
        baseCenter[0] = bb[0][0];
        axisDir = [1, 0, 0];
      } else {
        height = Math.max(0.5, spanZ);
        baseCenter[2] = bb[0][2];
        axisDir = [0, 0, 1];
      }

      // Kiểm tra mặt lõm (lỗ khoan) hay mặt lồi (trụ đắp)
      let isHole = false;
      try {
        const midPt = face.center;
        const n = face.normalAt(midPt);
        const toCenter = [
          fit.center[0] - midPt[0],
          fit.center[1] - midPt[1],
          fit.center[2] - midPt[2]
        ];
        const dot = n[0] * toCenter[0] + n[1] * toCenter[1] + n[2] * toCenter[2];
        isHole = dot > 0;
      } catch {}

      const key = `${fmt(baseCenter[0])}_${fmt(baseCenter[1])}_${fmt(baseCenter[2])}_${fmt(fit.r)}_${isHole ? 'H' : 'B'}`;
      if (!cylinders.some((c) => c.key === key)) {
        cylinders.push({
          key,
          center: { x: baseCenter[0], y: baseCenter[1], z: baseCenter[2] },
          axis: { x: axisDir[0], y: axisDir[1], z: axisDir[2] },
          radius: fit.r,
          height,
          isHole
        });
      }
    }
  } catch (err) {
    console.warn('extractBRep3DFeatures error:', err);
  }
  return cylinders;
}

/**
 * Sinh hướng dẫn & Script AutoCAD 3D (tạo 3DSOLID thật) từ lịch sử thao tác dựng hình
 * hoặc phân tích trực tiếp từ khối B-Rep & 3 hình chiếu khi mở từ Thư viện/STEP.
 */
export function generateAutoCAD3DGuide({
  bounds = { w: 60, h: 40, d: 40 },
  operations = [],
  replicadShape = null,
  projections = null,
  options = {}
} = {}) {
  const {
    includeSetup = true,
    includeBaseBox = true,
    includeOperations = true,
    includeVisualStyle = true
  } = options;

  const w = bounds.w || 60;
  const h = bounds.h || 40;
  const d = bounds.d || 40;
  const steps = [];

  if (includeSetup) {
    steps.push({
      id: 'setup3d',
      title: 'Thiết lập không gian 3D & đơn vị (mm)',
      command: 'UNITS / -VIEW / VSCURRENT',
      toolPath: 'Workspace Switching → 3D Modeling',
      description: 'Chuyển sang giao diện 3D Modeling, chọn góc nhìn Isometric (SW Isometric), bật chế độ hiển thị khối đặc Realistic/Shaded.',
      code: [
        'OSMODE 0',
        '_-UNITS 2 2 1 2 0 N',
        '_-VIEW _SWISO',
        '_VSCURRENT _R'
      ].join('\n')
    });
  }

  const realOps = operations.filter((op) => op && op.type !== 'baseBox');
  const baseOp = operations.find((op) => op?.type === 'baseBox');
  const bw = baseOp?.w ?? w;
  const bh = baseOp?.h ?? h;
  const bd = baseOp?.d ?? d;

  // Nếu có lịch sử thao tác dựng hình trực tiếp
  if (realOps.length > 0) {
    if (includeBaseBox) {
      steps.push({
        id: 'basebox',
        title: `Tạo phôi hình hộp cơ sở (${fmt(bw)} × ${fmt(bd)} × ${fmt(bh)} mm)`,
        command: 'BOX',
        toolPath: 'Solid → Primitive → Box',
        description: `Dùng lệnh BOX vẽ khối chữ nhật từ gốc (0, -${fmt(bd)}, 0) đến (${fmt(bw)}, 0, ${fmt(bh)}) theo hệ trục Z-up của AutoCAD.`,
        code: `_BOX ${pt3(0, -bd, 0)} ${pt3(bw, 0, bh)}`
      });
    }

    if (includeOperations) {
      let opIdx = 1;
      for (const op of realOps) {
        if (op.type === 'boxOp') {
          const pMin = toAcad3D({ x: op.minX, y: op.minY, z: op.maxZ });
          const pMax = toAcad3D({ x: op.maxX, y: op.maxY, z: op.minZ });
          const boolCmd = op.op === 'add' ? '_UNION' : '_SUBTRACT';
          const verb = op.op === 'add' ? 'Gộp thêm khối hộp (UNION)' : 'Cắt bỏ khối hộp (SUBTRACT)';
          steps.push({
            id: `op-${opIdx++}`,
            title: `${verb}`,
            command: `BOX + ${op.op === 'add' ? 'UNION' : 'SUBTRACT'}`,
            toolPath: `Solid → Boolean → ${op.op === 'add' ? 'Union' : 'Subtract'}`,
            description: `Tạo khối hộp phụ từ (${pMin.join(', ')}) đến (${pMax.join(', ')}), sau đó chọn phôi chính và dùng lệnh ${boolCmd.slice(1)}.`,
            code: [
              `_BOX ${pMin.join(',')} ${pMax.join(',')}`,
              op.op === 'add'
                ? '_UNION _ALL '
                : '; Chọn khối phôi gốc trước, Enter, rồi chọn khối hộp vừa tạo để trừ:\n_SUBTRACT'
            ].join('\n')
          });
        } else if (op.type === 'holeOp') {
          const cAcad = toAcad3D(op.center);
          const n = op.normal || { x: 0, y: 1, z: 0 };
          const nAcad = [fmt(n.x), fmt(-n.z), fmt(n.y)];
          const len = op.isThrough ? Math.max(bw, bh, bd) * 2 : (op.depth || 10);
          const isAdd = op.op === 'add';
          const axisEnd = [
            fmt(cAcad[0] + (isAdd ? 1 : -1) * nAcad[0] * len),
            fmt(cAcad[1] + (isAdd ? 1 : -1) * nAcad[1] * len),
            fmt(cAcad[2] + (isAdd ? 1 : -1) * nAcad[2] * len)
          ];
          steps.push({
            id: `op-${opIdx++}`,
            title: `${isAdd ? 'Đắp trụ tròn' : 'Khoan lỗ tròn'} R=${fmt(op.radius)} (Ø${fmt(op.radius * 2)})`,
            command: `CYLINDER + ${isAdd ? 'UNION' : 'SUBTRACT'}`,
            toolPath: `Solid → Primitive → Cylinder → ${isAdd ? 'Union' : 'Subtract'}`,
            description: `Dùng lệnh CYLINDER với tùy chọn Axis endpoint (_A) để tạo hình trụ tròn thật tâm (${cAcad.join(', ')}), bán kính R=${fmt(op.radius)} mm, rồi ${isAdd ? 'UNION' : 'SUBTRACT'} với khối chính.`,
            code: [
              `_CYLINDER ${cAcad.join(',')} ${fmt(op.radius)} _A ${axisEnd.join(',')}`,
              isAdd
                ? '_UNION _ALL '
                : '; Chọn khối phôi gốc, Enter, rồi chọn hình trụ vừa tạo:\n_SUBTRACT'
            ].join('\n')
          });
        } else if (op.type === 'filletOp') {
          const mid = toAcad3D({
            x: (op.edgeStart.x + op.edgeEnd.x) / 2,
            y: (op.edgeStart.y + op.edgeEnd.y) / 2,
            z: (op.edgeStart.z + op.edgeEnd.z) / 2
          });
          steps.push({
            id: `op-${opIdx++}`,
            title: `Bo tròn cạnh R=${fmt(op.radius)} mm`,
            command: 'FILLETEDGE',
            toolPath: 'Solid → Solid Editing → Fillet Edge',
            description: `Gọi lệnh FILLETEDGE, nhập bán kính _R = ${fmt(op.radius)} rồi click vào cạnh gần tọa độ (${mid.join(', ')}).`,
            code: `_FILLETEDGE _R ${fmt(op.radius)} ${mid.join(',')} `
          });
        } else if (op.type === 'slantOp' || op.type === 'plane3PtOp' || op.type === 'cornerOp' || op.type === 'corner3DOp') {
          steps.push({
            id: `op-${opIdx++}`,
            title: 'Cắt vát nghiêng mặt phẳng (SLICE / CHAMFEREDGE)',
            command: 'SLICE',
            toolPath: 'Home → Solid Editing → Slice (3points)',
            description: 'Dùng lệnh SLICE → chọn khối → chọn chế độ 3points (3 điểm trên mặt vát) và giữ lại phần khối cần thiết.',
            code: '; Chọn khối cần vát, chọn 3 điểm trên mặt cắt:\n_SLICE _L  _3'
          });
        } else if (op.type === 'vGrooveOp') {
          steps.push({
            id: `op-${opIdx++}`,
            title: 'Cắt rãnh chữ V (PLINE + EXTRUDE + SUBTRACT)',
            command: 'PLINE / EXTRUDE / SUBTRACT',
            toolPath: 'Home → Draw → Polyline → Extrude → Subtract',
            description: 'Vẽ tiết diện tam giác khép kín bằng PLINE trên mặt phẳng tương ứng, dùng EXTRUDE kéo xuyên chiều dày rồi SUBTRACT khỏi phôi.',
            code: `; Mặt phẳng ${op.planeType}: vẽ tam giác đỉnh (${fmt(op.apex?.u)}, ${fmt(op.apex?.v)}) -> (${fmt(op.base1?.u)}, ${fmt(op.base1?.v)}) -> (${fmt(op.base2?.u)}, ${fmt(op.base2?.v)})\n_PLINE ${fmt(op.apex?.u)},${fmt(op.apex?.v)} ${fmt(op.base1?.u)},${fmt(op.base1?.v)} ${fmt(op.base2?.u)},${fmt(op.base2?.v)} _C\n_EXTRUDE _L  ${fmt(Math.abs((op.depthMax ?? 0) - (op.depthMin ?? 0)))}\n_SUBTRACT`
          });
        }
      }
    }
  } else {
    // Khối được mở từ Thư viện chung / STEP / Script: phân tích trực tiếp B-Rep & hình chiếu
    if (includeBaseBox) {
      steps.push({
        id: 'base-frame',
        title: `Tạo phôi hộp cơ sở (${fmt(w)} × ${fmt(d)} × ${fmt(h)} mm)`,
        command: 'BOX',
        toolPath: 'Solid → Primitive → Box',
        description: `Tạo phôi hộp kích thước Dài ${fmt(w)} mm × Rộng ${fmt(d)} mm × Cao ${fmt(h)} mm theo hệ trục Z-up của AutoCAD.`,
        code: `_BOX ${pt3(0, -d, 0)} ${pt3(w, 0, h)}`
      });
    }

    if (includeOperations) {
      const brepCylinders = extractBRep3DFeatures(replicadShape);
      if (brepCylinders.length > 0) {
        const cylCode = [];
        for (const cyl of brepCylinders) {
          const cAcad = toAcad3D(cyl.center);
          const aAcad = [fmt(cyl.axis.x), fmt(-cyl.axis.z), fmt(cyl.axis.y)];
          const endPt = [
            fmt(cAcad[0] + aAcad[0] * cyl.height),
            fmt(cAcad[1] + aAcad[1] * cyl.height),
            fmt(cAcad[2] + aAcad[2] * cyl.height)
          ];
          cylCode.push(
            `; ${cyl.isHole ? 'Lỗ khoan' : 'Trụ/Vòm'} R=${fmt(cyl.radius)} (Ø${fmt(cyl.radius * 2)}), dài ${fmt(cyl.height)}`,
            `_CYLINDER ${cAcad.join(',')} ${fmt(cyl.radius)} _A ${endPt.join(',')}`,
            cyl.isHole ? '_SUBTRACT' : '_UNION'
          );
        }
        steps.push({
          id: 'brep-cylinders',
          title: `Cắt / Đắp ${brepCylinders.length} trụ tròn chuẩn B-Rep (CYLINDER)`,
          command: 'CYLINDER + SUBTRACT / UNION',
          toolPath: 'Solid → Primitive → Cylinder → Subtract / Union',
          description: 'Các hình trụ và lỗ tròn được trích xuất chính xác từ mô hình B-Rep.',
          code: cylCode.join('\n')
        });
      } else {
        // Fallback từ hình chiếu Top/Front khi khối chỉ có lưới mesh (tạo các lỗ/vòm _CYLINDER + _SUBTRACT)
        const cylFallback = [];
        for (const c of projections?.top?.visibleCircles || []) {
          cylFallback.push(
            `; Lỗ đứng từ Top View: tâm (${fmt(c.cx)}, ${fmt(c.cy)}), R=${fmt(c.r)}`,
            `_CYLINDER ${pt3(c.cx, c.cy - d, 0)} ${fmt(c.r)} _A ${pt3(c.cx, c.cy - d, h)}`,
            '_SUBTRACT'
          );
        }
        for (const c of projections?.front?.visibleCircles || []) {
          cylFallback.push(
            `; Lỗ ngang từ Front View: tâm (${fmt(c.cx)}, ${fmt(c.cy)}), R=${fmt(c.r)}`,
            `_CYLINDER ${pt3(c.cx, 0, c.cy)} ${fmt(c.r)} _A ${pt3(c.cx, -d, c.cy)}`,
            '_SUBTRACT'
          );
        }
        if (cylFallback.length > 0) {
          steps.push({
            id: 'mesh-cylinders',
            title: `Khoan các lỗ tròn phát hiện từ hình chiếu (CYLINDER + SUBTRACT)`,
            command: 'CYLINDER + SUBTRACT',
            toolPath: 'Solid → Primitive → Cylinder → Subtract',
            description: 'Tạo các trụ tròn xuyên suốt theo lỗ tròn nhìn thấy trên hình chiếu và trừ khỏi phôi hộp.',
            code: cylFallback.join('\n')
          });
        }
      }

      const emitProfileCode = (viewData, planeSetupCmd) => {
        const lines = [planeSetupCmd];
        for (const l of viewData?.visible || []) {
          lines.push(`_LINE ${pt2(l.p1.u, l.p1.v)} ${pt2(l.p2.u, l.p2.v)} `);
        }
        for (const c of viewData?.visibleCircles || []) {
          lines.push(`_CIRCLE ${pt2(c.cx, c.cy)} ${fmt(c.r)}`);
        }
        for (const a of viewData?.visibleArcs || []) {
          const sx = a.cx + a.r * Math.cos(a.startAngle);
          const sy = a.cy + a.r * Math.sin(a.startAngle);
          const ex = a.cx + a.r * Math.cos(a.endAngle);
          const ey = a.cy + a.r * Math.sin(a.endAngle);
          lines.push(`_ARC _C ${pt2(a.cx, a.cy)} ${pt2(sx, sy)} ${pt2(ex, ey)}`);
        }
        lines.push('_UCS _W');
        return lines.join('\n');
      };

      if (projections?.top && ((projections.top.visible?.length || 0) + (projections.top.visibleCircles?.length || 0) + (projections.top.visibleArcs?.length || 0) > 0)) {
        steps.push({
          id: 'profile-top',
          title: `Biên dạng mặt bằng (Top View) để PRESSPULL / EXTRUDE`,
          command: 'LINE / CIRCLE / ARC + PRESSPULL',
          toolPath: 'Home → Draw → Line/Circle/Arc → Solid → Presspull',
          description: 'Vẽ biên dạng hình chiếu bằng trên mặt phẳng XY (Z=0) để cắt gọt thêm phần đế/rãnh nếu cần.',
          code: emitProfileCode(projections.top, '_UCS _W')
        });
      }

      if (projections?.front && ((projections.front.visible?.length || 0) + (projections.front.visibleCircles?.length || 0) + (projections.front.visibleArcs?.length || 0) > 0)) {
        steps.push({
          id: 'profile-front',
          title: `Biên dạng mặt đứng (Front View) trên mặt XZ`,
          command: 'UCS _X 90 + LINE / CIRCLE / ARC + EXTRUDE',
          toolPath: 'Coordinates → Rotate X 90° → Draw → Extrude',
          description: 'Xoay hệ trục UCS quanh trục X 90° để vẽ biên dạng mặt đứng (vòm cung, vát xiên).',
          code: emitProfileCode(projections.front, '_UCS _W\n_UCS _X 90')
        });
      }
    }
  }

  if (includeVisualStyle) {
    steps.push({
      id: 'finish3d',
      title: 'Hoàn tất & căn giữa khối 3D',
      command: 'ZOOM E / OSMODE',
      toolPath: 'Navigation Bar → Zoom Extents',
      description: 'Thu phóng toàn bộ khối 3DSOLID và bật lại bắt điểm OSNAP.',
      code: '_ZOOM _E\nOSMODE 4133'
    });
  }

  return {
    mode: '3d',
    steps,
    scriptText: steps.map((s) => `; --- ${s.title} ---\n${s.code}`).join('\n\n')
  };
}
