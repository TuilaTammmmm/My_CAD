import { DXFExporter } from './dxf-exporter.js';

function defaultDownloadBlob(blob, filename) {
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
 * Xuất mô hình 3D sang AutoCAD (tỉ lệ 1 ô lưới = 10mm).
 * Ưu tiên xuất .STEP (.stp) từ nhân OpenCascade/replicad để giữ nguyên hình tròn thật
 * và tạo 3DSOLID chỉnh sửa được khi dùng lệnh IMPORT trong AutoCAD.
 * Nếu khối chỉ có dữ liệu lưới mesh, tự động fallback sang .DXF 3D (3DFACE).
 */
export async function exportAutoCAD3D(brush, filenameBase = 'autocad_3d_model', deps = {}) {
  if (!brush) {
    throw new Error('Không có mô hình 3D để xuất.');
  }

  const downloadBlob = deps.downloadBlob || defaultDownloadBlob;
  const download3DFaceDXF = deps.download3DFaceDXF || ((geom, name, scale) => DXFExporter.download3DFaceDXF(geom, name, scale));
  const scale = 10;

  const replicadShape = brush._replicadShape || brush.userData?.replicadShape;
  if (replicadShape && typeof replicadShape.blobSTEP === 'function') {
    try {
      const scaledShape = typeof replicadShape.clone === 'function'
        ? replicadShape.clone().scale(scale)
        : replicadShape;
      const blob = await scaledShape.blobSTEP();
      const filename = `${filenameBase}.stp`;
      downloadBlob(blob, filename);
      return { format: 'step', filename, fallback: false };
    } catch (err) {
      console.warn('STEP export failed, falling back to 3DFACE DXF:', err);
    }
  }

  if (!brush.geometry) {
    throw new Error('Mô hình không có dữ liệu hình học để xuất AutoCAD 3D.');
  }

  const filename = `${filenameBase}_3d.dxf`;
  download3DFaceDXF(brush.geometry, filename, scale);
  return { format: 'dxf', filename, fallback: true };
}
