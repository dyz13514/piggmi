const test = require('node:test');
const assert = require('node:assert/strict');
const { load, makeState, makeClock, makeIds } = require('./helpers.cjs');
const { createStore, createMemoryStore } = require('../miniprogram/data/local-store.js');
const profile = require('../miniprogram/domain/profile.js');
const spaces = require('../miniprogram/domain/spaces.js');
const { createJournal } = load('miniprogram/domain/journal.js');
const { createLocalPhotos } = load('miniprogram/services/local-photos.js');
const a = { userId: 'demo-a' }, b = { userId: 'demo-b' }, outsider = { userId: 'demo-outsider' };
async function setup(store = createMemoryStore()) {
  const deps = { clock: makeClock(Date.parse('2026-10-14T00:00:00Z')), ids: makeIds() };
  for (const ctx of [a, b, outsider]) await profile.getOrCreateProfile(store, ctx);
  await spaces.createSpace(store, a, deps);
  const invite = await spaces.createInvite(store, a, deps); await spaces.acceptInvite(store, b, { token: invite.token }, deps);
  return { store, deps, moments: createJournal('moments'), memories: createJournal('memories') };
}
const moment = requestId => ({ requestId, text: '今天看到了好看的云', mediaIds: [] });
const memory = requestId => ({ ...moment(requestId), title: '第一次见面', date: '2026-10-01' });
function fakeFiles() {
  const removed = [], saved = [];
  const fs = { saveFile: opts => { const path = `wxfile://saved/${saved.length}.png`; saved.push(path); opts.success({ savedFilePath: path }); }, removeSavedFile: opts => { removed.push(opts.filePath); opts.success({}); } };
  const platform = { chooseMedia: opts => opts.success({ tempFiles: [{ tempFilePath: '/tmp/a.png' }, { tempFilePath: '/tmp/b.png' }] }), getFileSystemManager: () => fs };
  return { platform, fs, removed, saved };
}
test('journal old cache upgrade is read-only and malformed data is rejected', () => {
  let writes = 0; const store = createStore({ read: makeState, write: () => { writes++; } });
  for (const key of ['moments', 'memories', 'media']) assert.deepEqual(store.read()[key], []);
  assert.equal(writes, 0);
  for (const patch of [{ moments: null }, { memories: [{}] }, { media: {} }]) assert.throws(() => createStore({ read: () => ({ ...makeState(), ...patch }), write: () => {} }), { code: 'STORAGE_CORRUPT' });
});
test('journals enforce membership, author edits, empty input and idempotent soft deletion', async () => {
  const { store, deps, moments, memories } = await setup();
  for (const [journal, input] of [[moments, moment], [memories, memory]]) {
    const one = await journal.create(store, a, { ...input('one'), ownerId: b.userId, spaceId: 'fake' }, deps);
    assert.equal(one.ownerId, a.userId); assert.equal((await journal.get(store, b, { id: one._id })).text, one.text);
    assert.equal((await journal.create(store, a, input('one'), deps))._id, one._id);
    await assert.rejects(journal.update(store, b, { id: one._id, text: 'changed' }, deps), { code: 'FORBIDDEN' });
    await assert.rejects(journal.remove(store, b, { id: one._id }, deps), { code: 'FORBIDDEN' });
    await assert.rejects(journal.create(store, a, { ...input('bad'), text: '  ' }, deps), { code: 'INVALID_INPUT' });
    await assert.rejects(journal.get(store, outsider, { id: one._id }), { code: 'SPACE_REQUIRED' });
    await journal.remove(store, a, { id: one._id }, deps);
    await assert.rejects(journal.create(store, a, input('one'), deps), { code: 'REQUEST_ALREADY_USED' });
    assert.equal((await journal.list(store, b)).items.length, 0);
  }
  await assert.rejects(memories.create(store, a, { ...memory('date'), date: '2026-02-29' }, deps), { code: 'INVALID_INPUT' });
});
test('photos use persistent paths, sharing permits partner references and excludes other spaces', async () => {
  const { store, deps, moments } = await setup(); const files = fakeFiles();
  let userId = a.userId; const photos = createLocalPhotos({ ...deps, store, platform: files.platform, session: { currentUserId: () => userId } });
  const picked = await photos.choose(9, () => true); assert.equal(picked.length, 2); assert.equal(picked[0].path, files.saved[0]);
  await assert.rejects(moments.create(store, b, { ...moment('draft'), mediaIds: picked.map(v => v._id) }, deps), { code: 'FORBIDDEN' });
  const shared = await moments.create(store, a, { ...moment('photo'), text: '', mediaIds: picked.map(v => v._id) }, deps);
  assert.equal((await moments.get(store, b, { id: shared._id })).photos[0].path, files.saved[0]);
  // Photos stay with the space that owns them: the partner can view them but cannot file them into their own space.
  await assert.rejects(moments.create(store, b, { ...moment('copy'), mediaIds: picked.map(v => v._id) }, deps), { code: 'FORBIDDEN' });
  await spaces.createSpace(store, outsider, deps);
  await assert.rejects(moments.get(store, outsider, { id: shared._id }), { code: 'FORBIDDEN' });
  await assert.rejects(moments.create(store, outsider, { ...moment('steal'), mediaIds: picked.map(v => v._id) }, deps), { code: 'FORBIDDEN' });
  await photos.discard(picked.map(v => v._id)); assert.equal(files.removed.length, 0);
});
test('simultaneous cherishing creates one snapshot, and source edits/deletion keep it intact', async () => {
  const { store, deps, moments, memories } = await setup(); const files = fakeFiles();
  const photos = createLocalPhotos({ ...deps, store, platform: files.platform, session: { currentUserId: () => a.userId } });
  const picked = await photos.choose(9, () => true);
  const source = await moments.create(store, a, { ...moment('source'), mediaIds: picked.map(v => v._id) }, deps);
  const [first, second] = await Promise.all([moments.cherish(store, b, { id: source._id }, deps), moments.cherish(store, a, { id: source._id }, deps)]);
  assert.equal(first._id, second._id); assert.equal(store.read().memories.length, 1);
  await moments.update(store, a, { id: source._id, text: '改了', mediaIds: [] }, deps); await moments.remove(store, a, { id: source._id }, deps);
  const kept = await memories.get(store, a, { id: first._id }); assert.equal(kept.text, source.text); assert.equal(kept.photos.length, 2); assert.equal(kept.date, '2026-10-14');
  await photos.discard(picked.map(v => v._id)); assert.equal(files.removed.length, 0);
});
test('journal pagination and failed snapshot writes preserve all previous content', async () => {
  let fail = false; const store = createStore({ read: makeState, write: () => { if (fail) throw Error('full'); } });
  const { deps, moments } = await setup(store);
  for (let i = 0; i < 23; i++) await moments.create(store, a, moment(`r-${i}`), deps);
  const first = await moments.list(store, b); const next = await moments.list(store, b, { cursor: first.nextCursor });
  assert.equal(first.items.length, 20); assert.equal(next.items.length, 3);
  const before = store.read(); fail = true;
  await assert.rejects(moments.cherish(store, b, { id: first.items[0]._id }, deps), { code: 'STORAGE_WRITE_FAILED' }); assert.deepEqual(store.read(), before);
});
test('partial save and failed registration clean new files; cancellation is harmless', async () => {
  let fail = false; const store = createStore({ read: makeState, write: () => { if (fail) throw Error('full'); } }); const { deps } = await setup(store);
  const files = fakeFiles(); const photos = createLocalPhotos({ ...deps, store, platform: files.platform, session: { currentUserId: () => a.userId } });
  const realSave = files.fs.saveFile; let n = 0;
  files.fs.saveFile = opts => ++n === 2 ? opts.fail({ errMsg: 'full' }) : realSave(opts);
  await assert.rejects(photos.choose(9, () => true)); assert.equal(files.removed.length, 1); assert.equal(store.read().media.length, 0);
  files.fs.saveFile = realSave; fail = true;
  await assert.rejects(photos.choose(9, () => true), { code: 'STORAGE_WRITE_FAILED' }); assert.equal(files.removed.length, 3);
  files.platform.chooseMedia = opts => opts.fail({ errMsg: 'chooseMedia:fail cancel' }); assert.deepEqual(await photos.choose(9, () => true), []);
});
test('identity changes while selecting or saving never attach the result to another user', async () => {
  const { store, deps } = await setup(); const files = fakeFiles(); let userId = a.userId;
  const photos = createLocalPhotos({ ...deps, store, platform: files.platform, session: { currentUserId: () => userId } });
  files.platform.chooseMedia = opts => { userId = b.userId; opts.success({ tempFiles: [{ tempFilePath: '/tmp/a.png' }] }); };
  assert.deepEqual(await photos.choose(9, () => true), []); assert.equal(files.saved.length, 0);
  userId = a.userId; files.platform.chooseMedia = opts => opts.success({ tempFiles: [{ tempFilePath: '/tmp/a.png' }] });
  const realSave = files.fs.saveFile; files.fs.saveFile = opts => { userId = b.userId; realSave(opts); };
  assert.deepEqual(await photos.choose(9, () => true), []); assert.equal(store.read().media.length, 0); assert.equal(files.removed.length, 1);
});
test('invalid photo references, too many pictures and malformed stored references fail closed', async () => {
  const { store, deps, moments } = await setup(); const before = store.read();
  for (const extra of [{ mediaIds: ['missing'] }, { mediaIds: Array.from({ length: 10 }, (_, i) => `photo-${i}`) }, { mediaIds: ['one', 'one'] }, { text: 'x'.repeat(2001) }]) await assert.rejects(moments.create(store, a, { ...moment('bad'), ...extra }, deps));
  assert.deepEqual(store.read(), before);
  await moments.create(store, a, moment('one'), deps);
  const corrupt = store.read(); corrupt.moments[0].mediaIds = ['missing'];
  assert.throws(() => createStore({ read: () => corrupt, write: () => {} }), { code: 'STORAGE_CORRUPT' });
});
