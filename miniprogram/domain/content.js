const { DomainError } = require('./errors.js');
const { findUser } = require('./profile.js');
const { assertSpaceMember } = require('./access.js');
function forbidden() { throw new DomainError('FORBIDDEN', '内容不存在，或你没有访问权限。'); }
function currentSpace(state, context) {
  const user = findUser(state, context);
  if (!user.spaceId) throw new DomainError('SPACE_REQUIRED', '请先创建或加入你们的空间。');
  const space = state.spaces.find(value => value._id === user.spaceId);
  assertSpaceMember(user._id, space);
  // Pairing grants access to the partner's own space; both spaces keep their own records.
  const spaceIds = [space._id];
  const paired = user.pairSpaceId ? state.spaces.find(value => value._id === user.pairSpaceId) : null;
  if (paired && paired._id !== space._id && paired.memberIds.includes(user._id)) {
    const partner = state.users.find(value => value._id === (paired.memberIds.find(id => id !== user._id) || ''));
    if (partner && partner.pairSpaceId === space._id) spaceIds.push(paired._id);
  }
  return { user, space, spaceIds };
}
function text(value, max, label, required = true) {
  if (typeof value !== 'string') throw new DomainError('INVALID_INPUT', `${label}需要填写文字。`);
  const trimmed = value.trim();
  if ((required && !trimmed) || Array.from(trimmed).length > max) throw new DomainError('INVALID_INPUT', `${label}${required ? `请填写 1—${max}` : `最多 ${max}`} 个字符。`);
  return trimmed;
}
function choice(value, choices, label) {
  if (!choices.includes(value)) throw new DomainError('INVALID_INPUT', `请选择有效的${label}。`);
  return value;
}
function recordFor(state, collection, context, data) {
  const scope = currentSpace(state, context);
  const id = text(data.id, 160, '记录编号');
  const record = state[collection].find(value => value._id === id);
  if (!record || record.deletedAt !== null || !scope.spaceIds.includes(record.spaceId)) forbidden();
  return { ...scope, record };
}
function replay(state, collection, scope, requestId) {
  const found = state[collection].find(value => value.requestId === requestId && value.ownerId === scope.user._id && value.spaceId === scope.space._id);
  if (found && found.deletedAt !== null) throw new DomainError('REQUEST_ALREADY_USED', '这次记录已被删除，请重新创建。');
  return found;
}
function paginate(records, cursor) {
  let offset = 0;
  if (cursor !== undefined && cursor !== null) {
    if (typeof cursor !== 'string' || !cursor || cursor.length > 160) throw new DomainError('INVALID_INPUT', '列表位置无效，请刷新。');
    const index = records.findIndex(value => value._id === cursor);
    if (index < 0) throw new DomainError('CURSOR_INVALID', '列表已发生变化，请刷新后继续。');
    offset = index + 1;
  }
  const items = records.slice(offset, offset + 20);
  return { items, nextCursor: offset + items.length < records.length ? items[items.length - 1]._id : null };
}
function authorName(state, ownerId) {
  const user = state.users.find(value => value._id === ownerId);
  return user ? user.nickname : '成员';
}
const compareId = (left, right) => left._id < right._id ? -1 : left._id > right._id ? 1 : 0;
module.exports = { forbidden, currentSpace, text, choice, recordFor, replay, paginate, authorName, compareId };
