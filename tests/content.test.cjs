const test = require('node:test');
const assert = require('node:assert/strict');
const { load, makeClock, makeIds, makeState } = require('./helpers.cjs');
const { createStore, createMemoryStore } = load('miniprogram/data/local-store.js');
const profile = load('miniprogram/domain/profile.js');
const spaces = load('miniprogram/domain/spaces.js');
const wishes = load('miniprogram/domain/wishes.js');
const countdowns = load('miniprogram/domain/countdowns.js');
const dates = load('miniprogram/domain/calendar.js');
const a = { userId: 'demo-a' }, b = { userId: 'demo-b' }, outsider = { userId: 'demo-outsider' };
async function setup(store = createMemoryStore()) {
  const deps = { clock: makeClock(Date.parse('2026-10-13T12:00:00Z')), ids: makeIds() };
  for (const ctx of [a, b, outsider]) await profile.getOrCreateProfile(store, ctx);
  await spaces.createSpace(store, a, deps);
  const invite = await spaces.createInvite(store, a, deps);
  await spaces.acceptInvite(store, b, { token: invite.token }, deps);
  return { store, deps };
}
const wishInput = (requestId, extra = {}) => ({ requestId, title: '一起看海', note: '记住你随口说的话', kind: 'remembered', visibility: 'shared', ...extra });
const eventInput = (requestId, extra = {}) => ({ requestId, title: '下次见面', targetDate: '2026-10-15', note: '', ...extra });

