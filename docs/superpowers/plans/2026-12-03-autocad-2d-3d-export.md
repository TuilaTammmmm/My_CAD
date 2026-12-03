# AutoCAD 2D & 3D Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 3D sidebar's `Nhập OBJ` / `Xuất OBJ` buttons with separate AutoCAD 2D (`.DXF` orthographic projections) and AutoCAD 3D (editable `.STEP` solid with `.DXF` `3DFACE` fallback) exports, and upgrade the 2D sidebar's `Xuất DXF` button to inspect the 2D plane and prompt the user for which elements to export.

**Architecture:** Pure DXF string builders live in `src/dxf-exporter.js` so they can be unit-tested in Node without a DOM. A dedicated `src/autocad-3d-exporter.js` handles OpenCascade/replicad `.STEP` export (preserving true analytical circles/cylinders as editable `3DSOLID` in AutoCAD) with automatic `.DXF` `3DFACE` fallback for mesh-only brushes. A lightweight modal controller (`src/autocad-export-modal.js`) renders dynamic checklists for both 2D-plane DXF export and 3D-to-2D orthographic DXF export.

**Tech Stack:** Vanilla ES Modules, Vite, Three.js (`BufferGeometry`), `replicad` (OpenCascade WASM `blobSTEP()`), AutoCAD R12 ASCII DXF (`AC1009`, `$INSUNITS = 4` mm), Node built-in test runner (`node --test`).

## Global Constraints

- Unified scale across all AutoCAD 2D and 3D exports: `1 grid unit = 10 mm` (`$INSUNITS = 4`, millimeters).
- 3D AutoCAD export must prioritize `.STEP` (`.stp`) from `_replicadShape` so circles/cylinders remain true analytical geometry and import into AutoCAD (`IMPORT`) as editable `3DSOLID`; fall back to `.DXF` (`3DFACE`) only when `_replicadShape` is absent, and notify the user.
- 2D AutoCAD export must inspect what is currently on the 2D plane (or available 3D projections) and present a checklist modal before downloading `.DXF`.
- Replace `Nhập OBJ` and `Xuất OBJ` in `#acc-3d-file` (`index.html`) with `Xuất AutoCAD 2D` and `Xuất AutoCAD 3D`.

## Review Focus

- **Empty 2D plane or all checkboxes unchecked:** Confirm button must be disabled or guard against exporting an empty DXF without crashing.
- **Mesh-only 3D brush (no `_replicadShape`, e.g., after `cutSlant` / `cutCorner3D`):** `exportAutoCAD3D` must not crash calling `.blobSTEP()` on `undefined`; it must cleanly fall back to `3DFACE` DXF and return `{ format: 'dxf', fallback: true }`.
- **Indexed vs non-indexed `BufferGeometry` in `build3DFaceDXFString`:** Both `geom.index !== null` and `geom.index === null` must emit valid 3-vertex `3DFACE` entities (with 4th vertex `13/23/33` equal to 3rd vertex, as required by AutoCAD R12 DXF).
- **2D elements with `style: 'hidden'` on circles/arcs:** Filtering `includeHidden: false` must exclude hidden circles and hidden arcs as well as hidden lines, while `includeCircles: false` excludes all circles/arcs.
- **Scale accuracy in `.STEP`:** `brush._replicadShape` must be cloned before `.scale(10)` so the live 3D viewport mesh/B-Rep is never mutated.

---

### Task 1: Pure DXF Builders (2D Filtered, 2D Multi-View, and 3D `3DFACE`)

**Files:**
- Modify: `src/dxf-exporter.js:1-161`
- Test: `tests/dxf-exporter.test.js` (create)

