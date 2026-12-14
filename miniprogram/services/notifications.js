const OPTIONAL_MODULES = new Set(['wish', 'countdown', 'period']);
const COMMON_BATCH = new Set(['journal', 'comment', 'interaction']);
const OPTIONAL_BATCH_KEY = 'optional';
const STATUS = ['accept', 'reject', 'ban', 'filter'];

function batchFor(modules, key) {
  const enabled = (modules || []).filter(module => module && module.enabled && module.configured && module.tmplId);
  if (key && key !== OPTIONAL_BATCH_KEY) return enabled.filter(module => module.key === key).slice(0, 1);
  const optional = key === OPTIONAL_BATCH_KEY;
  const group = optional ? OPTIONAL_MODULES : COMMON_BATCH;
  const candidates = enabled.filter(module => group.has(module.key))
    .sort((first, second) => (first.quota || 0) - (second.quota || 0));
  const distinct = new Map();
  for (const module of candidates) {
    if (!distinct.has(module.tmplId)) distinct.set(module.tmplId, module);
  }
  return [...distinct.values()].slice(0, optional ? 1 : 3);
}

function subscriptionError(error) {
  const code = Number(error && (error.errCode ?? error.errcode));
  const messages = {
    10002:'微信暂时取不到模板，请稍后再点一次。',
    10003:'微信订阅请求未完成，请稍后再点一次。',
    10005:'微信未能打开授权窗口，请回到小程序后再试。',
    20001:'微信找不到这一类通知的模板。',
    20002:'这次请求包含不同类型的微信模板。',
    20004:'微信订阅消息总开关已关闭，请在小程序设置里打开。',
    20005:'微信暂未允许这个小程序发起订阅。'
  };
  if (error && /cancel/i.test(error.errMsg || '')) return '已取消本次订阅。';
  const prefix = messages[code] || '微信未完成本次订阅，请稍后再试。';
  return code > 0 ? `${prefix}（${code}）` : prefix;
}

async function requestModuleSubscriptions(platform, modules, active=()=>true) {
  const distinct = new Map();
  for (const module of modules || []) {
    if (module && module.key && typeof module.tmplId === 'string' && module.tmplId && !distinct.has(module.tmplId)) {
      distinct.set(module.tmplId, module);
    }
  }
  const batch = [...distinct.values()].slice(0, 3);
  if (!active() || !batch.length) return [];
  if (!platform || typeof platform.requestSubscribeMessage !== 'function') throw Error('当前环境无法发起微信订阅。');
  // Each invocation belongs to one tap. Never start another permission dialog
  // from the first dialog's callback.
  const result = await new Promise((resolve, reject) => {
    platform.requestSubscribeMessage({ tmplIds: batch.map(module => module.tmplId), success: resolve, fail: reject });
  }).catch(error => { throw Error(subscriptionError(error)); });
  if (!active()) return [];
  return batch.map(module => ({
    module: module.key,
    result: STATUS.includes(result && result[module.tmplId]) ? result[module.tmplId] : 'reject'
  }));
}

function statusFor(module) {
  if (!module.configured) return '模板配置中';
  if (module.enabled === false) return '已关闭，保留已有订阅次数';
  if (module.quota > 0) return `剩余约 ${module.quota} 条`;
  return '剩余 0 条';
}

function notifyView(value, previous = {}) {
  const view = value && typeof value === 'object' ? value : { modules: [] };
  const modules = (view.modules || []).map(module => ({
    ...module, status: statusFor(module), optional: OPTIONAL_MODULES.has(module.key)
  }));
  const activeModules = batchFor(modules);
  const nextOptional = batchFor(modules, OPTIONAL_BATCH_KEY)[0];
  return {
    modules, common:modules.filter(module => !module.optional), optional:modules.filter(module => module.optional),
    commonCount:activeModules.length, nextOptionalLabel:nextOptional ? nextOptional.label : '', otherOpen:!!previous.otherOpen,
    supported:view.supported === true, subscribing:false, savePending:false, feedbackKey:'', message:'', error:''
  };
}

module.exports = { batchFor, requestModuleSubscriptions, notifyView, statusFor };
