import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Brush } from 'three-bvh-csg';
import { CadEngine } from './cad-engine.js';
import { GridOverlay } from './grid-overlay.js';
import { CutterPreview } from './preview.js';
import { InteractivePicker } from './picker.js';
import { DXFExporter } from './dxf-exporter.js';
import { exportAutoCAD3D } from './autocad-3d-exporter.js';
import { openAutoCADExportPage } from './autocad-export-page.js';
import { ProjectionEngine } from './projection-engine.js';
import { CAD2DEditor } from './cad2d-editor.js';
import { InspectionTool } from './measure-tool.js';
import { executeCadScript, rotateBrushAroundY, CAD_SCRIPT_PRESETS } from './cad-script.js';
import { isAutoCADScript, isAutoCAD3DScript, parseAutoCAD2DScript, executeAutoCAD3DScript } from './autocad-script-runner.js';
import { initOCCT, replicadToBrush } from './occt-kernel.js';
import { saveProjectState, loadProjectState } from './storage.js';
import { captureViewportThumbnail, parseLibraryTagFromUrl } from './cloud-library.js';
import { initCloudLibraryUI } from './cloud-library-ui.js';
import { setRenderCallback, requestRender } from './render-scheduler.js';
import { inject } from '@vercel/analytics';
import { injectSpeedInsights } from '@vercel/speed-insights';

inject();
injectSpeedInsights();
// --- INITIALIZE THREE.JS ---
const container = document.getElementById('viewport-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0f0f0f);

let W = 6, H = 4, D = 4;

const aspect = container.clientWidth / container.clientHeight;
let frustumSize = Math.max(12, Math.max(W, H, D) * 1.8);
const camera = new THREE.OrthographicCamera(
  -frustumSize * aspect / 2, frustumSize * aspect / 2,
  frustumSize / 2, -frustumSize / 2,
  0.1, 5000
);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.mouseButtons = {
  LEFT: THREE.MOUSE.ROTATE,
  MIDDLE: THREE.MOUSE.DOLLY,
  RIGHT: THREE.MOUSE.PAN
};

// Lights - Đổ bóng phân 3 tầng kỹ thuật (Technical 3-Tier Isometric Shading)
// Mặt Trên (Top: ~93% sáng) - Mặt Đứng (Front: ~77% sáng vừa) - Mặt Cạnh (Side: ~52% bóng đổ)
const ambLight = new THREE.AmbientLight(0xffffff, 0.35);
scene.add(ambLight);

// Nguồn sáng từ đỉnh: Rọi sáng Mặt Trên
const topLight = new THREE.DirectionalLight(0xffffff, 0.60);
topLight.position.set(0, 60, 15);
scene.add(topLight);

// Nguồn sáng phía trước: Rọi sáng Mặt Đứng
const frontLight = new THREE.DirectionalLight(0xe2e8f0, 0.38);
frontLight.position.set(-10, 15, 55);
scene.add(frontLight);

// Nguồn sáng phụ bên cạnh: Đổ bóng kỹ thuật Mặt Cạnh
const sideLight = new THREE.DirectionalLight(0x94a3b8, 0.18);
sideLight.position.set(50, 10, -5);
scene.add(sideLight);

// --- MODULES & STATE ---
const cad = new CadEngine();
const projectionEngine = new ProjectionEngine(cad);
const gridOverlay = new GridOverlay(scene);
const preview = new CutterPreview(scene);
const inspectionTool = new InspectionTool(scene, camera, renderer, controls, cad, {
  onToggleGridSquares: () => toggleGridSquaresUI()
});

let currentBrush = null;
let currentEdges = null;
const modelGroup = new THREE.Group();
scene.add(modelGroup);

// History (Undo / Redo)
let history = [];
let historyIndex = -1;

function clearHistory() {
  for (const item of history) {
    if (item && item.geometry) {
      item.geometry.dispose();
    }
  }
  history = [];
  historyIndex = -1;
  updateHistoryButtons();
}

function disposeEdges(edges) {
  if (!edges) return;
  if (edges.geometry) edges.geometry.dispose();
}

function saveHistory(brush) {
  // Giải phóng các trạng thái redo bị loại bỏ
  for (let i = historyIndex + 1; i < history.length; i++) {
    if (history[i]) {
      if (history[i].geometry) history[i].geometry.dispose();
      if (history[i]._occtEdges) history[i]._occtEdges.dispose();
    }
  }
  history = history.slice(0, historyIndex + 1);
  const clone = brush.clone();
  clone.geometry = brush.geometry.clone();
  clone._replicadShape = brush._replicadShape || null;
  clone._occtEdges = brush._occtEdges ? brush._occtEdges.clone() : null;
  clone._cadOpMeta = brush._cadOpMeta || null;
  history.push(clone);
  historyIndex = history.length - 1;
  updateHistoryButtons();
}

function updateHistoryButtons() {
  const btnUndo = document.getElementById('btn-undo');
  const btnRedo = document.getElementById('btn-redo');
  if (btnUndo) btnUndo.disabled = (historyIndex <= 0);
  if (btnRedo) btnRedo.disabled = (historyIndex >= history.length - 1);
}

let autoSaveTimeout = null;
function triggerAutoSave3D() {
  if (!currentBrush || !currentBrush.geometry) return;
  const badge = document.getElementById('autosave-status');
  if (badge) {
    badge.textContent = '💾 Đang lưu...';
    badge.style.color = '#fbbf24';
  }
  clearTimeout(autoSaveTimeout);
  autoSaveTimeout = setTimeout(() => {
    const runSave = async () => {
      try {
        if (!currentBrush || !currentBrush.geometry) return;
        const geomJson = currentBrush.geometry.toJSON();
        let stepData = null;
        const repShape = currentBrush._replicadShape || currentBrush.userData?.replicadShape;
        if (repShape && typeof repShape.blobSTEP === 'function') {
          try {
            const stepBlob = await repShape.blobSTEP();
            stepData = await stepBlob.text();
          } catch (stepErr) {
            console.warn('Auto-save STEP serialize skipped:', stepErr);
          }
        }
        await saveProjectState('state_3d', {
          w: W,
          h: H,
          d: D,
          geom: geomJson,
          step: stepData,
          updatedAt: Date.now()
        });
        if (badge) {
          badge.textContent = '✓ Đã lưu tạm';
          badge.style.color = '#34d399';
        }
      } catch (err) {
        console.warn('Auto-save 3D failed:', err);
        if (badge) {
          badge.textContent = '⚠ Lỗi lưu tạm';
          badge.style.color = '#f87171';
        }
      }
    };
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(runSave, { timeout: 1500 });
    } else {
      runSave();
    }
  }, 800);
}

function syncBoundsWithModel(brush) {
  if (!brush || !brush.geometry) return;
  if (!brush.userData?.isBRep) {
    brush.geometry.computeVertexNormals();
  }
  if (!brush.geometry.boundingBox) {
    brush.geometry.computeBoundingBox();
  }
  const bb = brush.geometry.boundingBox;
  if (!bb) return;

  if (!brush.geometry.boundsTree && brush.geometry.computeBoundsTree) {
    try {
      brush.geometry.computeBoundsTree();
    } catch (e) {}
  }

  // Nếu min lệch khỏi (0,0,0) đáng kể (như khi nạp script hay import OBJ), đưa về (0,0,0)
  if (Math.abs(bb.min.x) > 0.05 || Math.abs(bb.min.y) > 0.05 || Math.abs(bb.min.z) > 0.05) {
    brush.geometry.translate(-bb.min.x, -bb.min.y, -bb.min.z);
    brush.geometry.computeBoundingBox();
  }

  const realW = Math.max(1, Math.round(brush.geometry.boundingBox.max.x));
  const realH = Math.max(1, Math.round(brush.geometry.boundingBox.max.y));
  const realD = Math.max(1, Math.round(brush.geometry.boundingBox.max.z));

  W = realW;
  H = realH;
  D = realD;

  const dimW = document.getElementById('dim-w');
  const dimH = document.getElementById('dim-h');
  const dimD = document.getElementById('dim-d');
  if (dimW) dimW.value = W;
  if (dimH) dimH.value = H;
  if (dimD) dimD.value = D;
}

