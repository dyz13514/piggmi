// 记录导出：云端生成 Word 文档，下载后按设备选择最合适的交付方式。
function sizeLabel(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
function isDesktop(platform) {
  try { const info = platform.getSystemInfoSync ? platform.getSystemInfoSync() : null; return !!(info && ['windows', 'mac'].includes(info.platform)); }
  catch (_) { return false; }
}
// 把临时文件固化到用户目录，避免预览慢时临时文件被回收。
function persist(platform, tempFilePath) {
  const root = platform.env && platform.env.USER_DATA_PATH;
  if (!root || !platform.getFileSystemManager) return tempFilePath;
  try {
    const fs = platform.getFileSystemManager(), filePath = `${root}/piggymi-records.docx`;
    try { fs.unlinkSync(filePath); } catch (_) {}
    fs.copyFileSync(tempFilePath, filePath);
    return filePath;
  } catch (_) { return tempFilePath; }
}
function friendly(error) {
  const text = `${error.message || ''} ${error.errCode || ''}`;
  if (/CLOUD_FUNCTION_NOT_EXIST|not found|FUNCTION_NOT_FOUND|-404011/i.test(text)) return '导出服务还没有部署到云端，请先完成部署。';
  return error.message || '导出未完成，请重试。';
}
async function copyDownloadLink(page, platform, state) {
  const fileID = page.data.exportDone && page.data.exportDone.linkFileID;
  if (!fileID) return;
  try {
    if (page.data.exportDone.linkUrl) {
      await platform.setClipboardData({data:page.data.exportDone.linkUrl});
      return;
    }
    const result = await platform.cloud.getTempFileURL({ fileList: [fileID], config: { env: state.env } });
    const link = result.fileList && result.fileList[0] && result.fileList[0].tempFileURL;
    if (!link) throw Error('Missing download link');
    await platform.setClipboardData({ data: link });
    platform.showToast?.({ title: '已复制，请用浏览器下载', icon: 'none' });
  } catch (_) {
    platform.showToast?.({ title: '链接复制失败，请重试', icon: 'none' });
  }
}
function deliver(platform, filePath) {
  const toast = value => { if (platform.showToast) platform.showToast({ ...value, icon: value.icon || 'none' }); };
  const preview = () => {
    if (!platform.openDocument) { toast({ title: '文档已生成，请打开预览后保存。' }); return; }
    platform.openDocument({ filePath, fileType: 'docx', showMenu: true, fail: () => toast({ title: '文档预览未打开，请重试。' }) });
  };
  if (isDesktop(platform) && platform.saveFileToDisk) {
    platform.saveFileToDisk({ filePath, success: () => toast({ title: '已保存到电脑' }), fail: preview });
    return;
  }
  preview();
}
async function run(page, platform, app, { dateRange, active = () => true } = {}) {
  const state = app.globalData;
  if (state.dataMode !== 'cloud') { if (platform.showToast) platform.showToast({ title: '本地演示模式不支持导出', icon: 'none' }); return; }
  if (page.data.busy || page.data.loading || page.data.exporting) return;
  if (!page.data.space) { page.setData({ error: '先创建或加入你们的空间，再导出记录。' }); return; }
  if (!platform.cloud || !platform.cloud.callFunction || !platform.cloud.downloadFile) { page.setData({ error: '当前环境无法连接云端，请重试。' }); return; }
  const parts = (page.data.exportParts || require('../domain/handbook.js').parts).filter(item => item.checked).map(item => item.key);
  if (!parts.length) { page.setData({error:'请至少选择一项手账内容。'}); return; }
  page.setData({ exporting: true, exportNote: '正在云端生成 Word 文档，内容多时需要一点时间…', error: '', exportDone: null });
  try {
    const data = { action: 'generate', parts, includeComments: page.data.hasJournal !== false && page.data.exportComments !== false };
    if (dateRange) data.dateRange = dateRange;
    const response = await platform.cloud.callFunction({ name: 'piggymiExport', data, config: { env: state.env } });
    if (!active()) return;
    const result = response && response.result;
    if (!result || typeof result.ok !== 'boolean' || (!result.ok && !result.error)) throw Error('Invalid cloud response');
    if (!result.ok) {
      if (result.error.code === 'INVALID_INPUT' && result.error.message === '请选择一份有效的导出文件。') {
        throw Error('云端导出服务需要更新后才能生成手账。');
      }
      throw Object.assign(Error(result.error.message), { code: result.error.code });
    }
    const info = result.data;
    const exportDone = { size: info.size, sizeLabel: sizeLabel(info.size), generatedLabel: info.generatedLabel, skippedPhotos: info.skippedPhotos || 0 };
    const downloadable = { ...exportDone, linkFileID: info.fileID, linkUrl: info.url };
    if (info.size > 10 * 1024 * 1024) {
      page.setData({ exporting: false, exportNote: '', exportDone: downloadable });
      return true;
    }
    page.setData({ exportNote: '文档已生成，正在下载…', exportDone: downloadable });
    let timer;
    let download;
    try {
      download = await Promise.race([
        info.url ? new Promise((resolve,reject) => platform.downloadFile({url:info.url,success:resolve,fail:reject})) : platform.cloud.downloadFile({ fileID: info.fileID, config: { env: state.env } }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Error('download timeout')), 25000); })
      ]);
    } catch (_) {
      if (active()) page.setData({ exporting: false, exportNote: '小程序内下载未完成，可复制链接到浏览器下载。' });
      return true;
    } finally {
      clearTimeout(timer);
    }
    if (!active()) return;
    const filePath = persist(platform, download.tempFilePath);
    page.setData({
      exporting: false, exportNote: '',
      exportDone
    });
    deliver(platform, filePath);
    return true;
  } catch (error) {
    if (active()) page.setData({ exporting: false, exportNote: '', error: friendly(error) });
  }
}
module.exports = { run, copyDownloadLink, sizeLabel };
