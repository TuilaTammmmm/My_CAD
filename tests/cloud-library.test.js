import test from 'node:test';
import assert from 'node:assert/strict';
import {
  slugifyModelName,
  parseLibraryTagFromUrl,
  findCloudModelByTag,
  buildLibraryShareUrl
} from '../src/cloud-library.js';

test('slugifyModelName normalizes Vietnamese model names into clean ASCII slugs', () => {
  assert.equal(slugifyModelName('Gối đỡ trục Ø30'), 'goi-do-truc-o30');
  assert.equal(slugifyModelName('  Bánh răng trụ #1  '), 'banh-rang-tru-1');
  assert.equal(slugifyModelName('Đế máy CNC'), 'de-may-cnc');
});

test('parseLibraryTagFromUrl extracts tag from /lib/<slug>, query string, or hash', () => {
  assert.equal(parseLibraryTagFromUrl('', '', '/lib/goi-do-truc-o30'), 'goi-do-truc-o30');
  assert.equal(parseLibraryTagFromUrl('?lib=1741234567890-a1b2c3d4', '', '/'), '1741234567890-a1b2c3d4');
  assert.equal(parseLibraryTagFromUrl('?m=bai-1', '', '/'), 'bai-1');
  assert.equal(parseLibraryTagFromUrl('?model=G%E1%BB%91i%20%C4%91%E1%BB%A1', '', '/'), 'Gối đỡ');
  assert.equal(parseLibraryTagFromUrl('?tag=bai1', '', '/'), 'bai1');
  assert.equal(parseLibraryTagFromUrl('?id=abc123', '', '/'), 'abc123');
  assert.equal(parseLibraryTagFromUrl('', '#lib=from-hash', '/'), 'from-hash');
  assert.equal(parseLibraryTagFromUrl('', '#?model=hash-query', '/'), 'hash-query');
  assert.equal(parseLibraryTagFromUrl('', '', '/'), '');
});

test('findCloudModelByTag matches by exact id, case-insensitive name, or slug', () => {
  const models = [
    { id: '111-aaa', name: 'Gối đỡ trục Ø30' },
    { id: '222-bbb', name: 'Bánh răng trụ' }
  ];

  assert.equal(findCloudModelByTag(models, '111-aaa')?.id, '111-aaa');
  assert.equal(findCloudModelByTag(models, 'gối đỡ trục ø30')?.id, '111-aaa');
  assert.equal(findCloudModelByTag(models, 'goi-do-truc-o30')?.id, '111-aaa');
  assert.equal(findCloudModelByTag(models, 'banh-rang-tru')?.id, '222-bbb');
  assert.equal(findCloudModelByTag(models, 'khong-ton-tai'), null);
  assert.equal(findCloudModelByTag(models, ''), null);
});

test('buildLibraryShareUrl builds a clean /lib/<slug> URL', () => {
  const url = buildLibraryShareUrl(
    { id: '1741234567890-a1b2c3d4', name: 'Gối đỡ trục Ø30' },
    { origin: 'https://mycad-one.vercel.app', pathname: '/' }
  );
  assert.equal(url, 'https://mycad-one.vercel.app/lib/goi-do-truc-o30');
});