function setModel(brush, recordHistory = true) {
  syncBoundsWithModel(brush);

  if (currentBrush) {
    modelGroup.remove(currentBrush);
    if (currentEdges) {
      modelGroup.remove(currentEdges);
      disposeEdges(currentEdges);
      currentEdges = null;
    }
    if (currentBrush.geometry) currentBrush.geometry.dispose();
  }

  currentBrush = brush;
  currentEdges = cad.createEdges(currentBrush);

  modelGroup.add(currentBrush);
  modelGroup.add(currentEdges);

  if (recordHistory) {
    saveHistory(currentBrush);
    triggerAutoSave3D();
  }

  const snapStep = (typeof picker !== 'undefined' && picker) ? picker.snapStep : 1.0;
  gridOverlay.update(W, H, D, currentBrush, snapStep);

  if (picker) {
    picker.updateModel(currentBrush, W, H, D);
  }

  if (inspectionTool) {
    inspectionTool.updateModel(currentBrush, currentEdges);
  }

  requestRender();
}

// Cờ đánh dấu mô hình được khôi phục từ bộ nhớ tạm trình duyệt (F5)
let isRestoredFromAutoSave = false;

// Reset / Khởi tạo lại khối gốc ban đầu
function resetBaseBlock() {
  isRestoredFromAutoSave = false;
  W = parseInt(document.getElementById('dim-w').value) || 6;
  H = parseInt(document.getElementById('dim-h').value) || 4;
  D = parseInt(document.getElementById('dim-d').value) || 4;

  clearHistory();

  const base = cad.createBaseBlock(W, H, D);
  setModel(base, true);

  const snapStep = (typeof picker !== 'undefined' && picker) ? picker.snapStep : 1.0;
  gridOverlay.update(W, H, D, currentBrush, snapStep);
  gridOverlay.setVisible(typeof picker !== 'undefined' && picker ? picker.mode !== 'view' : false);
  centerCamera();
}

async function applyLoaded3DState(saved3D) {
  if (!saved3D || (!saved3D.geom && !saved3D.step)) return false;

  let restoredBrush = null;
  if (saved3D.step) {
    try {
      const { replicad: rep } = await initOCCT();
      const shape = await rep.importSTEP(new Blob([saved3D.step], { type: 'text/plain' }));
      if (shape) {
        restoredBrush = replicadToBrush(shape, cad.material);
      }
    } catch (err) {
      console.warn('OCCT STEP restore fallback to mesh:', err);
    }
  }

  if (!restoredBrush && saved3D.geom) {
    const loader = new THREE.BufferGeometryLoader();
    const geom = loader.parse(saved3D.geom);
    geom.computeVertexNormals();
    geom.computeBoundingBox();

    const bb = geom.boundingBox;
    if (bb && (Math.abs(bb.min.x) > 0.05 || Math.abs(bb.min.y) > 0.05 || Math.abs(bb.min.z) > 0.05)) {
      geom.translate(-bb.min.x, -bb.min.y, -bb.min.z);
      geom.computeBoundingBox();
    }
    restoredBrush = new Brush(geom, cad.material);
    restoredBrush.updateMatrixWorld();
  }

  if (!restoredBrush) return false;
  restoredBrush.geometry.computeBoundingBox();
  const bb = restoredBrush.geometry.boundingBox;
  const realW = Math.max(1, Math.round(bb.max.x - bb.min.x));
  const realH = Math.max(1, Math.round(bb.max.y - bb.min.y));
  const realD = Math.max(1, Math.round(bb.max.z - bb.min.z));

  W = Math.max(Number(saved3D.w) > 0 ? Number(saved3D.w) : 6, realW);
  H = Math.max(Number(saved3D.h) > 0 ? Number(saved3D.h) : 4, realH);
  D = Math.max(Number(saved3D.d) > 0 ? Number(saved3D.d) : 4, realD);

  const dimW = document.getElementById('dim-w');
  const dimH = document.getElementById('dim-h');
  const dimD = document.getElementById('dim-d');
  if (dimW) dimW.value = W;
  if (dimH) dimH.value = H;
  if (dimD) dimD.value = D;

  isRestoredFromAutoSave = true;
  clearHistory();
  setModel(restoredBrush, true);
  centerCamera();
  return true;
}

async function initAppStorage() {
  if (parseLibraryTagFromUrl()) {
    return;
  }
  try {
    const saved3D = await loadProjectState('state_3d');
    const saved2D = await loadProjectState('state_2d');
    const savedMode = await loadProjectState('app_mode');

    if (await applyLoaded3DState(saved3D)) {
      const badge = document.getElementById('autosave-status');
      if (badge) {
        badge.textContent = '✓ Đã khôi phục';
        badge.style.color = '#34d399';
      }
    }

    if (saved2D && saved2D.elements && saved2D.elements.length > 0) {
      cad2dEditor.loadSavedElements(saved2D.elements, saved2D.bounds);
    }

    if (savedMode === '2d') {
      switchTo2D();
    }
  } catch (err) {
    console.warn('Khôi phục từ bộ nhớ tạm thất bại:', err);
  }
}

function updateCameraFrustumForView(viewKey = 'iso') {
  const asp = container.clientWidth / container.clientHeight;
  const maxDim = Math.max(W, H, D);

  let baseSpan;
  if (viewKey === 'front' || viewKey === 'back') {
    baseSpan = Math.max(H + 3.2, (W + 3.2) / asp);
  } else if (viewKey === 'right' || viewKey === 'left') {
    baseSpan = Math.max(H + 3.2, (D + 3.2) / asp);
  } else if (viewKey === 'top') {
    baseSpan = Math.max(D + 3.2, (W + 3.2) / asp);
  } else {
    baseSpan = maxDim * 1.85;
  }

  frustumSize = Math.max(10, baseSpan * 1.15);
  camera.left = -frustumSize * asp / 2;
  camera.right = frustumSize * asp / 2;
  camera.top = frustumSize / 2;
  camera.bottom = -frustumSize / 2;
  camera.zoom = 1;
  camera.updateProjectionMatrix();
}

function updateCameraFrustum() {
  updateCameraFrustumForView(gridOverlay ? gridOverlay.currentView : 'iso');
}

function centerCamera() {
  controls.target.set(W / 2, H / 2, D / 2);
  setCameraIsometric();
}

function setCameraIsometric() {
  updateCameraFrustumForView('iso');
  const dist = Math.max(W, H, D) * 3;
  controls.target.set(W / 2, H / 2, D / 2);
  camera.position.set(W / 2 + dist, H / 2 + dist, D / 2 + dist);
  camera.up.set(0, 1, 0);
  camera.lookAt(controls.target);
  controls.update();
  setActiveViewButton('view-iso');
  gridOverlay.setView('iso');
}

function setActiveViewButton(id) {
  document.querySelectorAll('#view-iso, #view-horizontal, #view-top').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById(id);
  if (btn) btn.classList.add('active');
}

