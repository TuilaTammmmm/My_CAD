import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateAutoCAD2DGuide,
  generateAutoCADMultiViewGuide,
  generateAutoCAD3DGuide
} from '../src/autocad-guide-generator.js';
import { DXFExporter } from '../src/dxf-exporter.js';
import { extractCirclesAndArcsFromLines } from '../src/curve-fitter.js';
import { isAutoCADScript, parseAutoCAD2DScript } from '../src/autocad-script-runner.js';

test('generateAutoCAD2DGuide generates sequential steps and true CIRCLE/ARC commands', () => {
  const guide = generateAutoCAD2DGuide({
    visibleLines: [{ p1: { u: 0, v: 0 }, p2: { u: 60, v: 0 } }],
    hiddenLines: [],
    circles: [{ cx: 30, cy: 20, r: 10, style: 'visible' }],
    arcs: [],
    dims: [{ p1: { u: 0, v: 0 }, p2: { u: 60, v: 0 } }],
    planeName: 'MAT_DUNG_XY',
    bounds: { w: 60, h: 40, d: 40 }
  });

  assert.equal(guide.mode, '2d');
  assert.ok(guide.steps.length >= 4);
  assert.match(guide.scriptText, /_LINE 40,40 100,40/);
  assert.match(guide.scriptText, /_CIRCLE 70,60 10/);
  assert.match(guide.scriptText, /_DIMALIGNED/);
});

test('generateAutoCADMultiViewGuide respects selected views and includes CIRCLE', () => {
  const guide = generateAutoCADMultiViewGuide({
    front: { visible: [{ p1: { u: 0, v: 0 }, p2: { u: 50, v: 0 } }], visibleCircles: [{ cx: 25, cy: 15, r: 8 }], hidden: [] },
    top: { visible: [], hidden: [] },
    side: { visible: [], hidden: [] },
    bounds: { w: 50, h: 30, d: 20 }
  }, {
    includeSetup: true,
    includeFront: true,
    includeTop: false,
    includeSide: false,
    includeVisible: true,
    includeHidden: false,
    includeTitleBlock: false
  });

  assert.ok(guide.steps.some((s) => s.id === 'front'));
  assert.ok(!guide.steps.some((s) => s.id === 'top'));
  assert.match(guide.scriptText, /_CIRCLE 65,55 8/);
});

test('generateAutoCAD3DGuide emits BOX, CYLINDER + SUBTRACT, and FILLETEDGE steps', () => {
  const guide = generateAutoCAD3DGuide({
    bounds: { w: 60, h: 40, d: 30 },
    operations: [
      { type: 'baseBox', w: 60, h: 40, d: 30 },
      { type: 'holeOp', op: 'cut', center: { x: 30, y: 40, z: 15 }, normal: { x: 0, y: 1, z: 0 }, radius: 10, depth: 0, isThrough: true },
      { type: 'filletOp', radius: 5, edgeStart: { x: 0, y: 40, z: 0 }, edgeEnd: { x: 60, y: 40, z: 0 } }
    ]
  });

  assert.equal(guide.mode, '3d');
  assert.match(guide.scriptText, /_BOX 0,-30,0 60,0,40/);
  assert.match(guide.scriptText, /_CYLINDER 30,-15,40 10 _A/);
  assert.match(guide.scriptText, /_SUBTRACT/);
  assert.match(guide.scriptText, /_FILLETEDGE _R 5/);
});

test('DXFExporter.buildMultiViewDXFString emits native CIRCLE and ARC entities', () => {
  const dxf = DXFExporter.buildMultiViewDXFString({
    front: {
      visible: [{ p1: { u: 0, v: 0 }, p2: { u: 60, v: 0 } }],
      visibleCircles: [{ cx: 30, cy: 20, r: 10 }],
      visibleArcs: [{ cx: 10, cy: 10, r: 5, startAngle: 0, endAngle: Math.PI / 2 }],
      hidden: []
    },
    top: { visible: [], hidden: [] },
    side: { visible: [], hidden: [] },
    bounds: { w: 60, h: 40, d: 30 }
  }, { includeTop: false, includeSide: false, includeTitleBlock: false });

  assert.match(dxf, /\bCIRCLE\b/);
  assert.match(dxf, /\bARC\b/);
});

