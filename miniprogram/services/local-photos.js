const { DomainError } = require('../domain/errors.js');
const { currentSpace } = require('../domain/content.js');
const invoke = (target, method, options) => new Promise((resolve, reject) => target[method]({ ...options, success: resolve, fail: reject }));
function createLocalPhotos({ platform, store, session, clock, ids }) {
  const draftOwners = new Map();
  async function clean(paths) {
    if (!paths.length) return;
    const fs = platform.getFileSystemManager();
    // Only paths produced by this adapter are passed here, never the original album file.
    await Promise.all(paths.map(filePath => invoke(fs, 'removeSavedFile', { filePath }).catch(() => {})));
  }
  return {
    async choose(count, isActive = () => true, options={}) {
      if (!Number.isInteger(count) || count < 1 || count > 9) throw new DomainError('INVALID_INPUT', '最多选择 9 张照片。');
      const context = { userId: session.currentUserId() };
      currentSpace(store.read(), context);
      const active = () => isActive() && session.currentUserId() === context.userId;
      if (!platform.chooseMedia || !platform.getFileSystemManager) throw new DomainError('MEDIA_UNAVAILABLE', '当前环境不支持选择照片，请在微信开发者工具或手机上体验。');
      let selected;
      try { selected = options.files ? {tempFiles:options.files} : await invoke(platform, 'chooseMedia', { count, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'] }); }
      catch (error) { if (/cancel/i.test(error.errMsg || '')) return []; throw new DomainError('MEDIA_PICK_FAILED', '照片选择失败，请重试。'); }
      if (!active()) return [];
      if (!Array.isArray(selected.tempFiles) || selected.tempFiles.length > count) throw new DomainError('INVALID_INPUT', '照片选择结果无效，请重新选择。');
      const paths = [];
      let registered = false;
      try {
        const fs = platform.getFileSystemManager();
        for (const original of selected.tempFiles) {
          const file=options.transform ? await options.transform(original) : original;
          if(!file){await clean(paths);return [];}
          if (!active()) { await clean(paths); return []; }
          const result = await invoke(fs, 'saveFile', { tempFilePath: file.tempFilePath });
          if (typeof result.savedFilePath !== 'string' || !result.savedFilePath) throw Error('Missing saved path');
          paths.push(result.savedFilePath);
        }
        if (!active()) { await clean(paths); return []; }
        const media = await store.transaction(state => {
          if (!active()) throw new DomainError('MEDIA_CANCELLED', '选图已取消。');
          const { user, space } = currentSpace(state, context);
          const media = paths.map(path => ({ _id: ids.newId(), spaceId: space._id, ownerId: user._id, path, createdAt: clock.now() }));
          state.media.push(...media); return media.map(value => ({ _id: value._id, path: value.path }));
        });
        registered = true;
        media.forEach(value => draftOwners.set(value._id, context.userId));
        if (!active()) { await this.discard(media.map(value => value._id)); return []; }
        return media;
      } catch (error) {
        if (!registered) await clean(paths);
        if (error.code === 'MEDIA_CANCELLED') return [];
        if (error instanceof DomainError) throw error;
        throw new DomainError('MEDIA_SAVE_FAILED', '照片保存失败，可能是本地空间不足。文字草稿还在，请重试。');
      }
    },
    async discard(mediaIds) {
      if (!mediaIds.length) return;
      const userId = session.currentUserId();
      const paths = await store.transaction(state => {
        const referenced = new Set([...state.moments, ...state.memories,...state.wishes,...state.letters].flatMap(record => record.mediaIds || []).concat(state.spaces.map(s=>s.wePage && s.wePage.coverMediaId).filter(Boolean)));
        const unused = state.media.filter(value => (value.ownerId === userId || draftOwners.get(value._id) === value.ownerId) && mediaIds.includes(value._id) && !referenced.has(value._id));
        state.media = state.media.filter(value => !unused.includes(value)); return unused.map(value => value.path);
      });
      mediaIds.forEach(id => draftOwners.delete(id));
      await clean(paths);
    }
  };
}
module.exports = { createLocalPhotos };
