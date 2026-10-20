const test = require('node:test'), assert = require('node:assert/strict');
const { createMemoryStore } = require('../miniprogram/data/local-store');
const { createActions } = require('../miniprogram/domain/actions');
const { makeClock, makeIds } = require('./helpers.cjs');
async function setup() {
  const store = createMemoryStore(), deps = { clock: makeClock(Date.parse('2026-10-15T00:00:00Z')), ids: makeIds() };
  const a = createActions(store, { userId: 'a' }, deps), b = createActions(store, { userId: 'b' }, deps), c = createActions(store, { userId: 'c' }, deps);
  for (const client of [a,b,c]) await client.call('profile.get');
  await a.call('space.create'); const invite = await a.call('invite.create'); await b.call('invite.accept', { token: invite.token }); await c.call('space.create');
  return { store, deps, a, b, c };
}
test('mood-only and activity-only records are shared, retain explicit dates and validate empty/bad input', async () => {
  const { a,b,c } = await setup();
  const mood = await a.call('moment.create', { requestId:'m', mood:'miss', recordDate:'2024-02-29' });
  assert.equal((await b.call('moment.get', {id:mood._id})).moodLabel, '想你');
  assert.equal(mood.dateLabel, '2024-02-29');
  await a.call('moment.update', {id:mood._id, activity:'散步'});
  assert.equal((await a.call('moment.get', {id:mood._id})).recordDate, '2024-02-29');
  const activity = await b.call('moment.create', {requestId:'a',activity:'学了 Java',recordDate:'2026-10-01'});
  assert.equal((await a.call('moment.get',{id:activity._id})).activity,'学了 Java');
  for (const patch of [{mood:'bad'}, {recordDate:'2026-02-29',mood:'calm'}, {}, {activity:'x'.repeat(41)}]) await assert.rejects(a.call('moment.create',{requestId:'bad',...patch}),{code:'INVALID_INPUT'});
  await assert.rejects(c.call('moment.get',{id:mood._id}),{code:'FORBIDDEN'});
  await assert.rejects(b.call('moment.update',{id:mood._id,text:'other'}),{code:'FORBIDDEN'});
});
test('calendar covers all pages, member filters, legacy dates, deletion and other-space counts', async () => {
  const { a,b,c,store } = await setup();
  for(let i=0;i<23;i++) await a.call('moment.create',{requestId:String(i),mood:'happy',recordDate:'2024-02-29'});
  const other = await b.call('moment.create',{requestId:'other',activity:'工作',recordDate:'2024-02-29'});
  await c.call('moment.create',{requestId:'outside',text:'outside',recordDate:'2024-02-29'});
  await a.call('wish.create',{requestId:'private',title:'surprise',kind:'mine',visibility:'private'});
  assert.equal((await a.call('moment.calendar',{month:'2024-02'})).days[0].count,24);
  assert.equal((await a.call('moment.calendar',{month:'2024-02',owner:'mine'})).days[0].count,23);
  assert.equal((await a.call('moment.calendar',{month:'2024-02',owner:'partner'})).days[0].count,1);
  const first=await a.call('moment.list',{date:'2024-02-29'}); assert.equal(first.items.length,20);
  assert.equal((await a.call('moment.list',{date:'2024-02-29',cursor:first.nextCursor})).items.length,4);
  await b.call('moment.delete',{id:other._id}); assert.equal((await a.call('moment.calendar',{month:'2024-02'})).days[0].count,23);
  assert.equal((await c.call('moment.calendar',{month:'2024-02'})).days[0].count,1);
  await store.transaction(state=>state.moments.push({_id:'legacy',requestId:'legacy',spaceId:state.users[0].spaceId,ownerId:'a',text:'old',mediaIds:[],createdAt:Date.parse('2026-12-31T17:00:00Z'),updatedAt:0,deletedAt:null}));
  assert.equal((await a.call('moment.calendar',{month:'2027-01'})).days[0].date,'2027-01-01');
  for (const month of ['2026-13','1899-01','2024-2']) await assert.rejects(a.call('moment.calendar',{month}),{code:'INVALID_INPUT'});
});
test('cherishing mood-only preserves chosen date, independent snapshot and gallery cover validity', async () => {
  const { a,b } = await setup();
  const source=await a.call('moment.create',{requestId:'m',mood:'calm',activity:'散步',recordDate:'2024-02-29'});
  const memory=await b.call('moment.cherish',{id:source._id}); assert.equal(memory.date,'2024-02-29'); assert.equal(memory.text,'平静 · 散步');
  await a.call('moment.delete',{id:source._id}); assert.equal((await b.call('memory.get',{id:memory._id})).text,'平静 · 散步');
  await assert.rejects(b.call('memory.update',{id:memory._id,coverMediaId:'foreign'}),{code:'INVALID_INPUT'});
});