// --- INTERACTIVE PICKER (CHỌN GÓC TRÊN HÌNH TRỰC TIẾP) ---
const picker = new InteractivePicker(scene, camera, renderer, controls, cad, preview, {
  onCutExecute: (newBrush) => {
    setModel(newBrush, true);
  },
  onPointsChanged: () => { },
  onModeChange: (mode) => {
    syncModeUI(mode);
    gridOverlay.setVisible(mode !== 'view');
    if (mode === 'view') {
      inspectionTool.show();
    } else {
      inspectionTool.hide();
    }
  },
  onClearMeasures: () => {
    inspectionTool.clearAll();
  },
  onToggleInspect: () => {
    if (inspectionTool.isCollapsed) {
      inspectionTool.expandPanel();
    } else {
      inspectionTool.collapsePanel();
    }
  },
  onSnapStepChange: (step) => {
    syncSnapStepUI(step);
    gridOverlay.update(W, H, D, currentBrush, step);
  },
  onToggleGridSquares: () => {
    toggleGridSquaresUI();
  }
});

// UI helpers cho bước cắt (1, 1/2, 1/4, 1/8), bật/tắt ô vuông và số đo
function syncSnapStepUI(step) {
  document.querySelectorAll('.subdiv-btn').forEach(btn => {
    const val = parseFloat(btn.getAttribute('data-step'));
    btn.classList.toggle('active', Math.abs(val - step) < 0.001);
  });
}

function toggleSnapStepUI() {
  const newStep = picker.toggleSnapStep();
  syncSnapStepUI(newStep);
}

function syncGridSquaresUI(visible) {
  const btn = document.getElementById('btn-toggle-grid-squares');
  const lbl = document.getElementById('lbl-grid-squares');
  if (btn) btn.classList.toggle('active', visible);
  if (lbl) lbl.textContent = visible ? 'Ô vuông: BẬT' : 'Ô vuông: TẮT';
  if (inspectionTool && inspectionTool.syncGridSquaresUI) {
    inspectionTool.syncGridSquaresUI(visible);
  }
}

function toggleGridSquaresUI() {
  const visible = gridOverlay.toggleGridSquares();
  syncGridSquaresUI(visible);
}

document.querySelectorAll('.subdiv-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const step = parseFloat(btn.getAttribute('data-step')) || 1.0;
    picker.setSnapStep(step);
    syncSnapStepUI(step);
  });
});

document.getElementById('btn-toggle-snap-step')?.addEventListener('click', toggleSnapStepUI);
document.getElementById('btn-toggle-grid-squares')?.addEventListener('click', toggleGridSquaresUI);

// Đồng bộ trạng thái active của các nút chế độ trên thanh công cụ
function syncModeUI(mode) {
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
  });
}

// Lắng nghe sự kiện chuyển chế độ thao tác
document.querySelectorAll('.mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const mode = btn.getAttribute('data-mode');
    picker.setMode(mode);
  });
});

// POPOVER CÀI ĐẶT KÍCH THƯỚC KHỐI
const dimPopover = document.getElementById('dim-popover');
const btnOpenDim = document.getElementById('btn-open-dim');
const btnCloseDim = document.getElementById('btn-close-dim');

if (btnOpenDim && dimPopover) {
  btnOpenDim.addEventListener('click', (e) => {
    e.stopPropagation();
    const isShown = dimPopover.style.display !== 'none';
    dimPopover.style.display = isShown ? 'none' : 'flex';
  });
}

if (btnCloseDim && dimPopover) {
  btnCloseDim.addEventListener('click', () => {
    dimPopover.style.display = 'none';
  });
}

window.addEventListener('click', (e) => {
  if (dimPopover && dimPopover.style.display !== 'none') {
    if (!dimPopover.contains(e.target) && e.target !== btnOpenDim) {
      dimPopover.style.display = 'none';
    }
  }
});

// Nút Tạo lại khối gốc (Reset)
document.getElementById('btn-reset-block').addEventListener('click', () => {
  resetBaseBlock();
  if (dimPopover) dimPopover.style.display = 'none';
});

// Undo / Redo
function performUndo() {
  if (historyIndex > 0) {
    historyIndex--;
    const src = history[historyIndex];
    const brush = src.clone();
    brush.geometry = src.geometry.clone();
    brush._replicadShape = src._replicadShape || null;
    brush._occtEdges = src._occtEdges || null;
    setModel(brush, false);
    updateHistoryButtons();
    triggerAutoSave3D();
  }
}

function performRedo() {
  if (historyIndex < history.length - 1) {
    historyIndex++;
    const src = history[historyIndex];
    const brush = src.clone();
    brush.geometry = src.geometry.clone();
    brush._replicadShape = src._replicadShape || null;
    brush._occtEdges = src._occtEdges || null;
    setModel(brush, false);
    updateHistoryButtons();
    triggerAutoSave3D();
  }
}

document.getElementById('btn-undo').addEventListener('click', performUndo);
document.getElementById('btn-redo').addEventListener('click', performRedo);

window.addEventListener('keydown', (e) => {
  if (appMode !== '3d') return;
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) {
      performRedo();
    } else {
      performUndo();
    }
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    performRedo();
  }
});

// Export AutoCAD 2D (mở trang riêng: chọn thành phần + xem code AutoCAD + tải DXF/SCR)
document.getElementById('btn-export-autocad-2d')?.addEventListener('click', () => {
  if (!currentBrush) return;
  const proj = projectionEngine.generateProjections(currentBrush, { w: W, h: H, d: D }, { includeHidden: true });
  openAutoCADExportPage({
    mode: '3d-to-2d',
    projections: proj,
    bounds: { w: W, h: H, d: D },
    onDownloadFile: (opts) => {
      DXFExporter.downloadMultiViewDXF(proj, `autocad_2d_${W}x${H}x${D}.dxf`, opts);
    }
  });
});

// Export AutoCAD 3D (mở trang riêng: hướng dẫn từng bước 3DSOLID + code SCR + tải .STP/.DXF)
document.getElementById('btn-export-autocad-3d')?.addEventListener('click', () => {
  if (!currentBrush) return;
  const operations = history.slice(0, historyIndex + 1).map((h) => h?._cadOpMeta).filter(Boolean);
  const replicadShape = currentBrush._replicadShape || currentBrush.userData?.replicadShape || null;
  const hasBRep = Boolean(replicadShape);
  const projections = projectionEngine.generateProjections(currentBrush, { w: W, h: H, d: D }, { includeHidden: false });
  openAutoCADExportPage({
    mode: '3d',
    bounds: { w: W, h: H, d: D },
    operations,
    replicadShape,
    projections,
    hasBRep,
    onDownloadFile: async () => {
      try {
        await exportAutoCAD3D(currentBrush, `autocad_3d_${W}x${H}x${D}`);
      } catch (err) {
        console.error('Lỗi xuất AutoCAD 3D:', err);
        alert('Không thể xuất file AutoCAD 3D: ' + err.message);
      }
    }
  });
});

// Technical Views
document.getElementById('view-iso').addEventListener('click', setCameraIsometric);

// Gộp Chiếu Đứng và Chiếu Cạnh vào cùng 1 nút, nhấn để xoay góc nhìn ngang 90 độ
let horizontalViewIndex = 0;
const horizontalViews = [
  { name: 'Đứng (Front)', getPos: (dist, t) => new THREE.Vector3(t.x, t.y, t.z + dist), targetOffset: () => new THREE.Vector3(W / 2 - 0.5, H / 2 - 0.5, D / 2) },
  { name: 'Cạnh Phải (Right)', getPos: (dist, t) => new THREE.Vector3(t.x + dist, t.y, t.z), targetOffset: () => new THREE.Vector3(W / 2, H / 2 - 0.5, D / 2 + 0.5) },
  { name: 'Sau (Back)', getPos: (dist, t) => new THREE.Vector3(t.x, t.y, t.z - dist), targetOffset: () => new THREE.Vector3(W / 2 + 0.5, H / 2 - 0.5, D / 2) },
  { name: 'Cạnh Trái (Left)', getPos: (dist, t) => new THREE.Vector3(t.x - dist, t.y, t.z), targetOffset: () => new THREE.Vector3(W / 2, H / 2 - 0.5, D / 2 - 0.5) }
];