test('old foundation data gains empty collections without immediate write', () => {
  let writes = 0;
  const store = createStore({ read: makeState, write: () => { writes++; } });
  assert.deepEqual(store.read().wishes, []); assert.deepEqual(store.read().countdowns, []); assert.equal(writes, 0);
});
test('corrupt new collections are preserved without writes', () => {
  for (const patch of [{ wishes: null }, { countdowns: {} }, { wishes: [{}] }, { countdowns: [null] }]) {
    let writes = 0;
    assert.throws(() => createStore({ read: () => ({ ...makeState(), ...patch }), write: () => { writes++; } }), { code: 'STORAGE_CORRUPT' });
    assert.equal(writes, 0);
  }
});
test('wish shared/private lists and guessed detail enforce membership and visibility', async () => {
  const { store, deps } = await setup();
  const shared = await wishes.create(store, a, wishInput('shared', { ownerId: b.userId, spaceId: 'forged' }), deps);
  const secret = await wishes.create(store, a, wishInput('secret', { visibility: 'private' }), deps);
  assert.equal(shared.ownerId, a.userId); assert.notEqual(shared.spaceId, 'forged');
  assert.deepEqual((await wishes.list(store, b, { visibility: 'shared' })).items.map(v => v._id), [shared._id]);
  assert.equal((await wishes.list(store, b, { visibility: 'private' })).items.length, 0);
  assert.equal((await wishes.list(store, a, { visibility: 'private' })).items.length, 1);
  await assert.rejects(wishes.get(store, b, { id: secret._id }), { code: 'FORBIDDEN' });
  await assert.rejects(wishes.get(store, outsider, { id: shared._id }), { code: 'SPACE_REQUIRED' });
  await spaces.createSpace(store, outsider, deps);
  await assert.rejects(wishes.get(store, outsider, { id: shared._id }), { code: 'FORBIDDEN' });
});
test('only author edits wishes; publication requires confirmation and privatization removes partner access', async () => {
  const { store, deps } = await setup(); const record = await wishes.create(store, a, wishInput('one', { visibility: 'private' }), deps);
  await assert.rejects(wishes.update(store, a, { id: record._id, visibility: 'shared' }, deps), { code: 'PUBLIC_CONFIRMATION_REQUIRED' });
  await wishes.update(store, a, { id: record._id, visibility: 'shared', confirmPublic: true, status: 'preparing' }, deps);
  assert.equal((await wishes.get(store, b, { id: record._id })).status, 'preparing');
  await assert.rejects(wishes.update(store, b, { id: record._id, title: 'changed' }, deps), { code: 'FORBIDDEN' });
  await assert.rejects(wishes.remove(store, b, { id: record._id }, deps), { code: 'FORBIDDEN' });
  await wishes.update(store, a, { id: record._id, visibility: 'private', status: 'fulfilled' }, deps);
  await assert.rejects(wishes.get(store, b, { id: record._id }), { code: 'FORBIDDEN' });
  assert.equal((await wishes.list(store, b, { visibility: 'shared' })).items.length, 0);
});
test('wish creation retries are scoped and soft deletion cannot be undone by replay', async () => {
  const { store, deps } = await setup(); const one = await wishes.create(store, a, wishInput('same'), deps);
  assert.equal((await wishes.create(store, a, wishInput('same'), deps))._id, one._id);
  const other = await wishes.create(store, b, wishInput('same'), deps); assert.notEqual(other._id, one._id);
  await wishes.remove(store, a, { id: one._id }, deps);
  assert.equal(store.read().wishes.find(v => v._id === one._id).deletedAt, deps.clock.now());
  await assert.rejects(wishes.get(store, a, { id: one._id }), { code: 'FORBIDDEN' });
  await assert.rejects(wishes.create(store, a, wishInput('same'), deps), { code: 'REQUEST_ALREADY_USED' });
});
test('wish input validation and failure rollback leave no partial content', async () => {
  let fail = false;
  const store = createStore({ read: makeState, write: () => { if (fail) throw Error('full'); } });
  const { deps } = await setup(store); const before = store.read();
  for (const extra of [{ title: '' }, { title: '🐷'.repeat(81) }, { note: 'a'.repeat(1001) }, { visibility: 'other' }, { kind: 'other' }, { status: 'other' }, { requestId: '' }])
    await assert.rejects(wishes.create(store, a, wishInput('bad', extra), deps), { code: 'INVALID_INPUT' });
  assert.deepEqual(store.read(), before); fail = true;
  await assert.rejects(wishes.create(store, a, wishInput('disk'), deps), { code: 'STORAGE_WRITE_FAILED' });
  assert.deepEqual(store.read(), before);
});
test('wish pagination filters before slicing and visits every authorized record once', async () => {
  const { store, deps } = await setup();
  for (let i = 0; i < 43; i++) { deps.clock.advance(1); await wishes.create(store, a, wishInput(`n${i}`, { visibility: i % 2 ? 'private' : 'shared' }), deps); }
  const seen = []; let cursor = null;
  do { const page = await wishes.list(store, b, { visibility: 'shared', cursor }); seen.push(...page.items.map(v => v._id)); cursor = page.nextCursor; } while (cursor);
  assert.equal(seen.length, 22); assert.equal(new Set(seen).size, 22);
  await assert.rejects(wishes.list(store, b, { visibility: 'invalid' }), { code: 'INVALID_INPUT' });
});
test('calendar parses real dates, handles leap years and uses UTC+8 midnight', () => {
  assert.equal(typeof dates.describeDate, 'function');
  for (const value of ['2026-02-29', '2024-02-30', '2026-13-01', '2026-1-01', '1899-01-01', '2101-01-01']) assert.equal(dates.isValidDate(value), false);
  assert.equal(dates.isValidDate('2024-02-29'), true);
  assert.equal(dates.describeDate('2026-10-14', Date.parse('2026-10-13T15:59:59Z')).days, 1);
  assert.equal(dates.describeDate('2026-10-14', Date.parse('2026-10-13T16:00:00Z')).label, '就是今天');
  assert.equal(dates.describeDate('2026-10-12', Date.parse('2026-10-13T12:00:00Z')).label, '已过去 1 天');
  assert.equal(dates.describeDate('2024-03-01', Date.parse('2024-02-28T12:00:00Z')).days, 2);
});
test('partners manage countdowns; foreign spaces and bogus dates are rejected', async () => {
  const { store, deps } = await setup(); const event = await countdowns.create(store, a, eventInput('one', { featured: true, ownerId: b.userId }), deps);
  assert.equal(event.ownerId, a.userId); assert.equal(event.featured, false);
  await countdowns.update(store, b, { id: event._id, title: '我们的旅行', targetDate: '2026-10-16' }, deps);
  assert.equal((await countdowns.get(store, a, { id: event._id }, deps)).days, 3);
  for (const extra of [{ targetDate: '2026-02-29' }, { title: '' }, { note: 'x'.repeat(501) }]) await assert.rejects(countdowns.create(store, a, eventInput('bad', extra), deps), { code: 'INVALID_INPUT' });
  await spaces.createSpace(store, outsider, deps);
  await assert.rejects(countdowns.get(store, outsider, { id: event._id }, deps), { code: 'FORBIDDEN' });
  await assert.rejects(countdowns.update(store, outsider, { id: event._id, title: 'bad' }, deps), { code: 'FORBIDDEN' });
});
test('countdowns retry idempotently and sort by target date', async () => {
  const { store, deps } = await setup(); const later = await countdowns.create(store, a, eventInput('later'), deps);
  const earlier = await countdowns.create(store, b, eventInput('earlier', { targetDate: '2026-10-14' }), deps);
  assert.equal((await countdowns.create(store, a, eventInput('later'), deps))._id, later._id);
  assert.deepEqual((await countdowns.list(store, a, {}, deps)).items.map(v => v._id), [earlier._id, later._id]);
  assert.equal((await countdowns.list(store, a, {}, deps)).items[0].label, '还有 1 天');
});
test('featuring is atomic, replaces only own space, and deletion clears home card', async () => {
  let fail = false; const store = createStore({ read: makeState, write: () => { if (fail) throw Error('full'); } });
  const { deps } = await setup(store);
  const one = await countdowns.create(store, a, eventInput('one'), deps), two = await countdowns.create(store, b, eventInput('two'), deps);
  await countdowns.feature(store, a, { id: one._id, featured: true }, deps);
  const before = store.read(); fail = true;
  await assert.rejects(countdowns.feature(store, b, { id: two._id, featured: true }, deps), { code: 'STORAGE_WRITE_FAILED' });
  assert.deepEqual(store.read(), before); fail = false;
  await countdowns.feature(store, b, { id: two._id, featured: true }, deps);
  // Each space keeps its own home card; both stay visible to each other.
  assert.equal((await countdowns.featured(store, a, {}, deps))._id, one._id);
  assert.equal((await countdowns.featured(store, b, {}, deps))._id, two._id);
  assert.equal(store.read().countdowns.filter(v => v.featured).length, 2);
  await countdowns.remove(store, a, { id: two._id }, deps);
  // With no card of their own, the partner's featured day stays on the home screen.
  assert.equal((await countdowns.featured(store, b, {}, deps))._id, one._id);
  await assert.rejects(countdowns.get(store, b, { id: two._id }, deps), { code: 'FORBIDDEN' });
});
test('concurrent featuring keeps one per space and does not alter another couple', async () => {
  const { store, deps } = await setup(); await spaces.createSpace(store, outsider, deps);
  const other = await countdowns.create(store, outsider, eventInput('other'), deps);
  await countdowns.feature(store, outsider, { id: other._id, featured: true }, deps);
  const one = await countdowns.create(store, a, eventInput('one'), deps), two = await countdowns.create(store, b, eventInput('two'), deps);
  await Promise.all([countdowns.feature(store, a, { id: one._id, featured: true }, deps), countdowns.feature(store, b, { id: two._id, featured: true }, deps)]);
  assert.equal(store.read().countdowns.filter(v => v.featured).length, 3);
  assert.equal((await countdowns.featured(store, outsider, {}, deps))._id, other._id);
  await countdowns.feature(store, a, { id: two._id, featured: false }, deps);
  assert.equal((await countdowns.featured(store, b, {}, deps))._id, one._id);
  await countdowns.feature(store, a, { id: one._id, featured: false }, deps);
  assert.equal(await countdowns.featured(store, b, {}, deps), null);
});
test('failed wish update/delete preserves privacy and deleted countdown requests cannot replay', async () => {
  let fail = false; const store = createStore({ read: makeState, write: () => { if (fail) throw Error('full'); } });
  const { deps } = await setup(store); const secret = await wishes.create(store, a, wishInput('secret', { visibility: 'private' }), deps);
  const before = store.read(); fail = true;
  await assert.rejects(wishes.update(store, a, { id: secret._id, visibility: 'shared', confirmPublic: true }, deps), { code: 'STORAGE_WRITE_FAILED' });
  await assert.rejects(wishes.remove(store, a, { id: secret._id }, deps), { code: 'STORAGE_WRITE_FAILED' });
  assert.deepEqual(store.read(), before); fail = false;
  const event = await countdowns.create(store, a, eventInput('event'), deps);
  await countdowns.remove(store, b, { id: event._id }, deps);
  await assert.rejects(countdowns.create(store, a, eventInput('event'), deps), { code: 'REQUEST_ALREADY_USED' });
});

