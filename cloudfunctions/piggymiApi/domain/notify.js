// 每个人自己的通知接收偏好与订阅授权记录。
// 模块偏好（notifySettings）与微信订阅授权（notifyQuota）分开保存：
// 打开开关只代表愿意接收，仍需要微信端按条授权（每授权一次可下发一条服务通知）。
const { findUser } = require('./profile.js');
const { DomainError } = require('./errors.js');
const templates = require('./notify-templates.js');
const MODULES = ['journal', 'comment', 'interaction', 'wish', 'countdown', 'period'];
const LABELS = { journal: '日常与回忆', comment: '评论与点赞', interaction: '想你／抱抱', wish: '心愿', countdown: '纪念日', period: '经期提醒' };
const QUOTA_CAP = 25;
const LOG_LIMIT = 20;
const MERGE_WINDOW = 30 * 60 * 1000; // 想你／抱抱：短时间重复操作合并，避免连发。
function settingsFor(user) {
  const saved = user && user.notifySettings && typeof user.notifySettings === 'object' ? user.notifySettings : {};
  const modules = {};
  for (const key of MODULES) modules[key] = saved.modules && saved.modules[key] === false ? false : true;
  return { modules };
}
function quotaFor(user) {
  const saved = user && user.notifyQuota && typeof user.notifyQuota === 'object' ? user.notifyQuota : {};
  const quota = {};
  for (const key of MODULES) {
    const value = saved[key];
    quota[key] = Number.isInteger(value) && value > 0 ? Math.min(value, QUOTA_CAP) : 0;
  }
  return quota;
}
function logFor(user) {
  return Array.isArray(user && user.notifyLog) ? user.notifyLog : [];
}
function hasKey(user, key) {
  return logFor(user).some(entry => entry && entry.k === key);
}
function recentKey(user, key, now) {
  return logFor(user).some(entry => entry && entry.k === key && Number.isFinite(entry.at) && now - entry.at < MERGE_WINDOW);
}
function pushKey(user, key, now) {
  const log = logFor(user).filter(entry => entry && typeof entry.k === 'string');
  log.push({ k: key, at: now });
  user.notifyLog = log.slice(-LOG_LIMIT);
}
function moduleEnabled(user, module) {
  return MODULES.includes(module) && settingsFor(user).modules[module] === true;
}
function view(user) {
  const settings = settingsFor(user), quota = quotaFor(user);
  return {
    modules: MODULES.map(key => ({
      key, label: LABELS[key], enabled: settings.modules[key], quota: quota[key],
      configured: templates.configured(key), tmplId: templates.configured(key) ? templates.templates[key].id : ''
    })),
    supported: MODULES.some(key => templates.configured(key))
  };
}
async function settings(store, context) {
  const state = store.read();
  return view(findUser(state, context));
}
async function configure(store, context, data) {
  if (!data || typeof data !== 'object' || !data.modules || typeof data.modules !== 'object' || Array.isArray(data.modules)) throw new DomainError('INVALID_INPUT', '通知设置无效。');
  const patch = {};
  for (const [key, value] of Object.entries(data.modules)) {
    if (!MODULES.includes(key) || typeof value !== 'boolean') throw new DomainError('INVALID_INPUT', '通知设置无效。');
    patch[key] = value;
  }
  return store.transaction(state => {
    const user = findUser(state, context);
    user.notifySettings = { modules: { ...settingsFor(user).modules, ...patch } };
    return view(user);
  });
}
async function grant(store, context, data) {
  // 微信端 requestSubscribeMessage 的结果由客户端回报；配额只是本地估算，
  // 真正发送失败（43101 未授权）时会自动清零并引导重新订阅。
  const grants = data && data.grants, requestId = data && data.requestId;
  if (requestId !== undefined && (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(requestId))) {
    throw new DomainError('INVALID_INPUT', '订阅请求标识无效。');
  }
  if (!Array.isArray(grants) || grants.length > MODULES.length || grants.some(item => !item || !MODULES.includes(item.module) || !['accept', 'reject', 'ban', 'filter'].includes(item.result))) throw new DomainError('INVALID_INPUT', '订阅结果无效。');
  return store.transaction(state => {
    const user = findUser(state, context), quota = quotaFor(user);
    const requests = Array.isArray(user.notifyGrantRequests) ? user.notifyGrantRequests : [];
    if (requestId && requests.includes(requestId)) return view(user);
    const versions={...(user.notifyGrantVersions || {})};
    for (const item of grants) if (item.result === 'accept') {
      quota[item.module]=Math.min(quota[item.module]+1,QUOTA_CAP);
      versions[item.module]=(Number.isSafeInteger(versions[item.module]) ? versions[item.module] : 0)+1;
    }
    if (requestId) user.notifyGrantRequests = [...requests, requestId].slice(-60);
    user.notifyGrantVersions=versions;
    user.notifyQuota = quota;
    return view(user);
  });
}
module.exports = { MODULES, LABELS, QUOTA_CAP, LOG_LIMIT, MERGE_WINDOW, settingsFor, quotaFor, logFor, hasKey, recentKey, pushKey, moduleEnabled, view, settings, configure, grant };
