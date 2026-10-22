const test = require('node:test'), assert = require('node:assert/strict');
const { createMemoryStore } = require('../miniprogram/data/local-store');
const { createActions } = require('../miniprogram/domain/actions');
const { makeClock, makeIds } = require('./helpers.cjs');
async function setup(initialMs = Date.parse('2026-10-16T02:00:00Z')) {
  const store = createMemoryStore(), clock = makeClock(initialMs), deps = { clock, ids: makeIds() };
  const a = createActions(store, { userId: 'a' }, deps), b = createActions(store, { userId: 'b' }, deps), c = createActions(store, { userId: 'c' }, deps);
  for (const client of [a,b,c]) await client.call('profile.get');
  await a.call('space.create'); await b.call('invite.accept', { token: (await a.call('invite.create')).token }); await c.call('space.create');
  return { a,b,c,clock };
}
test('daily mood keeps one check-in per member per day and refreshes instead of duplicating', async () => {
  const { a,b,clock } = await setup();
  const first = await a.call('moment.setMood', { mood: 'calm' });
  assert.equal(first.checkin, true); assert.equal(first.mood, 'calm');
  clock.advance(60000);
  const second = await a.call('moment.setMood', { mood: 'happy' });
  assert.equal(second._id, first._id); assert.equal(second.mood, 'happy');
  await b.call('moment.setMood', { mood: 'miss' });
  const items = (await a.call('moment.list', { date: '2026-10-16' })).items;
  const checkins = items.filter(item => item.checkin);
  assert.equal(checkins.length, 2);
  assert.equal(checkins.find(item => item.ownerId === 'a').mood, 'happy');
  // A mood chosen for an earlier day lives in its own day; today's check-in stays untouched.
  const past = await a.call('moment.setMood', { mood: 'sad', date: '2026-10-15' });
  assert.notEqual(past._id, second._id);
  assert.equal((await a.call('moment.setMood', { mood: 'tired' })).mood, 'tired');
});
test('daily mood rejects unknown moods, future dates and invalid dates', async () => {
  const { a } = await setup();
  await assert.rejects(a.call('moment.setMood', { mood: 'wild' }), { code: 'INVALID_INPUT' });
  await assert.rejects(a.call('moment.setMood', { mood: 'calm', date: '2026-10-18' }), { code: 'INVALID_INPUT' });
  await assert.rejects(a.call('moment.setMood', { mood: 'calm', date: 'soon' }), { code: 'INVALID_INPUT' });
});

test('a refreshed check-in outranks older mood records in the calendar', async () => {
  const { a,b,clock } = await setup();
  await b.call('moment.create', { requestId: 'b', mood: 'miss' }); clock.advance(1000);
  await a.call('moment.create', { requestId: 'a', mood: 'sad' }); clock.advance(1000);
  await a.call('moment.setMood', { mood: 'calm' }); clock.advance(1000);
  let day = (await a.call('moment.calendar', { month: '2026-10' })).days[0];
  assert.equal(day.moods.find(item => item.ownerId === 'a').mood, 'calm');
  // Later the check-in is refreshed: its creation time is older than the plain
  // record above, so only a "last touched" ranking can keep it on top.
  await a.call('moment.setMood', { mood: 'happy' });
  day = (await a.call('moment.calendar', { month: '2026-10' })).days[0];
  assert.equal(day.moods.find(item => item.ownerId === 'a').mood, 'happy');
  assert.equal(day.moods.find(item => item.ownerId === 'b').mood, 'miss');
});

test('comments stay inside the moment, name their author and count', async () => {
  const { a,b,clock } = await setup();
  const record = await a.call('moment.create', { requestId: 'r', text: '今天的云' });
  const updated = await b.call('moment.comment', { id: record._id, text: '看到了' });
  assert.equal(updated.commentCount, 1);
  assert.equal(updated.comments[0].text, '看到了');
  assert.equal(updated.comments[0].authorNickname, (await b.call('profile.get')).nickname);
  clock.advance(4000);
  const second = await a.call('moment.comment', { id: record._id, text: ' ' + '我也喜欢' + ' ' });
  assert.equal(second.commentCount, 2); assert.equal(second.comments[1].text.trim(), '我也喜欢');
  assert.equal((await a.call('moment.list')).items[0].commentCount, 2);
});

