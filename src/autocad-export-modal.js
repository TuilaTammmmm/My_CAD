/**
 * Hộp thoại chọn thành phần trước khi xuất bản vẽ AutoCAD 2D (.DXF)
 * Dùng cho cả chế độ 2D (từ mặt phẳng 2D) và 3D -> 2D (3 hình chiếu vuông góc).
 */
export function openAutoCADExportModal({ mode = '2d', summary = {}, onConfirm }) {
  let modal = document.getElementById('autocad-export-modal');
  const backdrop = document.getElementById('modal-backdrop');

  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'autocad-export-modal';
    modal.className = 'autocad-export-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
  }

  const is2D = mode === '2d';
  const items = is2D
    ? [
        { key: 'includeVisible', label: `Nét thấy (${summary.visibleCount ?? 0})`, checked: (summary.visibleCount ?? 0) > 0, disabled: (summary.visibleCount ?? 0) === 0 },
        { key: 'includeHidden', label: `Nét khuất (${summary.hiddenCount ?? 0})`, checked: (summary.hiddenCount ?? 0) > 0, disabled: (summary.hiddenCount ?? 0) === 0 },
        { key: 'includeCircles', label: `Đường tròn / Cung tròn (${summary.circleArcCount ?? 0})`, checked: (summary.circleArcCount ?? 0) > 0, disabled: (summary.circleArcCount ?? 0) === 0 },
        { key: 'includeDims', label: `Kích thước & Ghi chú (${summary.dimCount ?? 0})`, checked: (summary.dimCount ?? 0) > 0, disabled: (summary.dimCount ?? 0) === 0 },
        { key: 'includeTitleBlock', label: 'Khung tên A4 (297×210 mm)', checked: true, disabled: false }
      ]
    : [
        { key: 'includeFront', label: 'Hình chiếu đứng', checked: true, disabled: false },
        { key: 'includeTop', label: 'Hình chiếu bằng', checked: true, disabled: false },
        { key: 'includeSide', label: 'Hình chiếu cạnh', checked: true, disabled: false },
        { key: 'includeVisible', label: 'Nét thấy (NET_THAY)', checked: true, disabled: false },
        { key: 'includeHidden', label: 'Nét khuất (NET_KHUAT)', checked: true, disabled: false },
        { key: 'includeTitleBlock', label: 'Khung tên A4 (297×210 mm)', checked: true, disabled: false }
      ];

  const title = is2D ? 'Xuất AutoCAD 2D (.DXF)' : 'Xuất 3 Hình Chiếu AutoCAD 2D (.DXF)';
  const subtitle = is2D
    ? 'Chọn các thành phần đang có trên mặt phẳng 2D muốn đưa vào file DXF (tỉ lệ 1 ô = 10mm):'
    : 'Chọn các hình chiếu và lớp nét muốn xuất từ mô hình 3D sang AutoCAD (tỉ lệ 1 ô = 10mm):';

  modal.innerHTML = `
    <div class="autocad-export-header">
      <h3>${title}</h3>
      <p>${subtitle}</p>
    </div>
    <div class="autocad-export-list">
      ${items.map((item) => `
        <label class="autocad-export-item ${item.disabled ? 'is-disabled' : ''}">
          <input type="checkbox" data-key="${item.key}" ${item.checked ? 'checked' : ''} ${item.disabled ? 'disabled' : ''}>
          <span>${item.label}</span>
        </label>
      `).join('')}
    </div>
    <div class="autocad-export-actions">
      <button type="button" class="autocad-btn-cancel" id="autocad-export-cancel">Hủy</button>
      <button type="button" class="autocad-btn-confirm" id="autocad-export-confirm">Xuất file .DXF</button>
    </div>
  `;

  const checkboxes = Array.from(modal.querySelectorAll('input[type="checkbox"]'));
  const confirmBtn = modal.querySelector('#autocad-export-confirm');
  const cancelBtn = modal.querySelector('#autocad-export-cancel');

  const syncConfirmState = () => {
    const state = {};
    for (const cb of checkboxes) {
      state[cb.dataset.key] = cb.checked;
    }
    if (is2D) {
      const anyChecked = Object.values(state).some(Boolean);
      confirmBtn.disabled = !anyChecked;
    } else {
      const hasView = state.includeFront || state.includeTop || state.includeSide;
      const hasLayer = state.includeVisible || state.includeHidden;
      confirmBtn.disabled = !(hasView && hasLayer);
    }
  };

  checkboxes.forEach((cb) => cb.addEventListener('change', syncConfirmState));
  syncConfirmState();

  const close = () => {
    modal.style.display = 'none';
    if (backdrop) {
      backdrop.style.display = 'none';
      backdrop.setAttribute('aria-hidden', 'true');
    }
    document.removeEventListener('keydown', onKeyDown);
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') close();
  };

  cancelBtn.addEventListener('click', close);
  if (backdrop) {
    backdrop.style.display = 'block';
    backdrop.setAttribute('aria-hidden', 'false');
    backdrop.addEventListener('click', close, { once: true });
  }
  document.addEventListener('keydown', onKeyDown);

  confirmBtn.addEventListener('click', () => {
    const selected = {};
    for (const cb of checkboxes) {
      selected[cb.dataset.key] = cb.checked;
    }
    close();
    if (typeof onConfirm === 'function') {
      onConfirm(selected);
    }
  });

  modal.style.display = 'flex';
}