function applyHorizontalView(stepNext = false) {
  const btn = document.getElementById('view-horizontal');
  if (stepNext) {
    horizontalViewIndex = (horizontalViewIndex + 1) % horizontalViews.length;
  }
  const view = horizontalViews[horizontalViewIndex];
  if (btn) {
    const textSpan = btn.querySelector('.tool-text');
    if (textSpan) {
      textSpan.textContent = view.name;
    } else {
      btn.textContent = view.name;
    }
    btn.title = `Góc chiếu ngang 90° - Đang ở [${view.name}]. Click để xoay 90° tiếp`;
  }
  const viewKeys = ['front', 'right', 'back', 'left'];
  const viewKey = viewKeys[horizontalViewIndex];

  updateCameraFrustumForView(viewKey);
  const target = view.targetOffset();
  controls.target.copy(target);

  const dist = Math.max(W, H, D) * 4;
  camera.position.copy(view.getPos(dist, target));
  camera.up.set(0, 1, 0);
  camera.lookAt(controls.target);
  controls.update();

  setActiveViewButton('view-horizontal');
  gridOverlay.setView(viewKey);
}

const btnHorizontal = document.getElementById('view-horizontal');
if (btnHorizontal) {
  btnHorizontal.addEventListener('click', () => {
    const isAlreadyActive = btnHorizontal.classList.contains('active');
    applyHorizontalView(isAlreadyActive);
  });
}

document.getElementById('view-top').addEventListener('click', () => {
  updateCameraFrustumForView('top');
  const target = new THREE.Vector3(W / 2 - 0.5, H / 2, D / 2 + 0.5);
  controls.target.copy(target);

  const dist = Math.max(W, H, D) * 4;
  camera.position.set(target.x, target.y + dist, target.z);
  camera.up.set(0, 0, -1);
  camera.lookAt(controls.target);
  controls.update();

  setActiveViewButton('view-top');
  gridOverlay.setView('top');
});

// Tự động chuyển đổi hiển thị lưới theo góc xoay tự do của chuột
let lastDetectedView = 'iso';
controls.addEventListener('change', () => {
  if (appMode !== '3d') return;
  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);

  let detected = 'iso';
  if (Math.abs(dir.y + 1) < 0.08) {
    detected = 'top';
  } else if (Math.abs(dir.y) < 0.15) {
    if (dir.z < -0.92) detected = 'front';
    else if (dir.x < -0.92) detected = 'right';
    else if (dir.z > 0.92) detected = 'back';
    else if (dir.x > 0.92) detected = 'left';
  }

  if (detected !== lastDetectedView) {
    lastDetectedView = detected;
    gridOverlay.setView(detected);

    if (detected === 'iso') {
      setActiveViewButton('view-iso');
    } else if (detected === 'top') {
      setActiveViewButton('view-top');
    } else {
      setActiveViewButton('view-horizontal');
      const idx = ['front', 'right', 'back', 'left'].indexOf(detected);
      if (idx !== -1) {
        horizontalViewIndex = idx;
        const btn = document.getElementById('view-horizontal');
        if (btn) {
          const textSpan = btn.querySelector('.tool-text');
          if (textSpan) textSpan.textContent = horizontalViews[idx].name;
        }
      }
    }
  }
});

// Window resize handler
window.addEventListener('resize', () => {
  const w = container.clientWidth;
  const h = container.clientHeight;
  const asp = w / h;
  camera.left = -frustumSize * asp / 2;
  camera.right = frustumSize * asp / 2;
  camera.top = frustumSize / 2;
  camera.bottom = -frustumSize / 2;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  requestRender();
  if (typeof cad2dEditor !== 'undefined' && cad2dEditor && cad2dEditor.isVisible) {
    cad2dEditor.resize();
  }
});

// --- KHỞI TẠO 2D CAD VÀ BỘ CHUYỂN ĐỔI 3D <-> 2D ---
const canvas2d = document.getElementById('cad2d-canvas');
const cad2dEditor = new CAD2DEditor(canvas2d, projectionEngine);

let appMode = '3d'; // '3d' hoặc '2d'

function switchTo2D() {
  gridOverlay.setAllVisible(false);
  inspectionTool.hide();
  appMode = '2d';
  saveProjectState('app_mode', '2d');
  document.getElementById('switch-to-3d')?.classList.remove('active');
  document.getElementById('switch-to-2d')?.classList.add('active');
  document.getElementById('switch-to-3d')?.setAttribute('aria-selected', 'false');
  document.getElementById('switch-to-2d')?.setAttribute('aria-selected', 'true');
  const appModeTitle = document.getElementById('app-mode-title');
  const appModeSub = document.getElementById('app-mode-sub');
  if (appModeTitle) appModeTitle.textContent = '2D CAD';
  if (appModeSub) appModeSub.textContent = '⚡ ĐỔI SANG 3D CAD';

  // Chuyển nội dung trong sidebar dùng chung: ẩn 3D, hiện 2D
  const sidebar3d = document.getElementById('sidebar-3d-tools');
  const sidebar2d = document.getElementById('sidebar-2d-tools');
  if (sidebar3d) sidebar3d.style.display = 'none';
  if (sidebar2d) sidebar2d.style.display = 'flex';

  // Ẩn toàn bộ các thành phần 3D: HUD, helper, popover, bảng cắt gọt bên phải, bảng đo đạc, tooltip
  const hud = document.getElementById('interactive-hud');
  const helper = document.querySelector('.hud-helper');
  const popover = document.getElementById('dim-popover');
  const viewDimBadge = document.getElementById('view-dim-badge');
  const tsrElement = document.getElementById('tool-sidebar-right');
  const btnFloatingTsr = document.getElementById('btn-floating-open-tsr');
  const inspectionPanel = document.getElementById('inspection-panel');
  const btnFloatingInspect = document.getElementById('btn-floating-open-inspect');
  const tooltip = document.getElementById('picker-tooltip');

  if (hud) hud.style.display = 'none';
  if (helper) helper.style.display = 'none';
  if (popover) popover.style.display = 'none';
  if (viewDimBadge) viewDimBadge.style.display = 'none';
  if (tsrElement) tsrElement.style.display = 'none';
  if (btnFloatingTsr) btnFloatingTsr.style.display = 'none';
  if (inspectionPanel) inspectionPanel.style.display = 'none';
  if (btnFloatingInspect) btnFloatingInspect.style.display = 'none';
  if (tooltip) tooltip.style.display = 'none';

  if (picker) {
    picker.setEnabled(false);
    picker.clearSelection();
  }

  // Hiện 2D canvas (không tự động tải đè từ 3D)
  cad2dEditor.show(currentBrush, { w: W, h: H, d: D });
  syncBottomCodeDockMode();
}

