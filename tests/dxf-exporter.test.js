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

test('build3DFaceDXFString emits 3DFACE entities for indexed and non-indexed geometry at 10x scale', () => {
  const nonIndexed = {
    index: null,
    attributes: {
      position: {
        count: 3,
        getX: (i) => [0, 1, 0][i],
        getY: (i) => [0, 0, 1][i],
        getZ: (i) => [0, 0, 0][i]
      }
    }
  };
  const dxf1 = DXFExporter.build3DFaceDXFString(nonIndexed, 10);
  assert.match(dxf1, /3DFACE/);
  assert.match(dxf1, /10\.000/);

  const indexed = {
    index: { count: 3, getX: (i) => i },
    attributes: nonIndexed.attributes
  };
  const dxf2 = DXFExporter.build3DFaceDXFString(indexed, 10);
  assert.match(dxf2, /3DFACE/);
});
