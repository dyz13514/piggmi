const crypto = require('node:crypto');
const { createActions } = require('./domain/actions.js');
const { DomainError } = require('./domain/errors.js');
const { createCloudStore } = require('./cloud-store.js');
const { mediaAction } = require('./media-actions.js');
const { createWeatherService } = require('./weather.js');
const { createDispatcher, NOTIFY_ACTIONS } = require('./notify-dispatch.js');
const weatherSharing = require('./domain/weather-sharing.js');
const WEATHER = new Set(['weather.current', 'weather.cities','weather.locate']);
const MEDIA = new Set(['media.prepare', 'media.complete', 'media.discard', 'avatar.prepare', 'avatar.complete', 'avatar.reset']);
function userIdentity(wx, appId) {
  if (!wx || wx.APPID !== appId || typeof wx.OPENID !== 'string' || !wx.OPENID || (wx.SOURCE && !['wx_client', 'wx_devtools'].includes(wx.SOURCE))) throw new DomainError('UNAUTHORIZED', '请从绑定的微信小程序访问。');
  return 'wx-' + crypto.createHash('sha256').update(`${appId}:${wx.OPENID}`).digest('hex');
}
async function resolveFiles(cloud, value) {
  const copy = JSON.parse(JSON.stringify(value)); const paths = new Set();
  function visit(node, replace) {
    if (!node || typeof node !== 'object') return;
    for (const [key, item] of Object.entries(node)) {
      if (['path', 'avatarPath','coverPath'].includes(key) && typeof item === 'string' && item.startsWith('cloud://')) { paths.add(item); if (replace) node[key] = replace.get(item) || ''; }
      else if (['_rev', '_openid'].includes(key)) delete node[key]; else visit(item, replace);
    }
  }
  visit(copy); const urls = new Map(), list = [...paths];
  for (let offset = 0; offset < list.length; offset += 50) {
    const result = await cloud.getTempFileURL({ fileList: list.slice(offset, offset + 50) });
    for (const file of result.fileList || []) if (file.status === 0 && file.tempFileURL) urls.set(file.fileID, file.tempFileURL);
  }
  visit(copy, urls); return copy;
}
function createHandler({ cloud, db, env, appId, weather = createWeatherService(), notify = createDispatcher({ cloud, db }) }) {
  const files = process.env.CLOUDBASE_APIKEY ? require('./private-storage').storage(env) : cloud;
  const repository = createCloudStore(db);
  const deps = { env, cityByName:name=>require('./weather-city.js').byName(name),clock: { now: () => Date.now() }, ids: { newId: () => crypto.randomUUID(), newToken: () => crypto.randomBytes(18).toString('hex').toUpperCase() } };
  return async event => {
    try {
      const wxContext = cloud.getWXContext();
      const userId = userIdentity(wxContext, appId);
      if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.action !== 'string') throw new DomainError('INVALID_INPUT', '请求格式无效。');
      const { action } = event, data = event.data || {};
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new DomainError('INVALID_INPUT', '请求格式无效。');
      if (action === 'identity.get') return { ok: true, data: { userId, watchOpenid: wxContext.OPENID, apiVersion: 2, updatesVersion: 1, poll: files !== cloud } };
      if (action === 'updates.read') {
        const result = await db.collection('piggymi_users').where({_id:userId}).limit(1).get();
        const user = result.data[0];
        return {ok:true,data:user ? {_updates:user._updates || {},_updateTokens:user._updateTokens || {}} : null};
      }
      if (action === 'interactions.latest') {
        const result = await db.collection('piggymi_interactions').where({toId:userId}).orderBy('createdAt','desc').limit(1).get();
        const item = result.data[0];
        return {ok:true,data:item ? {_id:item._id,toId:userId,createdAt:item.createdAt,readAt:item.readAt} : null};
      }
      if (action === 'weather.refresh') {
        const context = { userId };
        const plan = await repository.execute(userId, 'weather.target', {}, store => weatherSharing.refreshPlan(store, context, deps), wxContext.OPENID);
        const { target } = plan;
        let value = plan.view;
        let refreshError = '';
        if (target) {
          try {
            const snapshot = await weather.call('weather.current', target.city);
            value = await repository.execute(userId, 'weather.publishPartner', {}, store => weatherSharing.publishPartner(store, context, { target, weather:snapshot }, deps), wxContext.OPENID);
          } catch (_) {
            refreshError = '对方城市的天气暂时没取到，稍后可以重试。';
            value = await repository.execute(userId, 'weather.pair', {}, store => weatherSharing.pair(store, context, {}, deps), wxContext.OPENID);
          }
        }
        return { ok: true, data: { ...value, refreshError } };
      }
      // Weather is public data. Authenticate the caller, then avoid loading or storing couple records.
      if (WEATHER.has(action)) {
        const value = await weather.call(action, data);
        if (action === 'weather.current' && typeof data.shareVersion === 'string' && data.shareVersion.length <= 128) {
          await repository.execute(userId, 'weather.publish', {}, store => weatherSharing.publish(store, { userId }, { version: data.shareVersion, weather: value, location: data.locationLabel }, deps), wxContext.OPENID);
        }
        return { ok: true, data: value };
      }
      // Reject arbitrary action names before performing any database reads.
      if (!MEDIA.has(action) && !createActions(null, null, null).has(action)) throw new DomainError('UNKNOWN_ACTION', '这项操作尚未开放。');
      const value = await repository.execute(userId, action, data, store => MEDIA.has(action) ? mediaAction(store, { userId }, action, data, deps) : createActions(store, { userId }, deps).call(action, data), wxContext.OPENID);
      // 业务事务提交成功后再派发微信通知；通知失败不影响主操作结果。
      if (files !== cloud && (action === 'avatar.prepare' || action === 'media.prepare')) {
        Object.assign(value, await files.prepare(value.cloudPath));
      }
      if (files !== cloud && action === 'countdown.list') {
        try {
          await require('./notify-timer.js').remindOnOpen({cloud, db, userId, items:value.items});
        } catch (_) {
          console.error('piggymiApi reminder check failed');
        }
      }
      if (NOTIFY_ACTIONS.has(action)) await notify.afterAction({ action, data, result: value, userId });
      return { ok: true, data: await resolveFiles(files, value) };
    } catch (error) {
      if (error instanceof DomainError) return { ok: false, error: { code: error.code, message: error.message.replace(/本地/g, '云端') } };
      console.error('piggymiApi failed', error.code || error.errCode || error.name || 'Error');
      return { ok: false, error: { code: 'CLOUD_OPERATION_FAILED', message: '云端操作未完成，请检查连接后重试。' } };
    }
  };
}
module.exports = { createHandler, userIdentity, resolveFiles };
