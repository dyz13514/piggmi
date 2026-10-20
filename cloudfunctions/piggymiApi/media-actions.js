const { isAvatarKind } = require('./domain/avatars.js');
const { DomainError } = require('./domain/errors.js');
const { findUser } = require('./domain/profile.js');
const { currentSpace, forbidden, text } = require('./domain/content.js');
function mediaAction(store, context, action, data, deps) {
  return store.transaction(state => {
    const user = findUser(state, context);
    if (action === 'avatar.reset') {
      if (!isAvatarKind(data.kind)) throw new DomainError('INVALID_INPUT', '请选择有效的头像。');
      user.avatarKind = data.kind; user.avatarPath = ''; return {...user};
    }
    if (action.endsWith('.prepare')) {
      const avatar = action.startsWith('avatar.');
      const spaceId = avatar ? `avatar:${user._id}` : currentSpace(state, context).space._id;
      const id = deps.ids.newId(), cloudPath = `piggymi/${avatar ? 'avatars' : spaceId}/${user._id}/${id}.jpg`;
      state.media.push({ _id: id, spaceId, ownerId: user._id, path: cloudPath, cloudPath, status: 'pending', createdAt: deps.clock.now() });
      return { id, cloudPath };
    }
    if (action === 'media.discard') {
      if (!Array.isArray(data.ids) || data.ids.length > 9) throw new DomainError('INVALID_INPUT', '照片编号无效。');
      const referenced = new Set([...state.moments, ...state.memories,...state.wishes,...state.letters].flatMap(record => record.mediaIds || []).concat(state.spaces.map(s=>s.wePage && s.wePage.coverMediaId).filter(Boolean)));
      // File deletion is deferred: uncertainty after a network timeout must never destroy a published photo.
      for (const item of state.media) if (item.ownerId === user._id && data.ids.includes(item._id) && !referenced.has(item._id)) item.abandonedAt = deps.clock.now();
      return true;
    }
    const id = text(data.id, 160, '照片编号');
    const item = state.media.find(value => value._id === id && value.ownerId === user._id);
    if (!item) forbidden();
    const avatar = action.startsWith('avatar.');
    if (item.spaceId !== (avatar ? `avatar:${user._id}` : currentSpace(state, context).space._id)) forbidden();
    if (action.endsWith('.complete')) {
      if(item.kind==='letter' || !item.cloudPath)forbidden();
      const fileID = text(data.fileID, 1000, '文件编号');
      if (!fileID.startsWith(`cloud://${deps.env}.`) || !fileID.endsWith(`/${item.cloudPath}`)) forbidden();
      if (item.status === 'ready' && item.path !== fileID) forbidden();
      item.path = fileID; item.status = 'ready'; delete item.abandonedAt;
      if (avatar) user.avatarPath = fileID;
      return avatar ? {...user} : { _id: item._id, path: item.path };
    }
    throw new DomainError('UNKNOWN_ACTION', '这项操作尚未开放。');
  });
}
module.exports = { mediaAction };
