const test = require('node:test');
const assert = require('node:assert/strict');
const { exportDirectory, manageExports } = require('../cloudfunctions/piggymiExport/export-history.js');

const owner = 'wx-alice';
const directory = exportDirectory(owner);
const filename = char => char.repeat(64) + '.docx';

test('lists already existing Word exports for the current account, newest first', async () => {
  const older = filename('a');
  const newer = filename('b');
  const ranged = '2026-11-03_2026-12-07-' + filename('c');
  const all = 'all-' + filename('d');
  const storage = {
    async listDirectoryFiles(prefix) {
      assert.equal(prefix, directory);
      return [
        { Key: directory + ranged, LastModified: '2026-12-10T00:00:00Z', Size: '33' },
        { Key: directory + all, LastModified: '2026-12-11T00:00:00Z', Size: '44' },
        { Key: directory + older, LastModified: '2026-12-08T00:00:00Z', Size: '11' },
        { Key: directory + newer, LastModified: '2026-12-09T00:00:00Z', Size: '22' },
        { Key: exportDirectory('wx-bob') + newer },
        { Key: directory + 'subfolder/' + newer },
        { Key: directory + 'image.jpg' }
      ];
    }
  };
  const result = await manageExports(() => storage, owner, { action: 'history.list' });
  assert.deepEqual(result.items.map(item => [item.name, item.size, item.dateScope]), [
    [all, 44, 'all'], [ranged, 33, 'range'], [newer, 22, 'legacy'], [older, 11, 'legacy']
  ]);
  assert.deepEqual(result.items[1].range, { startDate: '2026-11-03', endDate: '2026-12-07' });
});

test('a link and deletion are scoped to the exact requested export under the owner directory', async () => {
  const name = '2026-11-03_2026-12-07-' + filename('c');
  const calls = [];
  const storage = {
    async getTemporaryUrl(options) {
      calls.push(options);
      return [{ url: 'https://example.test/file' }];
    },
    async deleteFile(paths) { calls.push(paths); }
  };
  assert.deepEqual(await manageExports(() => storage, owner, { action: 'history.download', name }), {
    url: 'https://example.test/file'
  });
  assert.deepEqual(await manageExports(() => storage, owner, { action: 'history.delete', name }), { deleted: true });
  assert.deepEqual(calls, [[{ cloudPath: directory + name, maxAge: 900 }], [directory + name]]);
});

test('invalid names and actions are rejected before accessing storage', async () => {
  const getStorage = () => { assert.fail('Invalid requests must never access storage'); };
  const badNames = ['../wx-bob/' + filename('a'), directory + filename('a'), filename('a') + '\n', '*',
    '2026-02-30_2026-03-01-' + filename('a'), '2026-03-03_2026-03-01-' + filename('a')];
  for (const name of badNames) {
    await assert.rejects(manageExports(getStorage, owner, { action: 'history.delete', name }), { code: 'INVALID_INPUT' });
    await assert.rejects(manageExports(getStorage, owner, { action: 'history.download', name }), { code: 'INVALID_INPUT' });
  }
  await assert.rejects(manageExports(getStorage, owner, { action: 'history.deleteDirectory', name: filename('a') }), {
    code: 'INVALID_INPUT'
  });
});