function switchTo3D() {
  gridOverlay.setAllVisible(true);
  gridOverlay.setVisible(picker ? picker.mode !== 'view' : false);
  appMode = '3d';
  saveProjectState('app_mode', '3d');
  document.getElementById('switch-to-2d')?.classList.remove('active');
  document.getElementById('switch-to-3d')?.classList.add('active');
  document.getElementById('switch-to-2d')?.setAttribute('aria-selected', 'false');
  document.getElementById('switch-to-3d')?.setAttribute('aria-selected', 'true');
  const appModeTitle = document.getElementById('app-mode-title');
  const appModeSub = document.getElementById('app-mode-sub');
  if (appModeTitle) appModeTitle.textContent = 'My CAD';
  if (appModeSub) appModeSub.textContent = '⚡ ĐỔI SANG 2D CAD';

  // Chuyển nội dung trong sidebar dùng chung: hiện 3D, ẩn 2D
  const sidebar3d = document.getElementById('sidebar-3d-tools');
  const sidebar2d = document.getElementById('sidebar-2d-tools');
  if (sidebar3d) sidebar3d.style.display = 'flex';
  if (sidebar2d) sidebar2d.style.display = 'none';

  // Kích hoạt lại picker 3D và khôi phục toolbar phù hợp
  if (picker) {
    picker.setEnabled(true);
    if (picker.mode !== 'view') {
      picker.updateRightToolbar();
    } else {
      inspectionTool.show();
    }
  }
  syncBottomCodeDockMode();

  // Ẩn 2D canvas
  cad2dEditor.hide();
}

function toggleAppMode() {
  if (appMode === '3d') {
    switchTo2D();
  } else {
    switchTo3D();
  }
}

document.getElementById('btn-toggle-app-mode')?.addEventListener('click', toggleAppMode);
document.getElementById('switch-to-3d')?.addEventListener('click', switchTo3D);
document.getElementById('switch-to-2d')?.addEventListener('click', switchTo2D);

// --- THU GỌN SIDEBAR THÀNH TAB ICON & ĐÓNG MỞ TAB PHỤ (ACCORDION) ---
const cadSidebar = document.getElementById('cad-sidebar');
const btnToggleCompact = document.getElementById('btn-toggle-sidebar-compact');

function setSidebarCompact(compact) {
  if (!cadSidebar) return;
  cadSidebar.classList.toggle('compact', compact);
  document.body.classList.toggle('sidebar-compact', compact);
  if (btnToggleCompact) {
    btnToggleCompact.title = compact
      ? 'Mở rộng thanh công cụ'
      : 'Thu gọn thành tab Icon';
  }
  // Trên điện thoại & màn nhỏ: không để bảng đo đạc/cắt gọt và sidebar mở rộng đè lên nhau
  if (!compact && window.innerWidth <= 768) {
    if (inspectionTool && !inspectionTool.isCollapsed) {
      inspectionTool.collapsePanel();
    }
    if (cad2dEditor && !cad2dEditor.isCollapsed && cad2dEditor.collapsePanel) {
      cad2dEditor.collapsePanel();
    }
    if (picker && !picker._tsrCollapsed) {
      picker._tsrCollapsed = true;
      picker.updateRightToolbar();
    }
  }
}

// Tự động thu gọn thành icon strip trên điện thoại/màn nhỏ khi bắt đầu
if (window.innerWidth <= 768) {
  setSidebarCompact(true);
}

btnToggleCompact?.addEventListener('click', (e) => {
  e.stopPropagation();
  const isCompact = cadSidebar?.classList.contains('compact');
  setSidebarCompact(!isCompact);
});

// Khi nhấn vào tab phụ (View, Khung CAD, Nhập/Xuất): tự mở rộng nếu đang thu gọn icon
document.querySelectorAll('.accordion-toggle').forEach(btn => {
  btn.addEventListener('click', () => {
    const acc = btn.closest('.sidebar-accordion');
    if (!acc) return;
    const isSidebarCompact = cadSidebar?.classList.contains('compact');
    const containerGroup = acc.parentElement;

    if (isSidebarCompact) {
      setSidebarCompact(false);
      acc.classList.add('open');
      btn.setAttribute('aria-expanded', 'true');
    } else {
      const willOpen = !acc.classList.contains('open');
      acc.classList.toggle('open', willOpen);
      btn.setAttribute('aria-expanded', String(willOpen));
    }
  });
});

// Trên mobile: mở bảng kiểm tra đo đạc sẽ tự thu gọn sidebar thành icon rail
document.getElementById('btn-floating-open-inspect')?.addEventListener('click', () => {
  if (window.innerWidth <= 768) {
    setSidebarCompact(true);
  }
});

// Lắng nghe các nút công cụ nét vẽ 2D trong sidebar
document.querySelectorAll('.cad2d-tool-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.cad2d-tool-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const tool = btn.getAttribute('data-tool');
    cad2dEditor.setTool(tool);
  });
});

// Nút Undo / Redo 2D
document.getElementById('btn-2d-undo')?.addEventListener('click', () => {
  cad2dEditor.undo();
});
document.getElementById('btn-2d-redo')?.addEventListener('click', () => {
  cad2dEditor.redo();
});

// Cài đặt bán kính bo cung / góc 2D (Fillet R)
const radiusInput = document.getElementById('input-2d-radius');
const handleRadiusInput = (e) => {
  const r = parseFloat(e.target.value);
  if (!isNaN(r) && r > 0) {
    cad2dEditor.setFilletRadius(r);
  }
};
radiusInput?.addEventListener('input', handleRadiusInput);
radiusInput?.addEventListener('change', handleRadiusInput);

// Nút chuyển đổi bắt dính Lưới 0.5 <-> Tự do Freeform
document.getElementById('btn-2d-toggle-snap')?.addEventListener('click', () => {
  cad2dEditor.toggleSnapMode();
});

// Nút chuyển đổi Khung CAD: Tắt (Tự Do) <-> Khung Phôi 3D <-> Khung A4 ISO
document.getElementById('btn-2d-toggle-frame')?.addEventListener('click', () => {
  cad2dEditor.cycleFrameMode();
});

// Các nút nạp hình chiếu 2D (All, Front, Top, Right) từ 3D
document.querySelectorAll('.tool-btn-sync').forEach(btn => {
  btn.addEventListener('click', () => {
    const view = btn.getAttribute('data-view') || 'front';
    cad2dEditor.syncFrom3D(view);
  });
});

// Nút xóa sạch mặt phẳng 2D hiện tại
document.getElementById('btn-2d-clear')?.addEventListener('click', () => {
  if (confirm('Bạn có chắc chắn muốn xóa toàn bộ nét trên mặt phẳng này không?')) {
    cad2dEditor.clearPlane();
  }
});

// Nút xuất file ảnh kỹ thuật (.PNG)
document.getElementById('btn-2d-export-png')?.addEventListener('click', () => {
  cad2dEditor.exportPNG();
});

// Nút xuất file AutoCAD (.DXF) — mở trang riêng chọn thành phần + xem code AutoCAD từng bước
document.getElementById('btn-2d-export-dxf')?.addEventListener('click', () => {
  const summary = cad2dEditor.getExportSummary();
  const planeData = cad2dEditor.getExportData();
  openAutoCADExportPage({
    mode: '2d',
    summary,
    planeData,
    bounds: cad2dEditor.bounds,
    onDownloadFile: (opts) => {
      cad2dEditor.exportDXF(opts);
    }
  });
});

// --- KHỞI CHẠY LẦN ĐẦU ---
resetBaseBlock();
picker.setMode('view');
inspectionTool.updateModel(currentBrush, currentEdges);
inspectionTool.show();
if (window.innerWidth <= 768) {
  setSidebarCompact(true);
  inspectionTool.collapsePanel();
}
syncGridSquaresUI(gridOverlay.showGridSquares);
syncSnapStepUI(picker.snapStep);
initAppStorage();