**Interfaces:**
- Consumes: `planeData = { visibleLines, hiddenLines, circles, arcs, dims, planeName, bounds }`, `views = { front, top, side, bounds }`, `geometry` (Three.js `BufferGeometry`-like `{ attributes: { position }, index }`).
- Produces:
  - `DXFExporter.buildPlaneDXFString(planeData, options?) -> string` where `options = { includeVisible = true, includeHidden = true, includeCircles = true, includeDims = true, includeTitleBlock = true }`
  - `DXFExporter.buildMultiViewDXFString(views, options?) -> string` where `options = { includeFront = true, includeTop = true, includeSide = true, includeVisible = true, includeHidden = true, includeTitleBlock = true }`
  - `DXFExporter.build3DFaceDXFString(geometry, scale = 10) -> string`
  - `DXFExporter.downloadPlaneDXF(planeData, filename, options?)`
  - `DXFExporter.downloadMultiViewDXF(views, filename, options?)`
  - `DXFExporter.download3DFaceDXF(geometry, filename, scale = 10)`

- [ ] **Step 1: Write the failing tests in `tests/dxf-exporter.test.js`**

```js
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
  assert.doesNotMatch(onlyVisible, /\r\nNET_KHUAT\r\n0\r\n/);
  assert.doesNotMatch(onlyVisible, /\r\nCIRCLE\r\n/);
  assert.doesNotMatch(onlyVisible, /\r\nARC\r\n/);
  assert.doesNotMatch(onlyVisible, /3D BLOCK CAD/);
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/dxf-exporter.test.js`
Expected: FAIL with `DXFExporter.buildPlaneDXFString is not a function`

- [ ] **Step 3: Implement `buildPlaneDXFString`, `buildMultiViewDXFString`, `build3DFaceDXFString`, and download wrappers in `src/dxf-exporter.js`**

Refactor `DXFExporter` to share a helper `_triggerDownload(dxfString, filename)` and `_createHeaderAndTables(layers)`.
In `buildPlaneDXFString`, add `KICH_THUOC` layer (color 2 / yellow) for `dims`, filter each entity group by `options`, and only emit `KHUNG_TEN` border/title block when `includeTitleBlock` is true.
In `buildMultiViewDXFString`, arrange `front` (top-left), `top` (below `front`), and `side` (right of `front`) with a 20mm gap, scaling all coordinates by `10`.
In `build3DFaceDXFString`, iterate triangles from `geometry.index` or `position` directly, writing AutoCAD R12 `3DFACE` entities (with vertex 4 = vertex 3) scaled by `scale`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/dxf-exporter.test.js`
Expected: PASS (3/3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/dxf-exporter.js tests/dxf-exporter.test.js
git commit -m "feat: add filtered 2D, multi-view, and 3DFACE DXF builders"
```

---

### Task 2: AutoCAD 3D Exporter (`.STEP` Primary + `.DXF` 3D Fallback)

**Files:**
- Create: `src/autocad-3d-exporter.js`
- Test: `tests/autocad-3d-exporter.test.js` (create)

**Interfaces:**
- Consumes: `brush` (Three.js `Brush` with optional `_replicadShape` and `geometry`), `filenameBase: string`, `deps?: { downloadBlob?, download3DFaceDXF? }` (for testability).
- Produces: `exportAutoCAD3D(brush, filenameBase = 'autocad_3d_model', deps?) -> Promise<{ format: 'step' | 'dxf', filename: string, fallback: boolean }>`

