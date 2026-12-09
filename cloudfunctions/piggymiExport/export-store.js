const { DomainError } = require('./domain/errors.js');
const { today } = require('./domain/calendar.js');
const { recordDate } = require('./domain/daily.js');
const { inRange } = require('./domain/handbook.js');
// 导出是一次只读快照：内容行的可见性（私密心愿、未到期信件、经期共享）
// 全部交给领域读函数过滤；这里只负责把两个空间的原始行装载进内存。
const TABLES = ['users', 'spaces', 'invitations', 'wishes', 'countdowns', 'moments', 'memories', 'media', 'interactions', 'habits', 'checkins', 'letters', 'periods'];
const PREFIX = 'piggymi_';
async function doc(database, table, id) {
  try {
    const result = await database.collection(PREFIX + table).doc(id).get();
    const value = Array.isArray(result.data) ? result.data[0] : result.data;
    return value && value._id ? value : null;
  } catch (_) { return null; }
}
async function query(db, table, where) {
  const records = [];
  for (let offset = 0; ; offset += 100) {
    const result = await db.collection(PREFIX + table).where(where).orderBy('_id', 'asc').skip(offset).limit(100).get();
    records.push(...result.data);
    if (result.data.length < 100) return records;
  }
}
async function hydrateAll(db, userId, range) {
  const state = Object.fromEntries(TABLES.map(name => [name, []]));
  const user = await doc(db, 'users', userId);
  if (!user) throw new DomainError('UNAUTHORIZED', '请从绑定的微信小程序访问。');
  state.users.push(user);
  const spaceIds = new Set([user.spaceId, user.pairSpaceId].filter(Boolean));
  for (const id of [...spaceIds]) {
    const space = await doc(db, 'spaces', id);
    if (!space) continue;
    state.spaces.push(space);
    for (const memberId of space.memberIds) {
      if (memberId === userId || state.users.some(value => value._id === memberId)) continue;
      const member = await doc(db, 'users', memberId);
      if (member) state.users.push(member);
    }
  }
  if (!user.spaceId) return state;
  for (const table of ['wishes', 'countdowns', 'moments', 'memories', 'habits', 'letters', 'periods']) {
    for (const id of spaceIds) state[table].push(...await query(db, table, { spaceId: id, deletedAt: null }));
  }
  // 互动和打卡记录没有 deletedAt 字段，查询时不能带上该过滤条件。
  for (const table of ['interactions', 'checkins']) {
    for (const id of spaceIds) state[table].push(...await query(db, table, { spaceId: id }));
  }
  // 媒体只装载被引用的照片，废弃上传不进入导出。
  const referenced = new Set();
  const records = range ? [
    ...state.wishes.filter(record => Number.isFinite(record.createdAt) && inRange(range, today(record.createdAt))),
    ...state.moments.filter(record => inRange(range, recordDate(record))),
    ...state.memories.filter(record => inRange(range, record.date)),
    ...state.letters.filter(record => inRange(range, record.openDate))
  ] : [...state.wishes, ...state.moments, ...state.memories, ...state.letters];
  for (const record of records) {
    for (const mediaId of record.mediaIds || []) referenced.add(mediaId);
  }
  for (const space of state.spaces) if (space.wePage && space.wePage.coverMediaId) referenced.add(space.wePage.coverMediaId);
  const ids = [...referenced];
  for (let offset = 0; offset < ids.length; offset += 20) {
    state.media.push(...await query(db, 'media', { _id: db.command.in(ids.slice(offset, offset + 20)) }));
  }
  return state;
}
module.exports = { hydrateAll };