// --- CODE -> 3D (CAD SCRIPT) ---
const modalBackdrop = document.getElementById('modal-backdrop');
const scriptModal = document.getElementById('script-modal');
const scriptInput = document.getElementById('cad-script-input');
const scriptPreset = document.getElementById('script-preset-select');
const scriptError = document.getElementById('cad-script-error');

function syncModalBackdrop() {
  if (!modalBackdrop) return;
  const cloudModal = document.getElementById('cloud-lib-modal');
  const scriptOpen = scriptModal && scriptModal.style.display !== 'none';
  const cloudOpen = cloudModal && cloudModal.style.display !== 'none';
  modalBackdrop.style.display = (scriptOpen || cloudOpen) ? 'block' : 'none';
}

function closeAllModals() {
  const cloudModal = document.getElementById('cloud-lib-modal');
  if (scriptModal) scriptModal.style.display = 'none';
  if (cloudModal) cloudModal.style.display = 'none';
  if (dimPopover) dimPopover.style.display = 'none';
  syncModalBackdrop();
}

modalBackdrop?.addEventListener('click', closeAllModals);

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const cloudModal = document.getElementById('cloud-lib-modal');
    const anyModalOpen =
      (scriptModal && scriptModal.style.display !== 'none') ||
      (cloudModal && cloudModal.style.display !== 'none') ||
      (dimPopover && dimPopover.style.display !== 'none');
    if (anyModalOpen) {
      closeAllModals();
    }
  }
});

if (scriptInput && !scriptInput.value.trim()) {
  scriptInput.value = CAD_SCRIPT_PRESETS.new_box_cut;
}

document.getElementById('btn-open-script')?.addEventListener('click', () => {
  if (scriptModal) {
    scriptModal.style.display = scriptModal.style.display === 'none' ? 'flex' : 'none';
    syncModalBackdrop();
  }
});

document.getElementById('btn-close-script')?.addEventListener('click', () => {
  if (scriptModal) scriptModal.style.display = 'none';
  syncModalBackdrop();
});

scriptPreset?.addEventListener('change', (e) => {
  const code = CAD_SCRIPT_PRESETS[e.target.value];
  if (code && scriptInput) {
    scriptInput.value = code;
    if (scriptError) scriptError.style.display = 'none';
  }
});

// Chèn nhanh khối / lệnh mẫu vào khung code
document.querySelectorAll('.btn-snippet').forEach(btn => {
  btn.addEventListener('click', () => {
    const codeToInsert = btn.getAttribute('data-code');
    if (!codeToInsert || !scriptInput) return;
    const start = scriptInput.selectionStart;
    const end = scriptInput.selectionEnd;
    const val = scriptInput.value;
    scriptInput.value = val.substring(0, start) + codeToInsert + val.substring(end);
    scriptInput.focus();
    scriptInput.selectionStart = scriptInput.selectionEnd = start + codeToInsert.length;
  });
});

// --- THANH CODE Ở DƯỚI GIỮA MÀN HÌNH (CHẾ ĐỘ NÀO CODE CHẾ ĐỘ ĐÓ) ---
const bottomCodeDock = document.getElementById('bottom-code-dock');
const bottomCodeHeader = document.getElementById('bottom-code-header');
const bottomCodeTitle = document.getElementById('bottom-code-title');
const bottomCodeToggle = document.getElementById('bottom-code-toggle');
const bottomCodeResizer = document.getElementById('bottom-code-resizer');
const bottomCodeDirBtn = document.getElementById('bottom-code-dir-btn');
const bottomCodeInput = document.getElementById('bottom-code-input');
const bottomCodeSend = document.getElementById('bottom-code-send');
const bottomCodeError = document.getElementById('bottom-code-error');

let bottom3dRotDeg = 0;
let bottom2dDefaultStyle = 'visible';

function syncBottomCodeDockMode() {
  if (!bottomCodeDock) return;
  if (bottomCodeError) bottomCodeError.style.display = 'none';
  if (appMode === '2d') {
    if (bottomCodeTitle) bottomCodeTitle.textContent = 'Code → 2D';
    if (bottomCodeDirBtn) {
      bottomCodeDirBtn.textContent = bottom2dDefaultStyle === 'hidden' ? 'Hướng: Khuất' : 'Hướng: Thấy';
      bottomCodeDirBtn.title = 'Chọn kiểu nét mặc định khi nhập lệnh 2D (Thấy / Khuất)';
    }
    if (bottomCodeInput) {
      bottomCodeInput.placeholder = 'Nhập lần lượt hoặc dán code 2D AutoCAD (_LINE, _CIRCLE, _ARC, _RECTANG...)';
    }
  } else {
    if (bottomCodeTitle) bottomCodeTitle.textContent = 'Code → 3D';
    if (bottomCodeDirBtn) {
      bottomCodeDirBtn.textContent = `Hướng: ${bottom3dRotDeg}°`;
      bottomCodeDirBtn.title = 'Đổi hướng Front (0° / 90° / 180° / 270°)';
    }
    if (bottomCodeInput) {
      bottomCodeInput.placeholder = 'Nhập lần lượt hoặc dán code 3D (CAD Script hoặc AutoCAD: _BOX, _CYLINDER, _SUBTRACT...)';
    }
  }
}

const toggleBottomCodeDock = () => {
  if (!bottomCodeDock) return;
  const collapsed = bottomCodeDock.classList.toggle('is-collapsed');
  document.body.classList.toggle('code-dock-open', !collapsed);
  if (bottomCodeToggle) bottomCodeToggle.textContent = collapsed ? '▴' : '▾';
};

bottomCodeHeader?.addEventListener('click', toggleBottomCodeDock);

bottomCodeDirBtn?.addEventListener('click', () => {
  if (appMode === '2d') {
    bottom2dDefaultStyle = bottom2dDefaultStyle === 'visible' ? 'hidden' : 'visible';
  } else {
    bottom3dRotDeg = (bottom3dRotDeg + 90) % 360;
    const rotSel = document.getElementById('script-front-rot');
    if (rotSel) rotSel.value = String(bottom3dRotDeg);
  }
  syncBottomCodeDockMode();
});