test('generateAutoCAD3DGuide falls back to Top/Front profiles and B-Rep cylinders when operations history is empty', () => {
  const guide = generateAutoCAD3DGuide({
    bounds: { w: 152, h: 62, d: 72 },
    operations: [],
    projections: {
      top: {
        visible: [{ p1: { u: 0, v: 0 }, p2: { u: 152, v: 0 } }],
        visibleCircles: [{ cx: 20, cy: 36, r: 10 }],
        visibleArcs: []
      },
      front: {
        visible: [{ p1: { u: 0, v: 0 }, p2: { u: 152, v: 0 } }],
        visibleCircles: [{ cx: 76, cy: 25, r: 18 }],
        visibleArcs: []
      }
    }
  });

  assert.ok(guide.steps.some((s) => s.id === 'profile-top'));
  assert.ok(guide.steps.some((s) => s.id === 'profile-front'));
  assert.match(guide.scriptText, /_CIRCLE 20,36 10/);
  assert.match(guide.scriptText, /_UCS _X 90/);
});

test('extractCirclesAndArcsFromLines collapses segmented circle into 1 CIRCLE', () => {
  const segs = [];
  const N = 24;
  const cx = 50, cy = 30, r = 10;
  for (let i = 0; i < N; i++) {
    const a1 = (i / N) * Math.PI * 2;
    const a2 = ((i + 1) / N) * Math.PI * 2;
    segs.push({
      p1: { u: Number((cx + r * Math.cos(a1)).toFixed(3)), v: Number((cy + r * Math.sin(a1)).toFixed(3)) },
      p2: { u: Number((cx + r * Math.cos(a2)).toFixed(3)), v: Number((cy + r * Math.sin(a2)).toFixed(3)) }
    });
  }
  const res = extractCirclesAndArcsFromLines(segs);
  assert.equal(res.lines.length, 0);
  assert.equal(res.circles.length, 1);
  assert.ok(Math.abs(res.circles[0].cx - cx) < 0.05);
  assert.ok(Math.abs(res.circles[0].cy - cy) < 0.05);
  assert.ok(Math.abs(res.circles[0].r - r) < 0.05);
});

test('isAutoCADScript distinguishes AutoCAD SCR from JS CAD Script', () => {
  assert.equal(isAutoCADScript('const a = hop(60,40,50);\nreturn a;'), false);
  assert.equal(isAutoCADScript('_LINE 0,0 60,0 \n_CIRCLE 30,20 10'), true);
  assert.equal(isAutoCADScript('_BOX 0,-40,0 60,0,30\n_CYLINDER 30,-20,30 8 _A 30,-20,0\n_SUBTRACT'), true);
});

test('parseAutoCAD2DScript parses LINE, CIRCLE, ARC, and hidden layer into 2D elements', () => {
  const scr = `
    OSMODE 0
    _-LAYER _S NET_THAY
    _LINE 40,40 100,40
    _CIRCLE 70,60 10
    _ARC _C 50,50 60,50 50,60
    _-LAYER _S NET_KHUAT
    _LINE 40,80 100,80
  `;
  const parsed = parseAutoCAD2DScript(scr);
  assert.equal(parsed.elements.length, 4);
  assert.equal(parsed.elements[0].type, 'line');
  assert.equal(parsed.elements[0].style, 'visible');
  assert.equal(parsed.elements[1].type, 'circle');
  assert.equal(parsed.elements[1].r, 10);
  assert.equal(parsed.elements[2].type, 'arc');
  assert.equal(parsed.elements[3].style, 'hidden');
});
