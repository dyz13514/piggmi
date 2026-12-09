const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../miniprogram/data/local-store.js');
const profile = require('../miniprogram/domain/profile.js');
const spaces = require('../miniprogram/domain/spaces.js');
const wishes = require('../miniprogram/domain/wishes.js');
const letters = require('../miniprogram/domain/letters.js');
const countdowns = require('../miniprogram/domain/countdowns.js');
const meeting = require('../miniprogram/domain/meeting.js');
const interactions = require('../miniprogram/domain/interactions.js');
const checkins = require('../miniprogram/domain/checkins.js');
const periods = require('../miniprogram/domain/periods.js');
const privatePhotos = require('../miniprogram/domain/private-photos.js');
const { createJournal } = require('../miniprogram/domain/journal.js');
const { assemble } = require('../miniprogram/domain/export.js');
const { today, addDays } = require('../miniprogram/domain/calendar.js');
const { makeClock, makeIds } = require('./helpers.cjs');
const a = { userId: 'demo-a' }, b = { userId: 'demo-b' };
const moments = createJournal('moments'), memories = createJournal('memories');
const DAY = 86400000;
async function setup() {
  const store = createMemoryStore(), deps = { clock: makeClock(), ids: makeIds() };
  await profile.getOrCreateProfile(store, a); await profile.getOrCreateProfile(store, b);
  await profile.updateProfile(store, a, { nickname: '小猪' });
  await profile.updateProfile(store, b, { nickname: '小兔', gender: 'male' });
  await spaces.createSpace(store, a, deps);
  await spaces.acceptInvite(store, b, { token: (await spaces.createInvite(store, a, deps)).token }, deps);
  return { store, deps, day: today(deps.clock.now()) };
}
async function seedPhoto(store, userId, spaceId) {
  return store.transaction(state => {
    const id = `media-${state.media.length + 1}`;
    state.media.push({ _id: id, spaceId, ownerId: userId, path: `cloud://piggymi-env.${spaceId}/${id}.jpg`, status: 'ready', createdAt: 1 });
    return id;
  });
}
const allParts = require('../miniprogram/domain/handbook.js').parts.map(part => part.key);
const sectionOf = (model, id) => model.sections.find(section => section.id === id);
test('assemble exports shared content with permission filtering intact', async () => {
  const { store, deps, day } = await setup();
  const spaceId = (await spaces.getCurrentSpace(store, a))._id;
  const photo = await seedPhoto(store, a.userId, spaceId);
  await moments.create(store, a, { requestId: 'm1', text: '今天的晚霞', mood: 'happy', activity: '散步' }, deps);
  await moments.create(store, b, { requestId: 'm2', mood: 'miss' }, deps);
  const moment = await moments.create(store, a, { requestId: 'm3', text: '一条有评论的记录' }, deps);
  await moments.comment(store, b, { id: moment._id, text: '好看' }, deps);
  await memories.create(store, a, { requestId: 'mm1', title: '第一次见面', date: '2026-11-01', text: '记得那天下小雨。' }, deps);
  await wishes.create(store, a, { requestId: 'w1', title: '一起看海', kind: 'mine', visibility: 'shared', category: 'place', mediaIds: [photo] }, deps);
  await wishes.create(store, a, { requestId: 'w2', title: '惊喜派对', kind: 'mine', visibility: 'private', note: '不能让对方看到' }, deps);
  await countdowns.create(store, a, { requestId: 'c1', title: '纪念日', targetDate: '2027-05-20', remindDays: 3 }, deps);
  const plan = await countdowns.create(store, a, { requestId: 'c2', title: '旅行准备', targetDate: '2027-03-01' }, deps);
  await meeting.add(store, a, { id: plan._id, requestId: 'p1', title: '订机票' }, deps);
  const habit = await checkins.create(store, a, { requestId: 'h1', title: '喝水' }, deps);
  await checkins.set(store, a, { habitId: habit.items[0]._id, date: day, completed: true, emoji: '💧', note: '八杯' }, deps);
  await interactions.send(store, a, { kind: 'miss', requestId: 'i1' }, deps);
  deps.clock.advance(4000);
  await interactions.send(store, a, { kind: 'hug', requestId: 'i2' }, deps);
  const model = await assemble(store, b, deps, allParts);
  assert.deepEqual(new Set(model.cover.names), new Set(['小猪', '小兔']));
  const entries = model.dates.find(date => date.heading === day).entries;
  assert.ok(entries.some(e => e.lines.includes('心情：☺ 开心') && e.lines.includes('小事：散步')));
  assert.deepEqual(entries.find(e => e.lines.includes('一条有评论的记录')).comments, [{author:'小兔',text:'好看'}]);
  assert.ok(entries.some(e => e.title.includes('小猪 · 打卡「喝水」') && e.lines.includes('八杯')));
  assert.ok(entries.some(e => e.title.includes('收到小猪的想你')));
  assert.ok(entries.at(-1).title.includes('收到小猪的抱抱'));
  assert.ok(model.dates.some(date => date.heading === '2026-11-01' && date.entries.some(e => e.title.includes('第一次见面'))));
  assert.equal(sectionOf(model, 'wishes').entries[0].photoIds.length, 1);
  assert.equal(sectionOf(model, 'private-wishes'), undefined);
  assert.deepEqual(sectionOf(model, 'meetings').entries[0].lines, ['□ 订机票 · 小猪']);
  assert.ok(model.dates.find(date => date.heading === '2027-05-20').tags.includes('纪念日'));
  const own = await assemble(store, a, deps, ['private-wishes']);
  assert.equal(sectionOf(own, 'private-wishes').entries[0].title, '惊喜派对');
  assert.deepEqual(own.dates, []);
  assert.deepEqual(own.photos, []);
  const diary = await assemble(store, b, deps, ['moments','checkins']);
  assert.deepEqual(diary.sections, []);
  assert.equal(diary.dates.length, 1);
  assert.deepEqual(diary.dates[0].tags, []);
  assert.deepEqual(diary.photos, []);
  await assert.rejects(assemble(store, b, deps, []), {code:'INVALID_INPUT'});
  assert.equal(model.estimate.cloudPhotos, 1);
  assert.equal(model.estimate.knownBytes, 0);
});
test('letters export keeps locked content sealed and embeds letter photos', async () => {
  const { store, deps, day } = await setup();
  const tomorrow = today(deps.clock.now() + DAY);
  const sealed = await privatePhotos.add(store, a, { encoded: '/9j/' + 'A'.repeat(120), requestId: 'lp1' }, deps);
  await letters.save(store, a, { requestId: 'l1', title: '给未来的你', text: '等到了再打开', mediaIds: [sealed._id], openDate: tomorrow, send: true }, deps);
  const asOwner = await assemble(store, a, deps, ['letters']);
  const ownerLetter = sectionOf(asOwner, 'letters').entries[0];
  assert.ok(ownerLetter.lines.some(line => line.includes('等到了再打开')));
  assert.equal(ownerLetter.photoIds.length, 1);
  assert.equal(asOwner.estimate.knownBytes > 0, true);
  const receiver = await assemble(store, b, deps, ['letters']);
  const locked = sectionOf(receiver, 'letters').entries[0];
  assert.ok(locked.lines.some(line => line.includes('未到开启日期，正文暂不导出')));
  assert.equal(locked.photoIds.length, 0);
  assert.equal(receiver.photos.length, 0);
  deps.clock.advance(2 * DAY);
  const opened = await assemble(store, b, deps, ['letters']);
  const unlockedLetter = sectionOf(opened, 'letters').entries[0];
  assert.ok(unlockedLetter.lines.some(line => line.includes('等到了再打开')));
  assert.equal(unlockedLetter.photoIds.length, 1);
  assert.equal(opened.photos[0].encoded.length > 0, true);
});
test('period export follows sharing consent and record ownership', async () => {
  const { store, deps, day } = await setup();
  const relationId = (await spaces.getCurrentSpace(store, a)).relationId;
  await profile.updateProfile(store, a, { nickname: '小猪', gender: 'female' });
  // 保存记录会同步开启共享；导出必须跟随当前的共享意愿。
  await periods.configure(store, a, { enabled: true, relationId }, deps);
  await periods.save(store, a, { requestId: 'pd1', kind: 'period', startDate: day, endDate: day, relationId }, deps);
  const shared = await assemble(store, b, deps, ['periods']);
  assert.ok(shared.dates[0].tags.includes('小猪 · 经期'));
  assert.deepEqual((await assemble(store, b, deps)).dates, []);
  const own = await assemble(store, a, deps, ['periods']);
  assert.ok(own.dates[0].tags.includes('小猪 · 经期'));
  await periods.configure(store, a, { enabled: false, relationId }, deps);
  const hidden = await assemble(store, b, deps, ['periods']);
  assert.deepEqual(hidden.dates, []);
});
test('assemble requires a space and skips empty sections', async () => {
  const store = createMemoryStore(), deps = { clock: makeClock(), ids: makeIds() };
  await profile.getOrCreateProfile(store, a);
  await assert.rejects(assemble(store, a, deps), { code: 'SPACE_REQUIRED' });
  const { store: paired } = await setup();
  const model = await assemble(paired, a, { clock: makeClock(), ids: makeIds() });
  assert.deepEqual(model.sections, []);
  assert.deepEqual(model.photos, []);
  assert.equal(model.cover.coverPhotoId, null);
});

