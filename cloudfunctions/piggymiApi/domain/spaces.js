const { DomainError } = require('./errors.js');
const { findUser } = require('./profile.js');
const { assertSpaceMember } = require('./access.js');
const { retainMemories } = require('./retained-memories.js');
const { isValidDate, today } = require('./calendar.js');
const INVITE_DURATION = 24 * 60 * 60 * 1000;
function userSpace(state, user) {
  if (!user.spaceId) return null;
  const space = state.spaces.find(value => value._id === user.spaceId);
  assertSpaceMember(user._id, space);
  return space;
}
function joinBlockReason(state, user) {
  const space = userSpace(state, user);
  if (!space) return '';
  // Pairing never deletes anything: both spaces keep their own records.
  if (space.memberIds.length === 2 || user.pairSpaceId) return '当前账号已与另一位成员配对，需要先解除配对才能和别人配对。';
  return '';
}
function tokenOf(data) {
  if (!data || typeof data.token !== 'string' || !data.token.trim()) throw new DomainError('INVALID_INPUT', '请填写邀请码。');
  return data.token.trim();
}
function unavailable() { throw new DomainError('INVITE_UNAVAILABLE', '邀请码无效、已过期或已被使用，请向对方获取新的邀请码。'); }
function alreadyPaired(state,user,invite) {
  if(!invite || invite.inviterId===user._id || user.pairSpaceId!==invite.spaceId)return false;
  const partner=state.users.find(value=>value._id===invite.inviterId);
  const own=userSpace(state,user),other=state.spaces.find(value=>value._id===invite.spaceId);
  return !!(partner && own && other && partner.spaceId===other._id && partner.pairSpaceId===own._id && own.memberIds.includes(partner._id) && other.memberIds.includes(user._id));
}
function activeInvite(state, token, clock) {
  const invite = state.invitations.find(value => value.token === token);
  if (!invite || invite.status !== 'active' || invite.expiresAt <= clock.now()) unavailable();
  const space = state.spaces.find(value => value._id === invite.spaceId);
  if (!space || space.memberIds.length !== 1 || space.memberIds[0] !== invite.inviterId) unavailable();
  return { invite, space };
}
async function createSpace(store, context, { clock, ids }) {
  return store.transaction(state => {
    const user = findUser(state, context);
    const existing = userSpace(state, user);
    if (existing) return existing;
    const space = { _id: ids.newId(), memberIds: [user._id], createdAt: clock.now() };
    state.spaces.push(space); user.spaceId = space._id;
    return space;
  });
}
async function getCurrentSpace(store, context) {
  const state = store.read(), user = findUser(state, context);
  const space = userSpace(state, user);
  if (!space) return null;
  return { ...space, wePage:require('./couple-cover.js').view(state,space), paired: !!user.pairSpaceId, pairSpaceId:user.pairSpaceId || null, members: space.memberIds.map(id => {
    const value = state.users.find(item => item._id === id);
    return { _id: id, nickname: value ? value.nickname : '成员资料待补充', avatarKind: value ? value.avatarKind : 'pig', avatarPath: value ? value.avatarPath : '', gender: value ? value.gender || '' : '' };
  }) };
}
async function createInvite(store, context, { clock, ids }) {
  return store.transaction(state => {
    const user = findUser(state, context), space = userSpace(state, user);
    if (!space) throw new DomainError('SPACE_REQUIRED', '请先创建双人空间。');
    if (space.memberIds.length !== 1 || user.pairSpaceId) throw new DomainError('SPACE_FULL', '已经配对完成，无需再邀请。');
    state.invitations.filter(value => value.spaceId === space._id && value.status === 'active').forEach(value => { value.status = 'revoked'; });
    const invite = { _id: ids.newId(), token: ids.newToken(), spaceId: space._id, inviterId: user._id, expiresAt: clock.now() + INVITE_DURATION, status: 'active', acceptedBy: null };
    state.invitations.push(invite); return invite;
  });
}
async function setStartDate(store, context, data, { clock }) {
  if (!isValidDate(data.startDate) || data.startDate > today(clock.now())) throw new DomainError('INVALID_INPUT', '请选择今天或以前的在一起日期。');
  return store.transaction(state => {
    const user = findUser(state, context), own = userSpace(state, user);
    if (!own) throw new DomainError('SPACE_REQUIRED', '请先创建或加入你们的空间。');
    const other = user.pairSpaceId ? state.spaces.find(value => value._id === user.pairSpaceId) : null;
    if (user.pairSpaceId && !other) throw new DomainError('FORBIDDEN', '配对状态已变化，请重新打开“我们”。');
    if (other) {
      const partner = state.users.find(value => value._id !== user._id && own.memberIds.includes(value._id));
      if (!partner || partner.pairSpaceId !== own._id || partner.spaceId !== other._id || !other.memberIds.includes(user._id)) throw new DomainError('FORBIDDEN', '配对状态已变化，请重新打开“我们”。');
      other.relationshipStartDate = data.startDate;
    }
    own.relationshipStartDate = data.startDate;
    return { startDate: data.startDate };
  });
}
async function previewInvite(store, context, data, { clock }) {
  const state = store.read(), user = findUser(state, context), token = tokenOf(data);
  const previous = state.invitations.find(value => value.token === token);
    if (alreadyPaired(state,user,previous)) {
      const space = userSpace(state,user), inviter = state.users.find(value => value._id === previous.inviterId);
      if (space && inviter) return {inviterNickname:inviter.nickname,expiresAt:previous.expiresAt,status:'joined',reason:''};
    }
  const { invite } = activeInvite(state, token, clock);
  const inviter = state.users.find(value => value._id === invite.inviterId);
  if (!inviter) unavailable();
  const blocked = invite.inviterId === user._id ? '' : joinBlockReason(state, user);
  const status = invite.inviterId === user._id ? 'self' : blocked ? 'bound' : 'ready';
  const reason = status === 'self' ? '这是你发出的邀请，请让对方用自己的微信接受。' : blocked || '配对后两边的内容都会保留，你们都能看到对方的记录。';
  return { inviterNickname: inviter.nickname, expiresAt: invite.expiresAt, status, reason };
}
async function acceptInvite(store, context, data, { clock, ids }) {
  const token = tokenOf(data);
  return store.transaction(state => {
    const user = findUser(state, context);
    const previous = state.invitations.find(value => value.token === token);
    if (alreadyPaired(state,user,previous)) {
      const space = userSpace(state, user);
      if (!space || !user.pairSpaceId || user.pairSpaceId !== previous.spaceId) unavailable();
      return space;
    }
    const { invite, space } = activeInvite(state, token, clock);
    if (invite.inviterId === user._id) throw new DomainError('SELF_INVITE', '请让对方使用自己的账号接受邀请。');
    const blocked = joinBlockReason(state, user);
    if (blocked) throw new DomainError('ALREADY_BOUND', blocked);
    const inviter = state.users.find(value => value._id === invite.inviterId);
    if (!inviter) unavailable();
    // Pairing keeps both spaces intact: each side keeps its own records and gains access to the other's.
    let own = userSpace(state, user);
    if (!own) { own = { _id: ids.newId(), memberIds: [user._id], createdAt: clock.now() }; state.spaces.push(own); user.spaceId = own._id; }
    if (!own.memberIds.includes(inviter._id)) own.memberIds.push(inviter._id);
    if (!space.memberIds.includes(user._id)) space.memberIds.push(user._id);
    user.pairSpaceId = space._id; inviter.pairSpaceId = own._id;
    own.relationId=space.relationId=ids.newId();
    own.wePage={};space.wePage={};
    const startDate = space.relationshipStartDate || own.relationshipStartDate;
    if (startDate) { own.relationshipStartDate = startDate; space.relationshipStartDate = startDate; }
    user.partnerAlias = ''; inviter.partnerAlias = '';
    delete user.weatherShare; delete inviter.weatherShare;
    state.invitations.filter(value => value.spaceId === own._id && value.status === 'active').forEach(value => { value.status = 'revoked'; });
    invite.status = 'accepted'; invite.acceptedBy = user._id;
    return own;
  });
}
async function unbindSpace(store, context, deps) {
  return store.transaction(state => {
    const user = findUser(state, context);
    const own = userSpace(state, user);
    if (!own || !user.pairSpaceId) throw new DomainError('SPACE_REQUIRED', '当前没有配对，无需解除。');
    const partnerId = own.memberIds.find(id => id !== user._id);
    const partner = partnerId ? state.users.find(value => value._id === partnerId) : null;
    const partnerSpace = state.spaces.find(value => value._id === user.pairSpaceId);
    retainMemories(state,deps);
    // Unbinding only withdraws access; nothing on either side is deleted.
    own.memberIds = own.memberIds.filter(id => id === user._id);
    delete own.relationshipStartDate;delete own.wePage;delete own.relationId;
    if (partnerSpace) {delete partnerSpace.relationshipStartDate;delete partnerSpace.wePage;delete partnerSpace.relationId;}
    if (partnerSpace) partnerSpace.memberIds = partnerSpace.memberIds.filter(id => id !== user._id);
    if (partner) { partner.pairSpaceId = null; partner.partnerAlias = ''; delete partner.weatherShare; }
    user.pairSpaceId = null; user.partnerAlias = '';
    delete user.weatherShare;
    for (const id of [own._id, partnerSpace ? partnerSpace._id : null]) {
      if (id) state.invitations.filter(value => value.spaceId === id && value.status === 'active').forEach(value => { value.status = 'revoked'; });
    }
    return { unbound: true };
  });
}
module.exports = { createSpace, getCurrentSpace, createInvite, previewInvite, acceptInvite, unbindSpace, setStartDate };