test('repeat dates keep their original weekday, month day or anniversary, and the nearest view uses the next occurrence', async () => {
  const { nextOccurrence } = load('miniprogram/domain/countdown-schedule.js');
  const weekly = {targetDate:'2026-10-06',repeat:'weekly'};
  const monthly = {targetDate:'2026-01-31',repeat:'monthly'};
  const yearly = {targetDate:'2024-02-29',repeat:'yearly'};
  assert.equal(nextOccurrence(weekly,'2026-10-12'),'2026-10-13');
  assert.equal(nextOccurrence(weekly,'2026-09-29'),'2026-10-06');
  assert.equal(nextOccurrence(monthly,'2026-02-01'),'2026-02-28');
  assert.equal(nextOccurrence(monthly,'2026-03-01'),'2026-03-31');
  assert.equal(nextOccurrence(yearly,'2027-01-01'),'2027-02-28');
  assert.equal(nextOccurrence(yearly,'2028-01-01'),'2028-02-29');

  const {store,deps} = await setup();
  const create = (key, fields) => countdowns.create(store, a, eventInput(key,fields), deps);
  const thisWeek = await create('weekly',weekly);
  const upcoming = await create('soon',{targetDate:'2026-10-15'});
  const past = await create('past',{targetDate:'2026-10-12'});
  const old = await create('old',{targetDate:'2026-01-10'});
  assert.equal(thisWeek.targetDate,weekly.targetDate);
  assert.equal(thisWeek.displayDate,'2026-10-13');
  const list = await countdowns.list(store,a,{order:'upcoming'},deps);
  assert.deepEqual(list.items.map(record=>record._id),[thisWeek._id,upcoming._id,past._id,old._id]);
  assert.equal((await countdowns.update(store,b,{id:thisWeek._id,note:'修改备注'},deps)).repeat,'weekly');
  await assert.rejects(create('invalid',{repeat:'daily'}),{code:'INVALID_INPUT'});
  await assert.rejects(create('not-string',{repeat:['weekly']}),{code:'INVALID_INPUT'});
});
