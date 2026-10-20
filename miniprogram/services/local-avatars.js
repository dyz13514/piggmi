const { isAvatarKind } = require('../domain/avatars.js');
const { DomainError } = require('../domain/errors.js');
const { findUser } = require('../domain/profile.js');
const invoke = (target, method, options) => new Promise((resolve, reject) => target[method]({ ...options, success: resolve, fail: reject }));
function createLocalAvatars({ platform, store, session }) {
  const clean = path => path ? invoke(platform.getFileSystemManager(), 'removeSavedFile', { filePath: path }).catch(() => {}) : Promise.resolve();
  return {
    async choose(isActive = () => true) {
      const context = { userId: session.currentUserId() };
      const originalPath = findUser(store.read(), context).avatarPath;
      const active = () => isActive() && session.currentUserId() === context.userId;
      if (!platform.chooseMedia || !platform.getFileSystemManager) throw new DomainError('MEDIA_UNAVAILABLE', '当前环境无法选择照片。');
      let result;
      try { result = await invoke(platform, 'chooseMedia', { count: 1, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'] }); }
      catch (error) { if (/cancel/i.test(error.errMsg || '')) return false; throw new DomainError('MEDIA_PICK_FAILED', '照片选择失败，请重试。'); }
      if (!active()) return false;
      let path = '', committed = false;
      const cleanNew = () => path !== originalPath ? clean(path) : Promise.resolve();
      try {
        if (!Array.isArray(result.tempFiles) || result.tempFiles.length !== 1 || !result.tempFiles[0].tempFilePath) throw Error('Invalid picture');
        const saved = await invoke(platform.getFileSystemManager(), 'saveFile', { tempFilePath: result.tempFiles[0].tempFilePath });
        path = saved.savedFilePath;
        if (typeof path !== 'string' || !path || path.length > 1000) throw Error('Invalid saved file');
        if (!active()) { await cleanNew(); return false; }
        const old = await store.transaction(state => {
          if (!active()) throw new DomainError('MEDIA_CANCELLED', '选图已取消。');
          const user = findUser(state, context), old = user.avatarPath; user.avatarPath = path; return old;
        });
        committed = true; if (old !== path) await clean(old); return true;
      } catch (error) {
        if (!committed) await cleanNew();
        if (error.code === 'MEDIA_CANCELLED') return false;
        if (error instanceof DomainError) throw error;
        throw new DomainError('MEDIA_SAVE_FAILED', '头像保存失败，请检查本地空间后重试。');
      }
    },
    async reset(kind) {
      if (!isAvatarKind(kind)) throw new DomainError('INVALID_INPUT', '请选择有效的头像。');
      const context = { userId: session.currentUserId() };
      const old = await store.transaction(state => { const user = findUser(state, context), old = user.avatarPath; user.avatarPath = ''; user.avatarKind = kind; return old; });
      await clean(old);
    }
  };
}
module.exports = { createLocalAvatars };
