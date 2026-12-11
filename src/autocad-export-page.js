import {
  generateAutoCAD2DGuide,
  generateAutoCADMultiViewGuide,
  generateAutoCAD3DGuide
} from './autocad-guide-generator.js';

function downloadTextFile(text, filename) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
  if (btn) {
    const orig = btn.textContent;
    btn.textContent = 'Đã copy!';
    setTimeout(() => {
      btn.textContent = orig;
    }, 1500);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Mở trang riêng toàn màn hình để chọn thành phần xuất AutoCAD,
 * xem hướng dẫn từng bước và code lệnh AutoCAD (.SCR) tương ứng.
 */
export function openAutoCADExportPage({
  mode = '2d', // '2d' | '3d-to-2d' | '3d'
  summary = {},
  planeData = null,
  projections = null,
  replicadShape = null,
  bounds = { w: 60, h: 40, d: 40 },
  operations = [],
  hasBRep = false,
  onDownloadFile
}) {
  let page = document.getElementById('autocad-export-page');
  if (!page) {
    page = document.createElement('div');
    page.id = 'autocad-export-page';
    page.className = 'autocad-export-page';
    document.body.appendChild(page);
  }

  const getItems = () => {
    if (mode === '2d') {
      return [
        { key: 'includeSetup', label: 'Thiết lập đơn vị (mm) & Layer chuẩn', checked: true, disabled: false },
        { key: 'includeVisible', label: `Nét thấy (${summary.visibleCount ?? 0})`, checked: (summary.visibleCount ?? 0) > 0, disabled: (summary.visibleCount ?? 0) === 0 },
        { key: 'includeHidden', label: `Nét khuất (${summary.hiddenCount ?? 0})`, checked: (summary.hiddenCount ?? 0) > 0, disabled: (summary.hiddenCount ?? 0) === 0 },
        { key: 'includeCircles', label: `Đường tròn / Cung tròn thật (${summary.circleArcCount ?? 0})`, checked: (summary.circleArcCount ?? 0) > 0, disabled: (summary.circleArcCount ?? 0) === 0 },
        { key: 'includeDims', label: `Kích thước & Ghi chú (${summary.dimCount ?? 0})`, checked: (summary.dimCount ?? 0) > 0, disabled: (summary.dimCount ?? 0) === 0 },
        { key: 'includeTitleBlock', label: 'Khung tên A4 (297×210 mm)', checked: true, disabled: false }
      ];
    }
    if (mode === '3d-to-2d') {
      return [
        { key: 'includeSetup', label: 'Thiết lập đơn vị (mm) & Layer', checked: true, disabled: false },
        { key: 'includeFront', label: 'Hình chiếu đứng', checked: true, disabled: false },
        { key: 'includeTop', label: 'Hình chiếu bằng', checked: true, disabled: false },
        { key: 'includeSide', label: 'Hình chiếu cạnh', checked: true, disabled: false },
        { key: 'includeVisible', label: 'Nét thấy (NET_THAY)', checked: true, disabled: false },
        { key: 'includeHidden', label: 'Nét khuất (NET_KHUAT)', checked: true, disabled: false },
        { key: 'includeTitleBlock', label: 'Khung tên A4 (297×210 mm)', checked: true, disabled: false }
      ];
    }
    const realOpsCount = operations.filter((o) => o && o.type !== 'baseBox').length;
    return [
      { key: 'includeSetup', label: 'Thiết lập 3D Modeling & đơn vị (mm)', checked: true, disabled: false },
      { key: 'includeBaseBox', label: `Khung bao / Phôi cơ sở (${bounds.w}×${bounds.d}×${bounds.h} mm)`, checked: true, disabled: false },
      { key: 'includeOperations', label: realOpsCount > 0 ? `Các lệnh cắt / khoan lỗ / bo góc (${realOpsCount} bước)` : 'Biên dạng 2D (Top/Front) & các lỗ/trụ B-Rep', checked: true, disabled: false },
      { key: 'includeVisualStyle', label: 'Căn khung & bật lại bắt điểm OSNAP', checked: true, disabled: false }
    ];
  };

  const titleMap = {
    '2d': 'Xuất & Hướng dẫn AutoCAD 2D',
    '3d-to-2d': 'Xuất & Hướng dẫn 3 Hình Chiếu AutoCAD 2D',
    '3d': 'Xuất & Hướng dẫn AutoCAD 3D (3DSOLID)'
  };
  const fileBtnTextMap = {
    '2d': 'Tải file .DXF',
    '3d-to-2d': 'Tải file .DXF',
    '3d': hasBRep ? 'Tải file .STP (3DSOLID thật)' : 'Tải file 3D (.DXF)'
  };
  const statusBanner = mode === '3d'
    ? (hasBRep
        ? '<div class="acad-status acad-status-ok">Khối 3D có dữ liệu B-Rep (OpenCASCADE) — xuất .STP giữ nguyên hình tròn &amp; 3DSOLID thật trong AutoCAD.</div>'
        : '<div class="acad-status acad-status-warn">Khối 3D hiện thiếu B-Rep (nếu tải .DXF sẽ là lưới 3DFACE). Bạn nên dùng <strong>Script .SCR</strong> hoặc làm theo các bước bên phải để AutoCAD tạo khối 3DSOLID thật.</div>')
    : '<div class="acad-status acad-status-ok">Đường tròn &amp; cung tròn được giữ ở dạng thực thể <strong>CIRCLE / ARC</strong> thật (tỉ lệ 1:1 mm).</div>';

  const items = getItems();

  page.innerHTML = `
    <header class="acad-page-header">
      <button type="button" class="acad-back-btn" id="acad-page-back">← Quay lại bản vẽ</button>
      <div class="acad-page-title">
        <h2>${titleMap[mode] || 'Xuất AutoCAD'}</h2>
        <span>Chọn các thành phần muốn xuất và xem lần lượt từng bước lệnh trong AutoCAD</span>
      </div>
    </header>

    <div class="acad-page-body">
      <aside class="acad-page-sidebar">
        ${statusBanner}
        <div class="acad-panel-card">
          <h3>1. Chọn thành phần xuất</h3>
          <div class="acad-check-list" id="acad-check-list">
            ${items.map((item) => `
              <label class="acad-check-item ${item.disabled ? 'is-disabled' : ''}">
                <input type="checkbox" data-key="${item.key}" ${item.checked ? 'checked' : ''} ${item.disabled ? 'disabled' : ''}>
                <span>${item.label}</span>
              </label>
            `).join('')}
          </div>
        </div>

        <div class="acad-panel-card">
          <h3>2. Tải về hoặc Copy Code</h3>
          <div class="acad-action-stack">
            <button type="button" class="acad-btn acad-btn-primary" id="acad-btn-download-file">${fileBtnTextMap[mode]}</button>
            <button type="button" class="acad-btn acad-btn-secondary" id="acad-btn-download-scr">Tải Script AutoCAD (.SCR)</button>
            <button type="button" class="acad-btn acad-btn-ghost" id="acad-btn-copy-all">Copy toàn bộ Code (.SCR)</button>
          </div>
          <p class="acad-hint">
            <strong>Cách chạy file .SCR trong AutoCAD:</strong><br>
            Mở AutoCAD → gõ lệnh <code>SCRIPT</code> → chọn file <code>.scr</code> vừa tải về. AutoCAD sẽ tự chạy lần lượt từng lệnh để dựng hình thật.
          </p>
        </div>
      </aside>

      <main class="acad-page-main">
        <div class="acad-steps-header">
          <h3>Hướng dẫn &amp; Code lần lượt trong AutoCAD</h3>
          <span class="acad-step-count" id="acad-step-count">0 bước</span>
        </div>
        <div class="acad-steps-list" id="acad-steps-list"></div>
      </main>
    </div>
  `;

  const checkboxes = Array.from(page.querySelectorAll('#acad-check-list input[type="checkbox"]'));
  const stepsListEl = page.querySelector('#acad-steps-list');
  const stepCountEl = page.querySelector('#acad-step-count');
  const downloadFileBtn = page.querySelector('#acad-btn-download-file');
  const downloadScrBtn = page.querySelector('#acad-btn-download-scr');
  const copyAllBtn = page.querySelector('#acad-btn-copy-all');
  const backBtn = page.querySelector('#acad-page-back');

  let currentGuide = { steps: [], scriptText: '' };

  const getSelectedOptions = () => {
    const opts = {};
    for (const cb of checkboxes) {
      opts[cb.dataset.key] = cb.checked;
    }
    return opts;
  };

  const renderSteps = () => {
    const opts = getSelectedOptions();
    if (mode === '2d') {
      currentGuide = generateAutoCAD2DGuide(planeData, opts);
    } else if (mode === '3d-to-2d') {
      currentGuide = generateAutoCADMultiViewGuide(projections, opts);
    } else {
      currentGuide = generateAutoCAD3DGuide({ bounds, operations, replicadShape, projections, options: opts });
    }

    const steps = currentGuide.steps || [];
    stepCountEl.textContent = `${steps.length} bước`;

    if (steps.length === 0) {
      stepsListEl.innerHTML = '<div class="acad-empty">Hãy chọn ít nhất 1 thành phần ở cột bên trái để xem hướng dẫn và code AutoCAD.</div>';
      downloadScrBtn.disabled = true;
      copyAllBtn.disabled = true;
      return;
    }

    downloadScrBtn.disabled = false;
    copyAllBtn.disabled = false;

    stepsListEl.innerHTML = steps.map((step, idx) => `
      <section class="acad-step-card">
        <div class="acad-step-top">
          <div class="acad-step-badge">Bước ${idx + 1}</div>
          <div class="acad-step-meta">
            <h4>${escapeHtml(step.title)}</h4>
            <div class="acad-step-tools">
              <span class="acad-pill">Lệnh: <code>${escapeHtml(step.command)}</code></span>
              <span class="acad-pill-muted">${escapeHtml(step.toolPath)}</span>
            </div>
          </div>
          <button type="button" class="acad-copy-step-btn" data-step-idx="${idx}">Copy bước ${idx + 1}</button>
        </div>
        <p class="acad-step-desc">${escapeHtml(step.description)}</p>
        <pre class="acad-code-block"><code>${escapeHtml(step.code)}</code></pre>
      </section>
    `).join('');

    stepsListEl.querySelectorAll('.acad-copy-step-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.stepIdx);
        const step = currentGuide.steps[i];
        if (step) copyText(step.code, btn);
      });
    });
  };

  checkboxes.forEach((cb) => cb.addEventListener('change', renderSteps));
  renderSteps();

  const closePage = () => {
    page.style.display = 'none';
    document.removeEventListener('keydown', onKeyDown);
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') closePage();
  };

  backBtn.addEventListener('click', closePage);
  document.addEventListener('keydown', onKeyDown);

  copyAllBtn.addEventListener('click', () => {
    copyText(currentGuide.scriptText, copyAllBtn);
  });

  downloadScrBtn.addEventListener('click', () => {
    const suffix = mode === '3d' ? '3d' : '2d';
    downloadTextFile(currentGuide.scriptText, `autocad_script_${suffix}_${bounds.w}x${bounds.h}x${bounds.d}.scr`);
  });

  downloadFileBtn.addEventListener('click', async () => {
    if (typeof onDownloadFile === 'function') {
      downloadFileBtn.disabled = true;
      const orig = downloadFileBtn.textContent;
      downloadFileBtn.textContent = 'Đang xuất...';
      try {
        await onDownloadFile(getSelectedOptions());
      } finally {
        downloadFileBtn.disabled = false;
        downloadFileBtn.textContent = orig;
      }
    }
  });

  page.style.display = 'flex';
}
