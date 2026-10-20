const { DomainError } = require('./errors.js');
function denied() { throw new DomainError('FORBIDDEN', '你没有权限查看这项内容。'); }
function assertSpaceMember(userId, space) {
  if (!userId || !space || !Array.isArray(space.memberIds) || !space.memberIds.includes(userId)) denied();
}
function assertRecordReadable(userId, scope, record) {
  const spaceIds = Array.isArray(scope.spaceIds) && scope.spaceIds.length ? scope.spaceIds : [scope.space && scope.space._id];
  assertSpaceMember(userId, scope.space);
  const validId = value => typeof value === 'string' && value.trim().length > 0;
  if (!record || !validId(record.spaceId) || !validId(record.ownerId) || !spaceIds.includes(record.spaceId)) denied();
  if (record.visibility === 'shared') return;
  if (record.visibility === 'private' && record.ownerId === userId) return;
  denied();
}
module.exports = { assertSpaceMember, assertRecordReadable };
