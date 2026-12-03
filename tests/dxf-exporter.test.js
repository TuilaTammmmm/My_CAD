import test from 'node:test';
import assert from 'node:assert/strict';
import { DXFExporter } from '../src/dxf-exporter.js';

test('buildPlaneDXFString filters hidden lines, circles, dims, and title block', () => {
  const planeData = {
    visibleLines: [{ p1: { u: 0, v: 0 }, p2: { u: 6, v: 0 } }],
    hiddenLines: [{ p1: { u: 1, v: 1 }, p2: { u: 5, v: 1 } }],
    circles: [
      { cx: 3, cy: 2, r: 1, style: 'visible' },
      { cx: 4, cy: 2, r: 0.5, style: 'hidden' }
    ],
    arcs: [{ cx: 0, cy: 0, r: 1, startAngle: 0, endAngle: Math.PI / 2, style: 'hidden' }],
    dims: [{ p1: { u: 0, v: -0.5 }, p2: { u: 6, v: -0.5 }, label: '60' }],
    planeName: 'MAT_DUNG',
    bounds: { w: 6, h: 4, d: 4 }
  };

  const onlyVisible = DXFExporter.buildPlaneDXFString(planeData, {
    includeVisible: true,
    includeHidden: false,
    includeCircles: false,
    includeDims: false,
    includeTitleBlock: false
  });

  assert.match(onlyVisible, /NET_THAY/);
  assert.doesNotMatch(onlyVisible, /\r\n0\r\nLINE\r\n8\r\nNET_KHUAT/);
  assert.doesNotMatch(onlyVisible, /\r\nCIRCLE\r\n/);
  assert.doesNotMatch(onlyVisible, /\r\nARC\r\n/);
  assert.doesNotMatch(onlyVisible, /3D BLOCK CAD/);
  assert.doesNotMatch(onlyVisible, /\r\n8\r\nKICH_THUOC/);

  const withDims = DXFExporter.buildPlaneDXFString(planeData, {
    includeVisible: false,
    includeHidden: false,
    includeCircles: false,
    includeDims: true,
    includeTitleBlock: false
  });
  assert.match(withDims, /KICH_THUOC/);
  assert.match(withDims, /60/);
});

test('buildMultiViewDXFString lays out selected orthographic views at 10mm scale', () => {
  const line = { p1: { u: 0, v: 0 }, p2: { u: 2, v: 0 } };
  const views = {
    front: { visible: [line], hidden: [] },
    top: { visible: [line], hidden: [line] },
    side: { visible: [], hidden: [] },
    bounds: { w: 6, h: 4, d: 4 }
  };

  const dxf = DXFExporter.buildMultiViewDXFString(views, {
    includeFront: true,
    includeTop: true,
    includeSide: false,
    includeVisible: true,
    includeHidden: false,
    includeTitleBlock: true
  });

  assert.match(dxf, /HINH CHIEU DUNG/);
  assert.match(dxf, /HINH CHIEU BANG/);
  assert.doesNotMatch(dxf, /HINH CHIEU CANH/);
  assert.doesNotMatch(dxf, /\r\n0\r\nLINE\r\n8\r\nNET_KHUAT/);
});

test('build3DFaceDXFString emits 3DFACE entities for indexed and non-indexed geometry at 1:1 scale and color 9', () => {
  const nonIndexed = {
    index: null,
    attributes: {
      position: {
        count: 3,
        getX: (i) => [0, 10, 0][i],
        getY: (i) => [0, 0, 10][i],
        getZ: (i) => [0, 0, 0][i]
      }
    }
  };
  const dxf1 = DXFExporter.build3DFaceDXFString(nonIndexed, 1);
  assert.match(dxf1, /3DFACE/);
  assert.match(dxf1, /10\.000/);
  assert.match(dxf1, /KHOI_3D\r\n70\r\n0\r\n62\r\n254\r\n/);

  const indexed = {
    index: { count: 3, getX: (i) => i },
    attributes: nonIndexed.attributes
  };
  const dxf2 = DXFExporter.build3DFaceDXFString(indexed, 1);
  assert.match(dxf2, /3DFACE/);
});

test('buildMultiViewDXFString auto-expands frame around large 400x300x200 models', () => {
  const views = {
    front: { visible: [{ p1: { u: 0, v: 0 }, p2: { u: 400, v: 300 } }], hidden: [] },
    top: { visible: [{ p1: { u: 0, v: 0 }, p2: { u: 400, v: 200 } }], hidden: [] },
    side: { visible: [{ p1: { u: 0, v: 0 }, p2: { u: 200, v: 300 } }], hidden: [] },
    bounds: { w: 400, h: 300, d: 200 }
  };

  const dxf = DXFExporter.buildMultiViewDXFString(views, {
    includeFront: true,
    includeTop: true,
    includeSide: true,
    includeVisible: true,
    includeHidden: true,
    includeTitleBlock: true
  });

  // Total width ~ 400 + 200 + 15 = 615mm; frame must exceed 615mm (not stuck at 297mm)
  const xs = [...dxf.matchAll(/\r\n10\r\n(-?\d+\.\d+)\r\n/g)].map((m) => Number(m[1]));
  const x1s = [...dxf.matchAll(/\r\n11\r\n(-?\d+\.\d+)\r\n/g)].map((m) => Number(m[1]));
  const maxX = Math.max(...xs, ...x1s);
  assert.ok(maxX > 615, `Expected frame maxX > 615, got ${maxX}`);
});

test('build3DFaceDXFString converts Y-up to Z-up and hides coplanar diagonal edge', () => {
  // Coplanar quad in XZ plane (Three.js Y=0, Z=0..20, X=0..10) -> AutoCAD Z=0, Y=0..-20, X=0..10
  const coords = [
    [0, 0, 0], [10, 0, 0], [10, 0, 20],
    [0, 0, 0], [10, 0, 20], [0, 0, 20]
  ];
  const quad = {
    index: null,
    attributes: {
      position: {
        count: 6,
        getX: (i) => coords[i][0],
        getY: (i) => coords[i][1],
        getZ: (i) => coords[i][2]
      }
    }
  };

  const dxf = DXFExporter.build3DFaceDXFString(quad, 1);
  // Z=20 in Three.js becomes Y=-20.000 in AutoCAD
  assert.match(dxf, /-20\.000/);
  // Shared diagonal edge (0,0,0)-(10,0,20) must set invisible flag bit (70 != 8)
  const flags = [...dxf.matchAll(/\r\n70\r\n(\d+)\r\n/g)].map((m) => Number(m[1]));
  assert.ok(flags.some((f) => f > 8), `Expected hidden coplanar edge flag > 8, got ${flags}`);
});
