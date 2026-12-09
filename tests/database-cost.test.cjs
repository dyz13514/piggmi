const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, ok, pair } = require('./cloud-fixture.cjs');

test('stable profile and space reads stay within a small document budget without writing', async () => {
  const s = setup(); await pair(s);
  const before = JSON.stringify([...s.db.records]);
  for (const [action, budget] of [['profile.get', 1], ['space.get', 3], ['weather.pair', 4]]) {
    s.db.reads.length = 0;
    await ok(s.A, action);
    assert.ok(s.db.reads.length <= budget, `${action}: ${s.db.reads.length} database operations`);
  }
  assert.equal(JSON.stringify([...s.db.records]), before);
});

test('scoped transaction retries if a partner unbinds before a space read commits', async () => {
  const s = setup(); await pair(s);
  const original = s.db.runTransaction;
  let changed = false;
  s.db.runTransaction = callback => original(async transaction => {
    const value = await callback(transaction);
    if (!changed) { changed = true; await ok(s.B, 'space.unbind'); }
    return value;
  });
  const space = await ok(s.A, 'space.get');
  assert.equal(space.memberIds.length, 1);
  assert.equal(space.pairSpaceId, null);
});

test('SDK-style retries preserve validation errors and refresh stale content snapshots', async () => {
  const s = setup(); await pair(s);
  const transaction = s.db.runTransaction;
  let attempts = 0, changeBeforeNextTransaction = false;
  s.db.runTransaction = async callback => {
    for (let retry = 0; retry < 3; retry++) {
      attempts++;
      try {
        if (changeBeforeNextTransaction) {
          changeBeforeNextTransaction = false;
          const space = [...s.db.records.values()].find(record => Array.isArray(record.memberIds));
          space._rev++;
        }
        await transaction(callback);
        return;
      } catch (_) { /* Match the SDK, which replaces the last thrown error. */ }
    }
    throw Error('Transaction failed');
  };
  const invalid = await s.A({ action: 'profile.update', data: { nickname: '' } });
  assert.equal(invalid.error.code, 'INVALID_INPUT');
  assert.equal(attempts, 1);
  changeBeforeNextTransaction = true;
  const result = await ok(s.A, 'moment.create', { text: '并发变更后仍能保存', requestId: 'concurrent-save' });
  assert.equal(result.text, '并发变更后仍能保存');
  assert.equal(attempts, 3);
});

test('photo calendars work and detail reads avoid unrelated records while preserving access errors', async () => {
  const s = setup(); await pair(s);
  const prepared = await ok(s.A, 'media.prepare');
  await ok(s.A, 'media.complete', { id: prepared.id, fileID: 'cloud://test-env.bucket/' + prepared.cloudPath });
  const moment = await ok(s.A, 'moment.create', { text: '', mediaIds: [prepared.id], recordDate: '2026-10-16', requestId: 'photo' });
  await ok(s.A, 'memory.create', { title: '另一个集合', text: '与日常详情无关', mediaIds: [], date: '2026-10-16', requestId: 'other' });
  s.db.reads.length = 0;
  assert.equal((await ok(s.B, 'moment.calendar', { month: '2026-10' })).days[0].count, 1);
  assert.equal(s.db.reads.some(value => value.startsWith('piggymi_media/')), false);
  s.db.reads.length = 0;
  assert.deepEqual((await ok(s.B, 'moment.list', { date: '2026-10-15' })).items, []);
  assert.equal(s.db.reads.some(value => value.startsWith('piggymi_media/')), false);
  s.db.reads.length = 0;
  assert.equal((await ok(s.B, 'moment.get', { id: moment._id })).photos.length, 1);
  assert.equal(s.db.reads.some(value => value.endsWith('/query')), false);
  assert.equal(s.db.reads.some(value => value.startsWith('piggymi_memories/')), false);
  await ok(s.C, 'profile.get'); await ok(s.C, 'space.create');
  assert.equal((await s.C({ action: 'moment.get', data: { id: moment._id } })).error.code, 'FORBIDDEN');
  await ok(s.A, 'moment.delete', { id: moment._id });
  assert.equal((await s.B({ action: 'moment.get', data: { id: moment._id } })).error.code, 'FORBIDDEN');
});
