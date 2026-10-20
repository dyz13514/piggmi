// 微信订阅消息按条授权：每次最多请求 3 个模板，逐批调起授权弹窗。
// 「总是保持以上选择」后弹窗不再出现，但每次调用仍会累积可发送条数。
function requestModuleSubscriptions(platform, modules, active=()=>true) {
  const configured = (modules || []).filter(module => module && module.key && typeof module.tmplId === 'string' && module.tmplId);
  return (async () => {
    const grants = [];
    for (let offset = 0; offset < configured.length; offset += 3) {
      if(!active())return [];
      const batch = configured.slice(offset, offset + 3);
      const result = await new Promise(resolve => {
        if (!platform || typeof platform.requestSubscribeMessage !== 'function') return resolve(null);
        try { platform.requestSubscribeMessage({ tmplIds: batch.map(module => module.tmplId), success: resolve, fail: () => resolve(null) }); }
        catch (_) { resolve(null); }
      });
      if(!active())return [];
      for (const module of batch) {
        const status = result ? result[module.tmplId] : '';
        grants.push({ module: module.key, result: ['accept', 'reject', 'ban', 'filter'].includes(status) ? status : 'reject' });
      }
    }
    return grants;
  })();
}
function statusFor(module) {
  if (!module.configured) return '模板配置中';
  if(module.enabled===false)return '已关闭，保留已有订阅次数';
  if (module.quota > 0) return `可接收约 ${module.quota} 条`;
  return '还没有可用的通知，点下面订阅';
}
function notifyView(value) {
  const view = value && typeof value === 'object' ? value : { modules: [] };
  return { modules: (view.modules || []).map(module => ({ ...module, status: statusFor(module) })), supported: view.supported === true, subscribing: false, granted: null, nextBatch: 0 };
}
module.exports = { requestModuleSubscriptions, notifyView, statusFor };
