const { createReadClient } = require('./read-cache.js');
const { DomainError } = require('../domain/errors.js');
const { createStore } = require('../data/local-store.js');
const { createLocalSession } = require('./local-session.js');
const { createLocalTransport } = require('./local-transport.js');
const { createLocalPhotos } = require('./local-photos.js');
const { createLocalAvatars } = require('./local-avatars.js');
const { createCloudRuntime } = require('./cloud-runtime.js');
function createClient(transport) {
  return { call: (action, data = {}) => transport.call({ action, data }) };
}
function createRuntime(platform, config) {
  if (config.dataMode === 'cloud') return createCloudRuntime(platform, config);
  if (config.dataMode !== 'local') throw new DomainError('CLOUD_NOT_CONFIGURED', '数据模式无效，请检查配置。');
  const info = platform.getAccountInfoSync ? platform.getAccountInfoSync() : null;
  const device = platform.getDeviceInfo ? platform.getDeviceInfo() : platform.getSystemInfoSync ? platform.getSystemInfoSync() : null;
  if ((info && info.miniProgram && ['release','trial'].includes(info.miniProgram.envVersion)) || (device && device.platform !== 'devtools')) throw new DomainError('LOCAL_MODE_DISABLED', '手机使用需要微信登录，请使用接入云端的版本。');
  const store = createStore({
    read: () => {
      const value = platform.getStorageSync('piggymi.local.foundation.v1');
      return value === '' || value === undefined ? null : value;
    },
    write: data => platform.setStorageSync('piggymi.local.foundation.v1', data)
  });
  const session = createLocalSession({
    read: () => platform.getStorageSync('piggymi.local.session.v1'),
    write: data => platform.setStorageSync('piggymi.local.session.v1', data),
    enabled: config.localTestTools === true
  });
  let sequence = 0;
  const ids = {
    newId: () => `local-${Date.now().toString(36)}-${++sequence}-${Math.random().toString(36).slice(2, 10)}`,
    newToken: () => `LOCAL-${Date.now().toString(36)}-${++sequence}-${Math.random().toString(36).slice(2, 10)}`.toUpperCase()
  };
  const clock = { now: () => Date.now() };
  const rawTransport=createClient(createLocalTransport({ store, session, clock, ids }));
  const presentationImages=require('./presentation-images.js').createPresentationImages(platform,'local');
  const privatePhotos=require('./private-photo-cache.js').createPrivatePhotoCache(platform);let photoUser,photoScope;
  const raw={async call(action,data){const user=session.currentUserId();if(photoUser!==user){privatePhotos.clear();photoUser=user;}const result=await rawTransport.call(action,data);if(result.ok && action==='space.get'){presentationImages.scope({_id:user},result.data);const scope=JSON.stringify([result.data && result.data._id,result.data && result.data.relationId,result.data && result.data.memberIds]);if(photoScope!==undefined && photoScope!==scope)privatePhotos.clear();photoScope=scope;}return result.ok ? {...result,data:await privatePhotos.resolve(result.data,()=>session.currentUserId()===user)} : result;}};
  const client = createReadClient(raw, {session,environment:'local',now:config.cacheNow});
  const avatars = createLocalAvatars({ platform, store, session });
  return { client, session, presentationImages, photos: createLocalPhotos({ platform, store, session, clock, ids }), avatars: {
    async choose(active) { const changed=await avatars.choose(active);if(changed) client.reconcile('avatar.complete',{},store.read().users.find(user=>user._id===session.currentUserId()));return changed; },
    async reset(kind) { await avatars.reset(kind);const profile=store.read().users.find(user=>user._id===session.currentUserId());client.reconcile('avatar.reset',{},profile);return profile; }
  } };
}
module.exports = { createClient, createRuntime };
