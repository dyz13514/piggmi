const test = require('node:test'), assert = require('node:assert/strict');
const { createMemoryStore } = require('../miniprogram/data/local-store');
const { createActions } = require('../miniprogram/domain/actions');
const { makeClock, makeIds } = require('./helpers.cjs');
async function setup() {
  const store = createMemoryStore(), clock = makeClock(Date.parse('2026-10-16T02:00:00Z')), deps = { clock, ids: makeIds() };
  const a = createActions(store, { userId: 'a' }, deps), b = createActions(store, { userId: 'b' }, deps), c = createActions(store, { userId: 'c' }, deps);
  for (const client of [a,b,c]) await client.call('profile.get');
  await a.call('space.create'); await b.call('invite.accept', { token: (await a.call('invite.create')).token }); await c.call('space.create');
  return { a,b,c,clock };
}
test('calendar keeps each member latest mood independently beyond the first daily page', async () => {
  const { a,b,c,clock } = await setup();
  await b.call('moment.create', { requestId:'b', mood:'miss' }); clock.advance(1000);
  await a.call('moment.create', { requestId:'a', mood:'sad' }); clock.advance(1000);
  const latest = await a.call('moment.create', { requestId:'latest', mood:'calm' }); clock.advance(1000);
  for (let i=0;i<25;i++) await a.call('moment.create', { requestId:'text'+i, text:'没有改变心情' });
  await c.call('moment.create', { requestId:'outsider', mood:'happy' });
  const day = (await a.call('moment.calendar', { month:'2026-10' })).days[0];
  assert.equal(day.count,28); assert.equal(day.moods.find(item=>item.ownerId==='a').mood,'calm');
  assert.equal(day.moods.find(item=>item.ownerId==='b').mood,'miss'); assert.equal(day.moods.length,2);
  assert.equal((await a.call('moment.calendar',{month:'2026-10',owner:'partner'})).days[0].moods.length,1);
  await a.call('moment.delete',{id:latest._id});
  assert.equal((await a.call('moment.calendar',{month:'2026-10'})).days[0].moods.find(item=>item.ownerId==='a').mood,'sad');
  assert.equal((await c.call('moment.calendar',{month:'2026-10'})).days[0].moods.length,1);
});
test('per-member mood summaries keep chosen dates and never borrow a mood from a different day', async () => {
  const { a,b }=await setup();
  await a.call('moment.create',{requestId:'past',mood:'happy',recordDate:'2026-10-15'});
  await b.call('moment.create',{requestId:'today',activity:'散步'});
  const days=(await a.call('moment.calendar',{month:'2026-10'})).days;
  assert.deepEqual(days.find(day=>day.date==='2026-10-16').moods,[]);
  assert.equal(days.find(day=>day.date==='2026-10-15').moods[0].ownerId,'a');
});
