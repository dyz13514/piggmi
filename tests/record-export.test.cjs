const test = require('node:test');
const assert = require('node:assert/strict');
const recordExport = require('../miniprogram/services/record-export.js');
const { createCouplePage } = require('../miniprogram/services/couple-page.js');
function cloudPlatform({ result, download = { tempFilePath: '/tmp/x.docx' }, desktop = false, openable = true } = {}) {
  const calls = { toasts: [] };
  const platform = {
    getSystemInfoSync: () => ({ platform: desktop ? 'windows' : 'ios' }),
    cloud: {
      callFunction: async options => { calls.function = options; return { result }; },
      downloadFile: async options => { calls.download = options; return download; }
    },
    getFileSystemManager: () => ({ copyFileSync: (from, to) => { calls.copy = [from, to]; }, unlinkSync: () => {} }),
    env: { USER_DATA_PATH: '/user' },
    openDocument: options => { calls.document = options; if (!openable && options.fail) options.fail(); },
    saveFileToDisk: options => { calls.saved = options; },
    showToast: value => calls.toasts.push(value)
  };
  return { platform, calls };
}
function pageOf(overrides = {}) {
  return { data: { busy: false, loading: false, exporting: false, space: { _id: 's' }, error: '', section: '' }, setData(patch) { Object.assign(this.data, patch); }, ...overrides };
}
const ok = { ok: true, data: { fileID: 'cloud://f', size: 2048, generatedLabel: '2027-01-15', stats: {}, skippedPhotos: 2 } };
const app = dataMode => ({ globalData: { dataMode, env: 'piggymi-env' } });
test('mobile export downloads, persists the file and opens preview with menu', async () => {
  const { platform, calls } = cloudPlatform({ result: ok });
  const page = pageOf();
  await recordExport.run(page, platform, app('cloud'));
  assert.equal(page.data.exporting, false);
  assert.deepEqual(page.data.exportDone, { size: 2048, sizeLabel: '2 KB', generatedLabel: '2027-01-15', skippedPhotos: 2 });
  assert.equal(calls.function.name, 'piggymiExport');
  assert.equal(calls.download.fileID, 'cloud://f');
  assert.equal(calls.copy[1], '/user/piggymi-records.docx');
  assert.equal(calls.document.filePath, '/user/piggymi-records.docx');
  assert.equal(calls.document.showMenu, true);
  assert.equal(calls.document.fileType, 'docx');
  assert.equal(calls.saved, undefined);
  assert.equal(page.data.error, '');
});
test('desktop export prefers saveFileToDisk and falls back to preview', async () => {
  const saved = cloudPlatform({ result: ok, desktop: true });
  await recordExport.run(pageOf(), saved.platform, app('cloud'));
  assert.equal(saved.calls.saved.filePath, '/user/piggymi-records.docx');
  assert.equal(saved.calls.document, undefined);
  const blocked = cloudPlatform({ result: ok, desktop: true });
  const page = pageOf();
  // 设备检测失败时退回预览路径。
  blocked.platform.getSystemInfoSync = () => { throw Error('unavailable'); };
  await recordExport.run(page, blocked.platform, app('cloud'));
  assert.equal(blocked.calls.document.filePath, '/user/piggymi-records.docx');
});
test('Word files within the inline limit still open in preview', async () => {
  const { platform, calls } = cloudPlatform({ result: { ok: true, data: { ...ok.data, size: 10 * 1024 * 1024 } } });
  const page = pageOf();
  await recordExport.run(page, platform, app('cloud'));
  assert.equal(page.data.exportDone.sizeLabel, '10.0 MB');
  assert.equal(calls.toasts.length, 0);
  assert.equal(calls.document.filePath, '/user/piggymi-records.docx');
});
test('oversized exports offer a temporary link only when requested', async () => {
  const { platform, calls } = cloudPlatform({ result: { ok: true, data: { ...ok.data, size: 70 * 1024 * 1024 } } });
  platform.cloud.getTempFileURL = async options => {
    calls.link = options;
    return { fileList: [{ tempFileURL: 'https://example.test/handbook.docx' }] };
  };
  platform.setClipboardData = async ({ data }) => { calls.clipboard = data; };
  const page = pageOf();
  await recordExport.run(page, platform, app('cloud'));
  assert.equal(page.data.exporting, false);
  assert.equal(page.data.exportDone.linkFileID, 'cloud://f');
  assert.equal(calls.download, undefined);
  assert.equal(calls.link, undefined);
  await recordExport.copyDownloadLink(page, platform, app('cloud').globalData);
  assert.deepEqual(calls.link.fileList, ['cloud://f']);
  assert.equal(calls.clipboard, 'https://example.test/handbook.docx');
});
test('cloud failures surface a friendly error and reset the busy state', async () => {
  const missing = cloudPlatform({ result: { ok: false, error: { code: 'EXPORT_TOO_LARGE', message: '照片太多。' } } });
  const page = pageOf();
  await recordExport.run(page, missing.platform, app('cloud'));
  assert.equal(page.data.exporting, false);
  assert.equal(page.data.error, '照片太多。');
  assert.ok(!page.data.exportDone);
  const notDeployed = cloudPlatform({});
  notDeployed.platform.cloud.callFunction = async () => { throw Object.assign(Error('cloud function not found'), { errCode: 'CLOUD_FUNCTION_NOT_EXIST' }); };
  await recordExport.run(page, notDeployed.platform, app('cloud'));
  assert.ok(page.data.error.includes('还没有部署'));
});
test('local demo mode and missing space refuse to export', async () => {
  const local = cloudPlatform({ result: ok });
  await recordExport.run(pageOf(), local.platform, app('local'));
  assert.equal(local.calls.function, undefined);
  assert.equal(local.calls.toasts.some(value => value.title.includes('本地演示')), true);
  const unpaired = cloudPlatform({ result: ok });
  const page = pageOf({ data: { busy: false, loading: false, exporting: false, space: null, error: '', section: '' } });
  await recordExport.run(page, unpaired.platform, app('cloud'));
  assert.ok(page.data.error.includes('空间'));
  assert.equal(unpaired.calls.function, undefined);
});
test('the We page opens the standalone export page', () => {
  const calls = [];
  const controller = createCouplePage({ navigateTo: options => calls.push(options.url) }, () => app('cloud'));
  const page = { ...controller, data: { ...controller.data, isCloud: true } };
  page.onOpenExport();
  assert.deepEqual(calls, ['/pages/export-history/index']);
});
test('generation sends the inclusive date range and ignores repeat taps while exporting', async () => {
  const { platform, calls } = cloudPlatform({ result: ok });
  const page = pageOf();
  const dateRange = { startDate: '2027-01-01', endDate: '2027-01-15' };
  const first = recordExport.run(page, platform, app('cloud'), { dateRange });
  const second = recordExport.run(page, platform, app('cloud'), { dateRange });
  assert.deepEqual(await Promise.all([first, second]), [true, undefined]);
  assert.equal(page.data.exporting, false);
  assert.equal(calls.function.data.action, 'generate');
  assert.deepEqual(calls.function.data.dateRange, dateRange);
});
