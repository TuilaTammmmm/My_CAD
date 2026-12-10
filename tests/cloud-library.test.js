import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseLibraryTagFromUrl,
  findCloudModelByTag,
  buildLibraryShareUrl
} from '../src/cloud-library.js';

test('parseLibraryTagFromUrl extracts lib, model, tag, or id from query string or hash', () => {
  assert.equal(parseLibraryTagFromUrl('?lib=1741234567890-a1b2c3d4', ''), '1741234567890-a1b2c3d4');
  assert.equal(parseLibraryTagFromUrl('?model=G%E1%BB%91i%20%C4%91%E1%BB%A1', ''), 'Gối đỡ');
  assert.equal(parseLibraryTagFromUrl('?tag=bai1', ''), 'bai1');
  assert.equal(parseLibraryTagFromUrl('?id=abc123', ''), 'abc123');
  assert.equal(parseLibraryTagFromUrl('', '#lib=from-hash'), 'from-hash');
  assert.equal(parseLibraryTagFromUrl('', '#?model=hash-query'), 'hash-query');
  assert.equal(parseLibraryTagFromUrl('', ''), '');
});

test('findCloudModelByTag matches by exact id first, then case-insensitive name', () => {
  const models = [
    { id: '111-aaa', name: 'Gối đỡ trục Ø30' },
    { id: '222-bbb', name: 'Bánh răng trụ' }
  ];

  assert.equal(findCloudModelByTag(models, '111-aaa')?.id, '111-aaa');
  assert.equal(findCloudModelByTag(models, 'gối đỡ trục ø30')?.id, '111-aaa');
  assert.equal(findCloudModelByTag(models, '  BÁNH RĂNG TRỤ  ')?.id, '222-bbb');
  assert.equal(findCloudModelByTag(models, 'khong-ton-tai'), null);
  assert.equal(findCloudModelByTag(models, ''), null);
});

test('buildLibraryShareUrl builds a ?lib= URL', () => {
  const url = buildLibraryShareUrl(
    { id: '1741234567890-a1b2c3d4', name: 'Gối đỡ' },
    { origin: 'https://mycad-one.vercel.app', pathname: '/' }
  );
  assert.equal(url, 'https://mycad-one.vercel.app/?lib=1741234567890-a1b2c3d4');
});