test('date-limited export includes both ends and excludes outside records, media and comments', async () => {
  const { store, deps, day } = await setup();
  const next = addDays(day, 1), after = addDays(day, 2);
  const spaceId = (await spaces.getCurrentSpace(store, a))._id;
  const outsidePhoto = await seedPhoto(store, a.userId, spaceId);
  const moment = await moments.create(store, a, { requestId: 'range-m1', recordDate: day, text: '第一天' }, deps);
  await moments.comment(store, b, { id: moment._id, text: '段内评论' }, deps);
  await moments.create(store, a, { requestId: 'range-m2', recordDate: addDays(day, -1), mediaIds: [outsidePhoto] }, deps);
  await memories.create(store, a, { requestId: 'range-mm', date: next, title: '最后一天', text: '最后一天的回忆' }, deps);
  await wishes.create(store, a, { requestId: 'range-w1', title: '段内心愿', kind: 'mine', visibility: 'shared' }, deps);
  await letters.save(store, a, { requestId: 'range-l1', title: '段内开信', text: '段内信件正文', mediaIds: [], openDate: next, send: true }, deps);
  await letters.save(store, a, { requestId: 'range-l2', title: '段外开信', text: '段外信件正文', mediaIds: [], openDate: after, send: true }, deps);
  const plan = await countdowns.create(store, a, { requestId: 'range-c1', title: '段外见面', targetDate: after }, deps);
  await meeting.add(store, a, { id: plan._id, requestId: 'range-p1', title: '段外计划' }, deps);
  deps.clock.advance(2 * DAY);
  await moments.comment(store, b, { id: moment._id, text: '段外评论' }, deps);
  await wishes.create(store, a, { requestId: 'range-w2', title: '段外心愿', kind: 'mine', visibility: 'shared' }, deps);

  const range = { startDate: day, endDate: next };
  const model = await assemble(store, b, deps, allParts, range);
  assert.deepEqual(model.range, range);
  assert.deepEqual(model.dates.map(date => date.heading), [day, next]);
  assert.deepEqual(model.photos, []);
  assert.deepEqual(model.dates[0].entries[0].comments.map(comment => comment.text), ['段内评论']);
  assert.equal(model.dates[1].entries[0].title, '最后一天');
  assert.deepEqual(sectionOf(model, 'wishes').entries.map(entry => entry.title), ['段内心愿']);
  assert.deepEqual(sectionOf(model, 'letters').entries.map(entry => entry.title), [next + ' · 段内开信']);
  assert.equal(sectionOf(model, 'meetings'), undefined);
  for (const invalid of [{ startDate: next, endDate: day }, { startDate: '2027-02-30', endDate: '2027-03-01' }, { startDate: day }]) {
    await assert.rejects(assemble(store, b, deps, allParts, invalid), { code: 'INVALID_INPUT' });
  }
});

test('a date range includes recurring countdowns and overlapping period records on in-range dates', async () => {
  const { store, deps, day } = await setup();
  const relationId = (await spaces.getCurrentSpace(store, a)).relationId;
  await profile.updateProfile(store, a, { nickname: '小猪', gender: 'female' });
  await periods.configure(store, a, { enabled: true, relationId }, deps);
  await periods.save(store, a, { requestId: 'range-period', kind: 'period', startDate: addDays(day, -2), endDate: day, relationId }, deps);
  // Export reads the repeat rule already stored on a countdown.
  const recurring = await countdowns.create(store, a, { requestId: 'range-repeat', title: '每周通话', targetDate: addDays(day, -7) }, deps);
  await store.transaction(state => { state.countdowns.find(record => record._id === recurring._id).repeat = 'weekly'; });

  const range = { startDate: day, endDate: day };
  const model = await assemble(store, b, deps, ['countdowns', 'periods'], range);
  assert.deepEqual(model.dates.map(date => [date.heading, date.tags]), [[day, ['每周通话', '小猪 · 经期']]]);
});