- [ ] **Step 1: Write the failing tests in `tests/autocad-3d-exporter.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { exportAutoCAD3D } from '../src/autocad-3d-exporter.js';

test('exportAutoCAD3D clones _replicadShape, scales by 10, and exports .stp when B-Rep exists', async () => {
  let scaledBy = null;
  let downloadedName = null;
  const fakeShape = {
    clone() {
      return {
        scale(factor) {
          scaledBy = factor;
          return this;
        },
        blobSTEP() {
          return new Blob(['ISO-10303-21;']);
        }
      };
    }
  };

  const res = await exportAutoCAD3D(
    { _replicadShape: fakeShape, geometry: {} },
    'part_6x4x4',
    {
      downloadBlob: (_blob, name) => { downloadedName = name; },
      download3DFaceDXF: () => { throw new Error('should not fallback'); }
    }
  );

  assert.equal(scaledBy, 10);
  assert.equal(downloadedName, 'part_6x4x4.stp');
  assert.deepEqual(res, { format: 'step', filename: 'part_6x4x4.stp', fallback: false });
});

test('exportAutoCAD3D falls back to 3DFACE .dxf at 10x scale when _replicadShape is missing', async () => {
  let dxfArgs = null;
  const fakeGeom = { attributes: { position: { count: 0 } } };

  const res = await exportAutoCAD3D(
    { geometry: fakeGeom },
    'mesh_only',
    {
      downloadBlob: () => { throw new Error('should not export STEP'); },
      download3DFaceDXF: (geom, name, scale) => { dxfArgs = { geom, name, scale }; }
    }
  );

  assert.equal(dxfArgs.name, 'mesh_only_3d.dxf');
  assert.equal(dxfArgs.scale, 10);
  assert.deepEqual(res, { format: 'dxf', filename: 'mesh_only_3d.dxf', fallback: true });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/autocad-3d-exporter.test.js`
Expected: FAIL with module not found

- [ ] **Step 3: Implement `exportAutoCAD3D` in `src/autocad-3d-exporter.js`**

Check `brush?._replicadShape || brush?.userData?.replicadShape`. If present, clone it, call `.scale(10)`, await/resolve `.blobSTEP()`, and download `${filenameBase}.stp`. If missing or if `blobSTEP()` throws, fall back to `DXFExporter.download3DFaceDXF(brush.geometry, `${filenameBase}_3d.dxf`, 10)` and return `{ format: 'dxf', filename: `${filenameBase}_3d.dxf`, fallback: true }`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/autocad-3d-exporter.test.js`
Expected: PASS (2/2 tests)

- [ ] **Step 5: Commit**

```bash
git add src/autocad-3d-exporter.js tests/autocad-3d-exporter.test.js
git commit -m "feat: add AutoCAD 3D STEP exporter with 3DFACE DXF fallback"
```

---

### Task 3: 2D Plane Inspection, Filtered DXF Export & Pre-Export Checklist Modal

**Files:**
- Modify: `src/cad2d-editor.js:3436-3473`
- Create: `src/autocad-export-modal.js`
- Modify: `src/style.css` (append modal checklist styles if needed)

**Interfaces:**
- Consumes: `DXFExporter.downloadPlaneDXF` (Task 1), `#modal-backdrop` in `index.html`.
- Produces:
  - `cad2dEditor.getExportSummary() -> { visibleCount, hiddenCount, circleArcCount, dimCount }`
  - `cad2dEditor.exportDXF(options?)`
  - `openAutoCADExportModal({ mode: '2d' | '3d-to-2d', summary, onConfirm })`

- [ ] **Step 1: Add `getExportSummary()` and update `exportDXF(options)` in `src/cad2d-editor.js:3436-3473`**

`getExportSummary()` counts `visibleLines` (`type === 'line' && style !== 'hidden'`), `hiddenLines` (`type === 'line' && style === 'hidden'`), `circleArcCount` (`circle` + `arc`), and `dimCount` (`dim`, `dim-radial`, `dim-angle`, `label`).
`exportDXF(options = {})` collects `dims` (including `dim`, `dim-radial`, `dim-angle`, `label`) and passes `options` through to `DXFExporter.downloadPlaneDXF`.

- [ ] **Step 2: Create `src/autocad-export-modal.js`**

