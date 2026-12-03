import test from 'node:test';
import assert from 'node:assert/strict';
import { exportAutoCAD3D } from '../src/autocad-3d-exporter.js';

test('exportAutoCAD3D clones _replicadShape, scales by 10, and exports .stp when B-Rep exists', async () => {
  let scaledBy = null;
  let downloadedName = null;
  const fakeShape = {
    blobSTEP() {
      return new Blob(['ISO-10303-21;']);
    },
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
