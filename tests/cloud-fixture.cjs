const assert = require('node:assert/strict');
const { createHandler } = require('../cloudfunctions/piggymiApi/handler.js');
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
function database() {
  const records = new Map(), reads = [];
  function collection(name, transaction) {
    return {
      doc(id) { const key = `${name}/${id}`; return {
        async get() { reads.push(key); const value = records.get(key); if (transaction) transaction.reads.set(key, clone(value)); return { data: clone(value || null) }; },
        async set({ data }) { const value = { ...clone(data), _id: id }; if (transaction) transaction.writes.set(key, value); else records.set(key, value); },
        async update({ data }) {
          const value = records.get(key); if (!value) throw Object.assign(Error('not found'), { code: 'DOCUMENT_NOT_EXIST' });
          const patch = { ...data }; for (const [field, operate] of Object.entries(patch)) if (operate && typeof operate === 'object' && typeof operate.$inc === 'number') patch[field] = (value[field] || 0) + operate.$inc;
          records.set(key, { ...clone(value), ...patch });
        },
        async remove() { if (transaction) transaction.writes.set(key, null); else records.delete(key); }
      }; },
      where(filter) { let offset = 0, limit = 100; const query = {
        orderBy() { return query; }, skip(value) { offset = value; return query; }, limit(value) { limit = value; return query; },
        async get() { reads.push(`${name}/query`); return { data: [...records.entries()].filter(([key, value]) => key.startsWith(name + '/') && Object.entries(filter).every(([field, expected]) => expected && Array.isArray(expected.$in) ? expected.$in.includes(value[field]) : value[field] === expected)).map(([,value]) => clone(value)).sort((a,b) => a._id.localeCompare(b._id)).slice(offset, offset + limit) }; }
      }; return query; }
    };
  }
  return { records, reads, command: { in: values => ({ $in: values }), inc: value => ({ $inc: value }) }, collection: name => collection(name), async runTransaction(callback) {
    const transaction = { reads: new Map(), writes: new Map(), collection: name => collection(name, transaction) };
    await callback(transaction);
    for (const [key, expected] of transaction.reads) if (JSON.stringify(records.get(key)) !== JSON.stringify(expected === undefined ? undefined : expected)) throw Object.assign(Error('conflict'), { code: 'DATABASE_TRANSACTION_CONFLICT' });
    for (const [key, record] of transaction.writes) { if (record) records.set(key, record); else records.delete(key); }
    // wx-server-sdk 4.x ignores the transaction callback's return value.
    return undefined;
  } };
}
function setup() {
  const db = database(), appId = 'test-app', env = 'test-env';
  const callAs = openid => createHandler({ db, appId, env, cloud: { getWXContext: () => ({ APPID: appId, OPENID: openid, SOURCE: 'wx_client' }), getTempFileURL: async ({fileList}) => ({ fileList: fileList.map(fileID => ({ fileID, status: 0, tempFileURL: `https://files.test/${encodeURIComponent(fileID)}` })) }) } });
  const A = callAs('A'), B = callAs('B'), C = callAs('C');
  return { db, A, B, C, appId, env, callAs };
}
async function ok(call, action, data) { if (action === 'profile.get') data = { consent: true, ...(data || {}) }; const result = await call({ action, data }); assert.equal(result.ok, true, JSON.stringify(result)); return result.data; }
async function pair(s) { await ok(s.A,'profile.get'); await ok(s.B,'profile.get'); await ok(s.A,'space.create'); await ok(s.B,'space.create'); const invite = await ok(s.A,'invite.create'); await ok(s.B,'invite.accept',{token:invite.token}); return invite; }

module.exports = { setup, ok, pair, database, clone };
