const { isAvatarKind } = require('./avatars.js');
const { DomainError } = require('./errors.js');
const { retainMemories } = require('./retained-memories.js');
const names = { 'demo-a': '测试账号 A', 'demo-b': '测试账号 B', 'demo-outsider': '其他测试账号' };
function requireUserId(context) {
  if (!context || typeof context.userId !== 'string' || !context.userId.trim()) throw new DomainError('UNAUTHORIZED', '请先选择当前账号。');
  return context.userId;
}
function findUser(state, context) {
  const id = requireUserId(context);
  const user = state.users.find(value => value._id === id);
  if (!user) throw new DomainError('PROFILE_REQUIRED', '请先打开首页初始化账号。');
  return user;
}
const DELETION_TABLES = ['wishes', 'countdowns', 'moments', 'memories', 'media', 'interactions','habits','checkins','letters','periods'];
function getOrCreateProfile(store, context, data = {}) {
  const id = requireUserId(context);
  return store.transaction(state => {
    let user = state.users.find(value => value._id === id);
    if (!user) {
      // Creating an account from a real WeChat identity requires explicit prior consent.
      if (data.consent !== true && !context.local && id.startsWith('wx-')) throw new DomainError('CONSENT_REQUIRED', '请先阅读并同意《用户协议》和《隐私政策》，再创建账号。');
      user = { _id: id, nickname: names[id] || '新用户', gender: '', spaceId: null, pairSpaceId: null, avatarKind: id === 'demo-b' ? 'rabbit' : 'pig', avatarPath: '', partnerAlias: '', onboardingComplete: false }; state.users.push(user);
    }
    return user;
  });
}
async function removeProfile(store, context, data = {}, deps) {
  if (data.confirm !== true) throw new DomainError('INVALID_INPUT', '请确认注销账号。');
  return store.transaction(state => {
    const user = findUser(state, context);
    retainMemories(state,deps);
    const space = user.spaceId ? state.spaces.find(value => value._id === user.spaceId) : null;
    if (space) {
      // Only this account's own space and records are removed; the partner keeps everything they own.
      for (const table of DELETION_TABLES) state[table] = state[table].filter(value => value.spaceId !== space._id);
      state.invitations = state.invitations.filter(value => value.spaceId !== space._id);
      state.spaces = state.spaces.filter(value => value._id !== space._id);
      for (const member of space.memberIds) if (member !== user._id) {
        const partner = state.users.find(value => value._id === member);
        if (partner) { partner.pairSpaceId = null; partner.partnerAlias = ''; delete partner.weatherShare; }
      }
      const partnerSpace = user.pairSpaceId ? state.spaces.find(value => value._id === user.pairSpaceId) : null;
      if (partnerSpace) {delete partnerSpace.relationshipStartDate;delete partnerSpace.wePage;delete partnerSpace.relationId;}
      if (partnerSpace) partnerSpace.memberIds = partnerSpace.memberIds.filter(id => id !== user._id);
    }
    state.media = state.media.filter(value => value.spaceId !== `avatar:${user._id}`);
    state.users = state.users.filter(value => value._id !== user._id);
    return { deleted: true };
  });
}
async function updateProfile(store, context, data = {}) {
  if (typeof data.nickname !== 'string') throw new DomainError('INVALID_INPUT', '昵称需要填写文字。');
  const nickname = data.nickname.trim();
  if (Array.from(nickname).length < 1 || Array.from(nickname).length > 20) throw new DomainError('INVALID_INPUT', '昵称请填写 1—20 个字符。');
  if (data.avatarKind !== undefined && !isAvatarKind(data.avatarKind)) throw new DomainError('INVALID_INPUT', '请选择有效的头像。');
  if (data.gender !== undefined && !['male', 'female'].includes(data.gender)) throw new DomainError('INVALID_INPUT', '请选择男或女。');
  return store.transaction(state => {
    const user = findUser(state, context);
    if (data.completeOnboarding === true && !['male','female'].includes(data.gender || user.gender)) throw new DomainError('GENDER_REQUIRED', '请先登记性别。');
    user.nickname = nickname;
    if (data.completeOnboarding === true) user.onboardingComplete = true;
    if (data.avatarKind !== undefined) user.avatarKind = data.avatarKind;
    if (data.gender !== undefined) {
      user.gender = data.gender;
      if (data.gender === 'male' && user.periodSettings) {
        user.periodSettings.enabled = false;
        delete user.periodSettings.predictionAdjustment;
      }
    }
    return user;
  });
}
async function updateAlias(store, context, data) {
  if (typeof data.alias !== 'string' || Array.from(data.alias.trim()).length > 20) throw new DomainError('INVALID_INPUT', '称呼最多 20 个字符。');
  return store.transaction(state => {
    const user = findUser(state, context), space = state.spaces.find(value => value._id === user.spaceId);
    if (!space || space.memberIds.length !== 2 || !space.memberIds.includes(user._id)) throw new DomainError('SPACE_REQUIRED', '对方加入后就可以设置称呼。');
    user.partnerAlias = data.alias.trim(); return user;
  });
}
module.exports = { getOrCreateProfile, updateProfile, updateAlias, removeProfile, findUser, requireUserId };