if (bottomCodeResizer && bottomCodeInput) {
  let resizing = false;
  let startY = 0;
  let startH = 64;

  bottomCodeResizer.addEventListener('pointerdown', (e) => {
    resizing = true;
    startY = e.clientY;
    startH = bottomCodeInput.getBoundingClientRect().height;
    bottomCodeResizer.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  bottomCodeResizer.addEventListener('pointermove', (e) => {
    if (!resizing) return;
    const nextH = Math.max(44, Math.min(360, startH + (startY - e.clientY)));
    bottomCodeInput.style.height = `${nextH}px`;
  });

  const stopResize = () => {
    resizing = false;
  };
  bottomCodeResizer.addEventListener('pointerup', stopResize);
  bottomCodeResizer.addEventListener('pointercancel', stopResize);
}

function applyGeneratedModelResult({ brush, w, h, d }, { switch3D = false } = {}) {
  W = w;
  H = h;
  D = d;
  const dimW = document.getElementById('dim-w');
  const dimH = document.getElementById('dim-h');
  const dimD = document.getElementById('dim-d');
  if (dimW) dimW.value = W;
  if (dimH) dimH.value = H;
  if (dimD) dimD.value = D;
  if (switch3D && appMode === '2d') switchTo3D();
  setModel(brush, true);
  gridOverlay.update(W, H, D, currentBrush, picker.snapStep);
  centerCamera();
}

async function runBottomCodeDock() {
  if (!bottomCodeInput) return;
  const code = bottomCodeInput.value.trim();
  if (!code) return;
  if (bottomCodeError) bottomCodeError.style.display = 'none';

  const prevLabel = bottomCodeSend ? bottomCodeSend.textContent : 'Send';
  if (bottomCodeSend) {
    bottomCodeSend.disabled = true;
    bottomCodeSend.textContent = '...';
  }

  try {
    if (appMode === '2d') {
      if (!isAutoCADScript(code) || isAutoCAD3DScript(code)) {
        throw new Error('Đang ở chế độ 2D — chỉ nhận code 2D (_LINE, _CIRCLE, _ARC, _RECTANG...).');
      }
      const hasFullHeader = /\b(OSMODE|_-?UNITS)\b/i.test(code);
      const parsed = parseAutoCAD2DScript(code, {
        append: !hasFullHeader && cad2dEditor.elements.length > 0,
        defaultStyle: bottom2dDefaultStyle
      });
      if (!hasFullHeader && cad2dEditor.elements.length > 0) {
        cad2dEditor.elements.push(...parsed.elements);
      } else {
        cad2dEditor.elements = parsed.elements;
        cad2dEditor.currentViewW = parsed.bounds.w;
        cad2dEditor.currentViewH = parsed.bounds.h;
      }
      cad2dEditor.saveHistory();
      cad2dEditor.centerView();
      cad2dEditor.render();
      bottomCodeInput.value = '';
    } else {
      if (isAutoCADScript(code)) {
        if (!isAutoCAD3DScript(code)) {
          throw new Error('Đang ở chế độ 3D — chỉ nhận code 3D (_BOX, _CYLINDER, _PLINE + _EXTRUDE, _SUBTRACT, _UNION hoặc CAD Script).');
        }
        const res3d = await executeAutoCAD3DScript(code, cad, {
          existingBrush: currentBrush,
          frontRotDeg: bottom3dRotDeg
        });
        applyGeneratedModelResult(res3d);
      } else {
        const res3d = await executeCadScript(code, cad, { w: W, h: H, d: D, frontRotDeg: bottom3dRotDeg });
        applyGeneratedModelResult(res3d);
      }
      bottomCodeInput.value = '';
    }
  } catch (err) {
    if (bottomCodeError) {
      bottomCodeError.textContent = err.message || String(err);
      bottomCodeError.style.display = 'block';
    }
  } finally {
    if (bottomCodeSend) {
      bottomCodeSend.disabled = false;
      bottomCodeSend.textContent = prevLabel || 'Send';
    }
  }
}

bottomCodeSend?.addEventListener('click', runBottomCodeDock);
bottomCodeInput?.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    runBottomCodeDock();
  }
});
syncBottomCodeDockMode();

async function runCadScriptFromModal() {
  if (!scriptInput) return;
  if (scriptError) scriptError.style.display = 'none';
  const runBtn = document.getElementById('btn-run-script');
  const prevLabel = runBtn ? runBtn.textContent : '';
  if (runBtn) {
    runBtn.disabled = true;
    runBtn.textContent = 'Đang xử lý...';
  }
  try {
    const code = scriptInput.value;
    if (isAutoCADScript(code)) {
      if (isAutoCAD3DScript(code)) {
        const res3d = await executeAutoCAD3DScript(code, cad);
        applyGeneratedModelResult(res3d, { switch3D: true });
      } else {
        const parsed = parseAutoCAD2DScript(code);
        if (appMode !== '2d') switchTo2D();
        cad2dEditor.elements = parsed.elements;
        cad2dEditor.currentViewW = parsed.bounds.w;
        cad2dEditor.currentViewH = parsed.bounds.h;
        cad2dEditor.saveHistory();
        cad2dEditor.centerView();
        cad2dEditor.render();
      }
    } else {
      const rotSel = document.getElementById('script-front-rot');
      const frontRotDeg = rotSel ? (Number(rotSel.value) || 0) : 0;
      const res3d = await executeCadScript(code, cad, { w: W, h: H, d: D, frontRotDeg });
      applyGeneratedModelResult(res3d, { switch3D: true });
    }
    if (scriptModal) scriptModal.style.display = 'none';
    syncModalBackdrop();
  } catch (err) {
    if (scriptError) {
      scriptError.textContent = `Lỗi Script: ${err.message || err}`;
      scriptError.style.display = 'block';
    }
  } finally {
    if (runBtn) {
      runBtn.disabled = false;
      runBtn.textContent = prevLabel || 'Chạy Code → 3D / 2D';
    }
  }
}

document.getElementById('btn-run-script')?.addEventListener('click', runCadScriptFromModal);
document.getElementById('btn-rotate-model-90')?.addEventListener('click', async () => {
  if (!currentBrush) return;
  try {
    const res3d = await rotateBrushAroundY(currentBrush, cad, 90);
    applyGeneratedModelResult(res3d);
  } catch (err) {
    alert(`Không thể xoay khối: ${err.message || err}`);
  }
});

const btnLoadCadFile = document.getElementById('btn-load-cad-file');
const inputLoadCadFile = document.getElementById('input-load-cad-file');
btnLoadCadFile?.addEventListener('click', () => inputLoadCadFile?.click());
inputLoadCadFile?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  if (scriptError) scriptError.style.display = 'none';
  try {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.stp') || lower.endsWith('.step')) {
      const { replicad: rep } = await initOCCT();
      const shape = await rep.importSTEP(file);
      if (!shape) throw new Error('Không đọc được khối rắn B-Rep từ file STEP.');
      const brush = replicadToBrush(shape, cad.material);
      brush.geometry.computeBoundingBox();
      const bb = brush.geometry.boundingBox;
      const w = Math.max(1, Math.round((bb.max.x - bb.min.x) * 100) / 100);
      const h = Math.max(1, Math.round((bb.max.y - bb.min.y) * 100) / 100);
      const d = Math.max(1, Math.round((bb.max.z - bb.min.z) * 100) / 100);
      applyGeneratedModelResult({ brush, w, h, d }, { switch3D: true });
      if (scriptModal) scriptModal.style.display = 'none';
      syncModalBackdrop();
    } else {
      const text = await file.text();
      if (scriptInput) scriptInput.value = text;
      await runCadScriptFromModal();
    }
  } catch (err) {
    if (scriptError) {
      scriptError.textContent = `Lỗi mở file (${file.name}): ${err.message || err}`;
      scriptError.style.display = 'block';
    }
  }
});
scriptInput?.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    runCadScriptFromModal();
  }
});

// --- TẠO CODE 3D TỪ ẢNH 2D (AI VISION) ---
const btnScriptFromImage = document.getElementById('btn-script-from-image');
const inputScriptImage = document.getElementById('input-script-image');
const scriptImgWidth = document.getElementById('script-img-width');
const scriptGeminiKey = document.getElementById('script-gemini-key');
const scriptImgStatus = document.getElementById('script-img-status');

if (scriptGeminiKey) {
  try {
    const savedKey = localStorage.getItem('mycad_gemini_key');
    if (savedKey) scriptGeminiKey.value = savedKey;
    scriptGeminiKey.addEventListener('change', () => {
      localStorage.setItem('mycad_gemini_key', scriptGeminiKey.value.trim());
    });
  } catch {}
}

function resizeImageFileToDataUrl(file, maxDim = 1400) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
        const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL('image/jpeg', 0.9));
      };
      img.onerror = () => reject(new Error('Không đọc được ảnh.'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Không đọc được file ảnh.'));
    reader.readAsDataURL(file);
  });
}