test('comments reject empty or oversized text, dedupe double taps and forbid outsiders', async () => {
  const { a,b,c,clock } = await setup();
  const record = await a.call('moment.create', { requestId: 'r', text: '今天' });
  await assert.rejects(a.call('moment.comment', { id: record._id, text: '  ' }), { code: 'INVALID_INPUT' });
  await assert.rejects(a.call('moment.comment', { id: record._id, text: 'x'.repeat(201) }), { code: 'INVALID_INPUT' });
  await a.call('moment.comment', { id: record._id, text: '你好' });
  clock.advance(500);
  const repeated = await a.call('moment.comment', { id: record._id, text: '你好' });
  assert.equal(repeated.commentCount, 1, 'a double tap must not post twice');
  clock.advance(4000);
  assert.equal((await a.call('moment.comment', { id: record._id, text: '你好' })).commentCount, 2);
  const foreign = await c.call('moment.setMood', { mood: 'calm' });
  await assert.rejects(b.call('moment.comment', { id: foreign._id, text: '在吗' }), { code: 'FORBIDDEN' });
});

test('only the comment author removes it and removal never touches the record', async () => {
  const { a,b } = await setup();
  const record = await a.call('moment.create', { requestId: 'r', text: '晚安' });
  const commented = await a.call('moment.comment', { id: record._id, text: '想你' });
  const before = await a.call('moment.get', { id: record._id });
  await assert.rejects(b.call('moment.commentRemove', { id: record._id, commentId: commented.comments[0]._id }), { code: 'FORBIDDEN' });
  const removed = await a.call('moment.commentRemove', { id: record._id, commentId: commented.comments[0]._id });
  assert.equal(removed.commentCount, 0);
  const after = await a.call('moment.get', { id: record._id });
  assert.equal(after.updatedAt, before.updatedAt, 'comments must not change the record timestamp');
});

test('memories keep no comments and stored shapes survive validation', async () => {
  const { a } = await setup();
  const memory = await a.call('memory.create', { requestId: 'm', title: '一天', text: '记得', date: '2026-10-16' });
  assert.equal(memory.commentCount, 0);
  assert.throws(() => a.call('memory.comment', { id: memory._id, text: '好' }), { code: 'UNKNOWN_ACTION' });
  const mood = await a.call('moment.setMood', { mood: 'calm' });
  assert.equal((await a.call('moment.get', { id: mood._id })).checkin, true);
  const corrupt = { users: [], spaces: [], invitations: [], wishes: [], countdowns: [], memories: [], media: [], interactions: [],
    moments: [{ _id: 'x', spaceId: 's', ownerId: 'a', requestId: 'r', createdAt: 1, updatedAt: 1, deletedAt: null, text: '', mediaIds: [], mood: 'calm', comments: [{ _id: 'c', ownerId: 'a', text: '', createdAt: 2 }] }] };
  assert.throws(() => createMemoryStore(corrupt), /STORAGE_CORRUPT|格式异常/);
});

test('likes are idempotent per member, cancel only self and never reorder the mood record', async () => {
  const { a,b,c } = await setup();
  const record = await a.call('moment.create', { requestId: 'likes', text: '今天的云' });
  assert.equal(record.likeCount, 0); assert.deepEqual(record.likedBy, []);
  const liked = await b.call('moment.like', { id: record._id, liked: true });
  assert.equal(liked.likeCount, 1); assert.deepEqual(liked.likedBy, ['b']);
  assert.equal((await b.call('moment.like', { id: record._id, liked: true })).likeCount, 1);
  assert.equal((await a.call('moment.like', { id: record._id, liked: true })).likeCount, 2);
  const canceled = await b.call('moment.like', { id: record._id, liked: false });
  assert.deepEqual(canceled.likedBy, ['a']); assert.equal(canceled.updatedAt, record.updatedAt);
  assert.equal((await b.call('moment.like', { id: record._id, liked: false })).likeCount, 1);
  assert.equal((await a.call('moment.list')).items[0].likeCount, 1);
  await assert.rejects(c.call('moment.like', { id: record._id, liked: true }), { code: 'FORBIDDEN' });
  await assert.rejects(a.call('moment.like', { id: record._id, liked: 'yes' }), { code: 'INVALID_INPUT' });
  const memory = await a.call('moment.cherish', { id: record._id });
  assert.equal(memory.likeCount, 0);
  assert.throws(() => a.call('memory.like', { id: memory._id, liked: true }), { code: 'UNKNOWN_ACTION' });
  await a.call('moment.delete', { id: record._id });
  await assert.rejects(b.call('moment.like', { id: record._id, liked: true }), { code: 'FORBIDDEN' });
});
