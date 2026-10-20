// Synthetic records only. This never connects to CloudBase or spends cloud quota.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { setup, pair } = require('../tests/cloud-fixture.cjs');
const { createActions } = require('../miniprogram/domain/actions.js');
const currentStore = require('../cloudfunctions/piggymiApi/cloud-store.js');

function option(name) {
  const index = process.argv.indexOf(name);
  return index < 0 ? null : process.argv[index + 1];
}
function baselineStore(file) {
  const filename = path.resolve(__dirname, '../cloudfunctions/piggymiApi/cost-baseline.cjs');
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded._compile(fs.readFileSync(file, 'utf8'), filename);
  return loaded.exports;
}
function observeDatabase(db) {
  const metrics = { documentsReturned: 0, transactions: 0 };
  function observeCollection(collection) {
    return {
      ...collection,
      doc(id) {
        const document = collection.doc(id);
        return { ...document, async get() {
          const result = await document.get();
          metrics.documentsReturned += result.data ? 1 : 0;
          return result;
        } };
      },
      where(filter) {
        const query = collection.where(filter), get = query.get;
        query.get = async () => {
          const result = await get();
          metrics.documentsReturned += result.data.length;
          return result;
        };
        return query;
      }
    };
  }
  const collection = db.collection, transaction = db.runTransaction;
  db.collection = name => observeCollection(collection(name));
  db.runTransaction = callback => {
    metrics.transactions++;
    return transaction(tx => callback({ ...tx, collection: name => observeCollection(tx.collection(name)) }));
  };
  return metrics;
}
function seed(db) {
  const spaces = [...db.records.values()].filter(value => value.memberIds);
  const owners = new Map([...db.records.values()].filter(value => value._openid).map(value => [value.spaceId, value._id]));
  const createdAt = Date.parse('2026-10-16T00:00:00Z');
  const save = (table, value) => db.records.set(`piggymi_${table}/${value._id}`, value);
  const base = (i, type) => ({
    _id: `sample-${type}-${i}`, spaceId: spaces[i % 2]._id,
    ownerId: owners.get(spaces[i % 2]._id), requestId: `sample-${type}-${i}`,
    createdAt: createdAt + i * 1000, updatedAt: createdAt + i * 1000, deletedAt: null
  });
  for (let i = 0; i < 500; i++) save('media', { ...base(i, 'photo'), path: `cloud://synthetic/photo-${i}`, status: 'ready' });
  for (let i = 0; i < 160; i++) save('moments', { ...base(i, 'moment'), text: '模拟日常', mediaIds: [`sample-photo-${i}`], recordDate: '2026-10-16', mood: '', activity: '' });
  for (let i = 0; i < 120; i++) save('memories', { ...base(i, 'memory'), title: '模拟回忆', text: '模拟回忆', mediaIds: [`sample-photo-${i}`], date: '2026-10-16', sourceMomentId: null });
  for (let i = 0; i < 80; i++) save('wishes', { ...base(i, 'wish'), title: '模拟心愿', note: '', kind: 'mine', status: 'wanted', category: 'other', visibility: i % 4 === 0 ? 'private' : 'shared', mediaIds: [] });
}
async function main() {
  const fixture = setup();
  await pair(fixture);
  seed(fixture.db);
  const user = [...fixture.db.records.values()].find(value => value._openid === 'A');
  const metrics = observeDatabase(fixture.db);
  const deps = { clock: { now: () => Date.parse('2026-10-17T00:00:00Z') }, ids: { newId: () => 'unused', newToken: () => 'unused' } };
  const before = option('--baseline');
  const stores = before ? { before: baselineStore(before), after: currentStore } : { current: currentStore };
  const scenarios = [
    ['profile.get', {}], ['space.get', {}], ['weather.pair', {}],
    ['moment.list', { date: '2026-10-16' }], ['moment.calendar', { month: '2026-10' }],
    ['memory.list', {}], ['wish.list', {}], ['checkin.calendar', { month: '2026-10' }],
    ['moment.get', { id: 'sample-moment-0' }], ['memory.get', { id: 'sample-memory-0' }]
  ];
  const rows = [];
  for (const [action, data] of scenarios) {
    const row = { action };
    let reference;
    for (const [label, store] of Object.entries(stores)) {
      metrics.documentsReturned = 0; metrics.transactions = 0; fixture.db.reads.length = 0;
      const result = await store.createCloudStore(fixture.db).execute(user._id, action, data,
        memory => createActions(memory, { userId: user._id }, deps).call(action, data), 'A');
      row[label] = { operations: fixture.db.reads.length, documentsReturned: metrics.documentsReturned };
      const serialized = JSON.stringify(result);
      if (reference === undefined) reference = serialized;
      else row.sameResult = reference === serialized;
    }
    rows.push(row);
  }
  const report = { source: 'local synthetic database; not a cloud bill or device benchmark', records: { moments: 160, memories: 120, media: 500, wishes: 80 }, rows };
  if (option('--output')) fs.writeFileSync(option('--output'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
