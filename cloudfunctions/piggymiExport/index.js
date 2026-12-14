const cloud = require('wx-server-sdk');
const crypto = require('node:crypto');
const { DomainError } = require('./domain/errors.js');
const { selection, dateRange } = require('./domain/handbook.js');
const { assemble } = require('./domain/export.js');
const { hydrateAll } = require('./export-store.js');
const { exportDirectory, manageExports } = require('./export-history.js');
const { buildDocument, imageInfo } = require('./docx-builder.js');
const env = 'pigmi-d0g5ht6yl81820c77';
const appId = 'wx939892de89dfca16';
// 单次导出上限保护云函数内存与 60 秒超时；超出时提示清理而不是半途失败。
const LIMITS = { photos: 240, bytes: 96 * 1024 * 1024 };
cloud.init({ env });
let historyStorage;
function getHistoryStorage() {
  if (!historyStorage) {
    const CloudBase = require('@cloudbase/manager-node');
    historyStorage = CloudBase.init({ envId: env }).storage;
  }
  return historyStorage;
}
function userIdentity(wx) {
  if (!wx || wx.APPID !== appId || typeof wx.OPENID !== 'string' || !wx.OPENID || (wx.SOURCE && !['wx_client', 'wx_devtools'].includes(wx.SOURCE))) throw new DomainError('UNAUTHORIZED', '请从绑定的微信小程序访问。');
  return 'wx-' + crypto.createHash('sha256').update(`${appId}:${wx.OPENID}`).digest('hex');
}
// 信件照片以 base64 存在数据库；普通照片从私有云存储按 fileID 下载后内嵌。
async function loadImages(cloudSdk, photos) {
  const images = new Map(), queue = photos.slice();
  const worker = async () => {
    for (;;) {
      const photo = queue.pop();
      if (!photo) return;
      try {
        const buffer = photo.encoded ? Buffer.from(photo.encoded, 'base64') : (await cloudSdk.downloadFile({ fileID: photo.path })).fileContent;
        if (imageInfo(buffer)) images.set(photo._id, buffer);
      } catch (_) { /* 单张读取失败跳过，不中断整个导出 */ }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return images;
}
exports.main = async (event = {}) => {
  const isHistory = !!event.action && event.action !== 'generate';
  try {
    const files = process.env.CLOUDBASE_APIKEY ? require('./private-storage').storage(env) : cloud;
    const userId = userIdentity(cloud.getWXContext());
    if (isHistory) {
      const data = await manageExports(files === cloud ? getHistoryStorage : () => files, userId, event);
      return { ok: true, data };
    }
    const parts = [...selection(event.parts)].sort();
    const range = dateRange(event.dateRange);
    const db = cloud.database();
    const state = await hydrateAll(db, userId, range);
    const model = await assemble({ read: () => state }, { userId }, { clock: { now: () => Date.now() } }, parts, event.dateRange);
    if (model.photos.length > LIMITS.photos) {
      return { ok: false, error: { code: 'EXPORT_TOO_LARGE', message: `这次导出需要嵌入 ${model.photos.length} 张照片，超过单次 ${LIMITS.photos} 张的上限。请缩短日期段或减少所选内容。` } };
    }
    const images = await loadImages(files, model.photos);
    let bytes = 0;
    for (const buffer of images.values()) bytes += buffer.length;
    if (bytes > LIMITS.bytes) {
      return { ok: false, error: { code: 'EXPORT_TOO_LARGE', message: `照片总量约 ${Math.round(bytes / 1048576)} MB，超过单次导出上限。请缩短日期段或减少所选内容。` } };
    }
    const document = await buildDocument(model, images, { includeComments: event.includeComments !== false });
    // 每次生成保留独立副本，文件名同时为历史列表提供日期范围。
    const prefix = range ? `${range.startDate}_${range.endDate}` : 'all';
    const name = `${prefix}-${crypto.randomBytes(32).toString('hex')}.docx`;
    const uploaded = await files.uploadFile({
      cloudPath: exportDirectory(userId) + name,
      fileContent: document
    });
    return {
      ok: true, data: {
        fileID: uploaded.fileID, url: uploaded.url, size: document.length, generatedLabel: model.generatedLabel,
        stats: model.stats, skippedPhotos: model.photos.length - images.size
      }
    };
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: { code: error.code, message: error.message.replace(/本地/g, '云端') } };
    console.error('piggymiExport failed', error.code || error.errCode || error.name || 'Error');
    return { ok: false, error: { code: 'CLOUD_OPERATION_FAILED', message: isHistory ? '导出历史操作未完成，请稍后重试。' : '导出未完成，请稍后重试。' } };
  }
};
