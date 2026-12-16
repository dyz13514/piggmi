const {createPresentationImages}=require('./presentation-images.js');
const {createPrivatePhotoCache}=require('./private-photo-cache.js');
const { createReadClient } = require('./read-cache.js');
const { DomainError } = require('../domain/errors.js');
const { createCloudMedia } = require('./cloud-media.js');
const { createUpdateHub } = require('./update-hub.js');
function createCloudRuntime(platform, config) {
  if (!config.env || !platform.cloud || !platform.cloud.init || !platform.cloud.callFunction) throw new DomainError('CLOUD_NOT_CONFIGURED', '请配置可用的微信云开发环境。');
  platform.cloud.init({ env: config.env, traceUser: true });
  const loginKey = `piggymi.cloud.login.v1:${config.env}`;
  const consentKey = `piggymi.cloud.consent.v1:${config.env}`;
  const privatePhotos=createPrivatePhotoCache(platform);
  const presentationImages=createPresentationImages(platform,config.env);
  let photoScope;
  let identity = null, pending = null, generation = 0;
  let savedUserId;
  try { savedUserId = platform.getStorageSync(loginKey); }
  catch (_) { throw new DomainError('STORAGE_READ_FAILED', '登录状态读取失败，请重新打开小程序。'); }
  if (typeof savedUserId !== 'string' || !savedUserId.startsWith('wx-')) savedUserId = null;
  let savedConsent;
  try { savedConsent = platform.getStorageSync(consentKey) === true; }
  catch (_) { throw new DomainError('STORAGE_READ_FAILED', '同意状态读取失败，请重新打开小程序。'); }
  const watchers = new Set();
  let updates;
  const session = {
    currentUserId: () => identity ? identity.userId : null,
    isSignedIn: () => !!savedUserId,
    version: () => generation,
    consented: () => savedConsent,
    selectUser: () => { throw new DomainError('TEST_TOOLS_DISABLED', '云端使用当前微信账号，无法切换测试身份。'); }
  };
  const signedOut = () => ({ ok: false, error: { code: 'AUTH_REQUIRED', message: '请先使用微信登录。' } });
  function saveLogin(userId) {
    try { platform.setStorageSync(loginKey, userId); }
    catch (_) { throw new DomainError('STORAGE_WRITE_FAILED', '登录状态未保存，请重试。'); }
    savedUserId = userId;
  }
  function agreeToTerms() {
    if (savedConsent) return;
    try { platform.setStorageSync(consentKey, true); }
    catch (_) { throw new DomainError('STORAGE_WRITE_FAILED', '同意状态未保存，请重试。'); }
    savedConsent = true;
  }
  const transport = {
    async call({ action, data = {} }) {
      try {
        const response = await platform.cloud.callFunction({ name: config.functionName || 'piggymiApi', data: { action, data }, config: { env: config.env } });
        const result = response.result;
        if (!result || typeof result.ok !== 'boolean' || (!result.ok && (!result.error || typeof result.error.message !== 'string'))) throw Error('Invalid cloud response');
        return result;
      } catch (error) { return { ok: false, error: { code: 'CLOUD_CONNECTION_FAILED', message: '暂时无法连接云端，请检查网络后重试。' } }; }
    }
  };
  const polling = require('./cloud-poll.js').createCloudPoll(request => transport.call(request), config.cacheNow);
  const client = createReadClient({ async call(action, data) {
    if (!savedUserId) return signedOut();
    const epoch = generation;
    try { await ensureReady(); }
    catch (error) { return { ok: false, error: { code: error.code || 'UNAUTHORIZED', message: error.message } }; }
    if (epoch !== generation) return signedOut();
    if (['invite.accept','space.unbind','profile.delete'].includes(action) && identity.apiVersion !== 2) {
      return {ok:false,error:{code:'SERVICE_UPDATE_REQUIRED',message:'当前服务还未完成更新，请使用最新版本重新进入后重试。'}};
    }
    // Server-side consent proof for the one call that can create an account.
    if (action === 'profile.get' && savedConsent) data = { ...data, consent: true };
    let result = await transport.call({ action, data });
    if (result.ok && epoch === generation && data?._clientMutationId && !action.startsWith('media.')) polling.activity(action);
    if(result.ok && action==='space.get'){presentationImages.scope({_id:session.currentUserId()},result.data);const scope=JSON.stringify([result.data && result.data._id,result.data && result.data.relationId,result.data && result.data.memberIds]);if(photoScope!==undefined && photoScope!==scope)privatePhotos.clear();photoScope=scope;}
    if(!result.ok && result.error.code==='UNKNOWN_ACTION' && /^(space\.cover|meeting\.|period\.|letter\.|letterPhoto\.|revisit\.)/.test(action))result={ok:false,error:{code:'SERVICE_UPDATE_REQUIRED',message:'这项功能的云端服务待更新，填写的内容已保留。'}};
    if (epoch === generation && action === 'profile.get' && result.ok && updates) updates.observe(result.data._updates,result.data._updateTokens);
    if(epoch!==generation)return signedOut();
    return result.ok ? {...result,data:await privatePhotos.resolve(result.data,()=>epoch===generation)} : result;
  } }, {session,environment:`cloud:${config.env}`,storage:platform,now:config.cacheNow});
  updates = createUpdateHub({
    liveTTL: () => identity && identity.poll ? 30000 : Infinity,
    client,
    connect(onChange,onError) {
      if (!identity || identity.updatesVersion !== 1 || !platform.cloud.database) return null;
      if (identity.poll) return polling.subscribe('updates.read',onChange,onError);
      return platform.cloud.database({env:config.env}).collection('piggymi_users')
        .where({_id:identity.userId,_openid:identity.watchOpenid})
        .watch({onChange,onError});
    },
    onMissing() { logout(); }
  });
  if(platform.onNetworkStatusChange) platform.onNetworkStatusChange(value=>{ polling.network(value.isConnected); updates.network(value.isConnected); });
  function authenticate(explicit) {
    if (pending) return pending;
    const epoch = generation;
    const request = (async () => {
      const result = await transport.call({ action: 'identity.get' });
      if (epoch !== generation) throw new DomainError('AUTH_REQUIRED', '登录已取消，请重新登录。');
      if (!result.ok) throw new DomainError(result.error.code, result.error.message);
      const value = result.data;
      if (!value || typeof value.userId !== 'string' || !value.userId.startsWith('wx-') || typeof value.watchOpenid !== 'string' || !value.watchOpenid) throw new DomainError('UNAUTHORIZED', '微信身份识别失败，请重试。');
      if (!explicit && value.userId !== savedUserId) {
        saveLogin(null); generation++; client.invalidate();
        throw new DomainError('AUTH_REQUIRED', '当前微信账号已变化，请重新登录。');
      }
      if (explicit) saveLogin(value.userId);
      identity = value;
      client.invalidate();
    })();
    pending = request;
    request.finally(() => { if (pending === request) pending = null; }).catch(() => {});
    return request;
  }
  function ensureReady() {
    if (!savedUserId) return Promise.reject(new DomainError('AUTH_REQUIRED', '请先使用微信登录。'));
    if (identity) return Promise.resolve();
    return authenticate(false);
  }
  function login() {
    if (!savedConsent) throw new DomainError('CONSENT_REQUIRED', '请先阅读并同意《用户协议》和《隐私政策》。');
    return authenticate(true);
  }
  function logout() {
    saveLogin(null);
    privatePhotos.clear();presentationImages.clear();
    generation++; identity = null; pending = null;
    for (const watcher of [...watchers]) watcher.close();
    updates.reset(); polling.reset();
    client.invalidate();
  }
  function watchInteractions(onChange, onError) {
    if (!identity || !platform.cloud.database) return { close() {} };
    const failed = error => { console.warn('piggymi interaction watch:', error && (error.errCode || error.code || error.name) || 'UNKNOWN'); onError(error); };
    const epoch = generation;
    try {
      const watcher = identity.poll ? polling.subscribe('interactions.latest',onChange,failed) : platform.cloud.database({ env: config.env }).collection('piggymi_interactions').where({ _openid: identity.watchOpenid }).orderBy('createdAt', 'desc').limit(1).watch({
        onChange: value => { if (epoch === generation) onChange(value); },
        onError: error => { if (epoch === generation) failed(error); }
      });
      const handle = { close() { if (!watchers.delete(handle)) return; try { watcher.close(); } catch (_) {} } };
      watchers.add(handle); return handle;
    }
    catch (error) { onError(error); return { close() {} }; }
  }
  return { client, session, presentationImages, login, logout, ensureReady, agreeToTerms, watchInteractions,
    subscribeUpdates:listener=>identity && identity.updatesVersion===1 && platform.cloud.database ? updates.subscribe(listener) : ()=>{},pauseUpdates:()=>{ polling.pause(); updates.pause(); },resumeUpdates:()=>{ polling.resume(); updates.resume(); },reconnectUpdates:()=>{polling.refresh();updates.reconnect();},
    usesPolling:()=>!!identity?.poll,
    ...createCloudMedia({ platform, client, session }) };
}
module.exports = { createCloudRuntime };