Implement `openAutoCADExportModal({ mode, summary, onConfirm })`:
- Creates/reuses a clean modal `#autocad-export-modal` over `#modal-backdrop`.
- In `'2d'` mode: renders checkboxes for `Nét thấy (${summary.visibleCount})`, `Nét khuất (${summary.hiddenCount})`, `Đường tròn / Cung tròn (${summary.circleArcCount})`, `Kích thước (${summary.dimCount})`, `Khung tên A4` — disabling checkboxes whose count is `0` (except `Khung tên A4`), and disabling the confirm button if no geometry/title block is selected.
- In `'3d-to-2d'` mode: renders checkboxes for views (`Hình chiếu đứng`, `Hình chiếu bằng`, `Hình chiếu cạnh`) and layers (`Nét thấy`, `Nét khuất`, `Khung tên A4`), disabling confirm if no view is selected.
- Calls `onConfirm(selectedOptions)` and closes the modal.

- [ ] **Step 3: Verify build**

Run: `npm run build`
Expected: Vite build succeeds with 0 errors.

- [ ] **Step 4: Commit**

```bash
git add src/cad2d-editor.js src/autocad-export-modal.js src/style.css
git commit -m "feat: add 2D plane inspection and pre-export AutoCAD checklist modal"
```

---

### Task 4: Replace OBJ UI with AutoCAD 2D & 3D Buttons and Wire Everything in `index.html` & `src/main.js`

**Files:**
- Modify: `index.html:190-235`
- Modify: `src/main.js:1-15, 557-670, 999-1003`

**Interfaces:**
- Consumes: `DXFExporter.downloadMultiViewDXF` (Task 1), `exportAutoCAD3D` (Task 2), `openAutoCADExportModal` & `cad2dEditor.getExportSummary` (Task 3).
- Produces: Wired UI buttons `#btn-export-autocad-2d`, `#btn-export-autocad-3d`, and upgraded `#btn-2d-export-dxf`.

- [ ] **Step 1: Update `index.html:190-235`**

In `#acc-3d-file`, update the accordion label/title if appropriate (`Khối phôi & AutoCAD`) and replace `btn-import-obj`, `btn-export-obj`, and `input-import-obj` with:
- `#btn-export-autocad-2d` ("Xuất AutoCAD 2D")
- `#btn-export-autocad-3d` ("Xuất AutoCAD 3D")

- [ ] **Step 2: Update `src/main.js`**

- Remove unused `OBJLoader`, `mergeGeometries`, `exportToOBJ` imports and the `btn-export-obj` / `btn-import-obj` event listeners (lines 557-660).
- Import `DXFExporter` from `./dxf-exporter.js`, `exportAutoCAD3D` from `./autocad-3d-exporter.js`, and `openAutoCADExportModal` from `./autocad-export-modal.js`.
- Wire `#btn-export-autocad-2d`: compute `projectionEngine.generateProjections(currentBrush, { w: W, h: H, d: D })`, open `openAutoCADExportModal({ mode: '3d-to-2d', summary, onConfirm })`, and call `DXFExporter.downloadMultiViewDXF(proj, `autocad_2d_${W}x${H}x${D}.dxf`, opts)`.
- Wire `#btn-export-autocad-3d`: call `await exportAutoCAD3D(currentBrush, `autocad_3d_${W}x${H}x${D}`)`; if `res.fallback` is true, inform the user via `alert` that the model has no B-Rep solid and was exported as 3D `.DXF` (`3DFACE`); otherwise inform them `.stp` was exported (ready for AutoCAD `IMPORT` as editable `3DSOLID`).
- Update `#btn-2d-export-dxf`: call `cad2dEditor.getExportSummary()`, open `openAutoCADExportModal({ mode: '2d', summary, onConfirm })`, and call `cad2dEditor.exportDXF(opts)`.

- [ ] **Step 3: Run all unit tests and production build**

Run:
- `node --test tests/*.test.js`
- `npm run build`
Expected: All tests PASS and `vite build` succeeds cleanly.

- [ ] **Step 4: Commit**

```bash
git add index.html src/main.js
git commit -m "feat: replace OBJ import/export with separate AutoCAD 2D and 3D exports"
```