async function generateScriptFromImageFile(file) {
  if (!file || !file.type?.startsWith('image/')) return;
  if (btnScriptFromImage) btnScriptFromImage.disabled = true;
  if (scriptImgStatus) {
    scriptImgStatus.style.display = 'block';
    scriptImgStatus.style.color = '#38bdf8';
    scriptImgStatus.textContent = '⏳ Đang gửi ảnh để AI phân tích 3 hình chiếu và viết CAD Script...';
  }
  if (scriptError) scriptError.style.display = 'none';

  try {
    const dataUrl = await resizeImageFileToDataUrl(file);
    const targetWidth = Number(scriptImgWidth?.value) || 60;
    const apiKey = scriptGeminiKey?.value?.trim() || '';
    const res = await fetch('/api/image-to-cad', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: dataUrl, targetWidth, apiKey })
    });
    const json = await res.json();
    if (!res.ok || !json?.script) {
      throw new Error(json?.error || `Lỗi API (${res.status})`);
    }
    if (scriptInput) scriptInput.value = json.script;
    if (scriptImgStatus) {
      scriptImgStatus.style.color = '#34d399';
      scriptImgStatus.textContent = '✓ Đã tạo CAD Script từ ảnh! Đang dựng khối 3D...';
    }
    await runCadScriptFromModal();
  } catch (err) {
    if (scriptImgStatus) {
      scriptImgStatus.style.color = '#f87171';
      scriptImgStatus.textContent = `⚠ ${err.message || err}`;
    }
  } finally {
    if (btnScriptFromImage) btnScriptFromImage.disabled = false;
  }
}

btnScriptFromImage?.addEventListener('click', () => inputScriptImage?.click());
inputScriptImage?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) generateScriptFromImageFile(file);
  e.target.value = '';
});

window.addEventListener('paste', (e) => {
  if (!scriptModal || scriptModal.style.display === 'none') return;
  const items = e.clipboardData?.items || [];
  for (const item of items) {
    if (item.type?.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        generateScriptFromImageFile(file);
        break;
      }
    }
  }
});

// --- NHẬP ẢNH 2D & TỰ VẼ NÉT TRONG 2D CAD ---
const btn2dImportImg = document.getElementById('btn-2d-import-image');
const input2dImportImg = document.getElementById('input-2d-import-image');
const cad2dImgControls = document.getElementById('cad2d-image-controls');
const slider2dImgOpacity = document.getElementById('slider-2d-img-opacity');
const lbl2dImgOpacity = document.getElementById('lbl-2d-img-opacity');
const btn2dTraceImg = document.getElementById('btn-2d-trace-image');
const btn2dClearImg = document.getElementById('btn-2d-clear-image');

btn2dImportImg?.addEventListener('click', () => input2dImportImg?.click());
input2dImportImg?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    await cad2dEditor.loadBackgroundImage(file);
    if (cad2dImgControls) cad2dImgControls.style.display = 'flex';
  } catch (err) {
    console.warn('Load 2D image failed:', err);
  }
});

slider2dImgOpacity?.addEventListener('input', (e) => {
  const val = parseFloat(e.target.value);
  if (lbl2dImgOpacity) lbl2dImgOpacity.textContent = `${Math.round(val * 100)}%`;
  cad2dEditor.setBackgroundImageOpacity(val);
});

btn2dTraceImg?.addEventListener('click', () => {
  cad2dEditor.traceBackgroundImage();
});

btn2dClearImg?.addEventListener('click', () => {
  cad2dEditor.clearBackgroundImage();
  if (cad2dImgControls) cad2dImgControls.style.display = 'none';
});

// --- THƯ VIỆN CAD DÙNG CHUNG (CLOUD LIBRARY) ---
initCloudLibraryUI({
  getPayload: async ({ name, author, include3D, include2D, includeScript }) => {
    const has3DData = Boolean(include3D && currentBrush && currentBrush.geometry);
    const has2DData = Boolean(
      include2D &&
      cad2dEditor &&
      Array.isArray(cad2dEditor.elements) &&
      cad2dEditor.elements.length > 0
    );
    const scriptText = includeScript && scriptInput ? scriptInput.value : '';
    const rotSel = document.getElementById('script-front-rot');
    const frontRotDeg = rotSel ? (Number(rotSel.value) || 0) : 0;

    let stepData = null;
    const repShape = currentBrush?._replicadShape || currentBrush?.userData?.replicadShape;
    if (has3DData && repShape && typeof repShape.blobSTEP === 'function') {
      try {
        const stepBlob = await repShape.blobSTEP();
        stepData = await stepBlob.text();
      } catch (err) {
        console.warn('Could not serialize STEP for cloud save:', err);
      }
    }

    return {
      name,
      author,
      state3d: has3DData
        ? { w: W, h: H, d: D, geom: currentBrush.geometry.toJSON(), step: stepData }
        : null,
      state2d: has2DData
        ? { elements: cad2dEditor.elements, bounds: cad2dEditor.bounds }
        : null,
      script: scriptText,
      frontRotDeg,
      thumbnail: has3DData ? captureViewportThumbnail(renderer, scene, camera) : ''
    };
  },
  applyPayload: async (data) => {
    if (!data || typeof data !== 'object') return;
    if (data.script && scriptInput) {
      scriptInput.value = data.script;
      const rotSel = document.getElementById('script-front-rot');
      if (rotSel && data.frontRotDeg !== undefined) {
        rotSel.value = String(data.frontRotDeg);
      }
    }
    if (data.state2d && Array.isArray(data.state2d.elements)) {
      cad2dEditor.loadSavedElements(data.state2d.elements, data.state2d.bounds);
      cad2dEditor.triggerAutoSave();
    }
    if (data.state3d && (data.state3d.geom || data.state3d.step)) {
      await applyLoaded3DState(data.state3d);
      if (appMode !== '3d') switchTo3D();
    } else if (data.state2d && Array.isArray(data.state2d.elements) && data.state2d.elements.length > 0) {
      if (appMode !== '2d') switchTo2D();
    }
  }
});

// Initialize OpenCascade (replicad) B-Rep WASM kernel
const occtStatusEl = document.getElementById('occt-kernel-status');
initOCCT()
  .then(() => {
    if (occtStatusEl) {
      occtStatusEl.textContent = '✓ OpenCascade B-Rep';
      occtStatusEl.style.color = '#34d399';
    }
    if (!isRestoredFromAutoSave && typeof history !== 'undefined' && history.length <= 1 && currentBrush && !currentBrush.userData?.isBRep) {
      const brepBlock = cad.createBaseBlock(W, H, D);
      history[0] = brepBlock;
      setModel(brepBlock, false);
    }
  })
  .catch((err) => {
    if (occtStatusEl) {
      occtStatusEl.textContent = '⚠ B-Rep fallback (CSG)';
      occtStatusEl.style.color = '#f87171';
    }
    console.warn('OCCT init failed, using mesh CSG fallback:', err);
  });

// On-demand Rendering & Tối ưu hiệu năng / giảm giật lag
let needsRender = true;
setRenderCallback(() => {
  needsRender = true;
});

controls.addEventListener('change', () => {
  needsRender = true;
});

// Animation loop tiết kiệm GPU / CPU (chỉ render khi camera di chuyển hoặc scene thay đổi)
let idleCounter = 0;
function animate() {
  requestAnimationFrame(animate);
  const controlsMoved = controls.update();
  if (controlsMoved) {
    needsRender = true;
    idleCounter = 10; // Giữ render thêm vài frames sau khi buông chuột để damping dừng mượt mà
  } else if (idleCounter > 0) {
    needsRender = true;
    idleCounter--;
  }

  if (needsRender) {
    renderer.render(scene, camera);
    needsRender = false;
  }
}
animate();
