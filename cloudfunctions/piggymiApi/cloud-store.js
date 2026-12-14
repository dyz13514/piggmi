const { createMemoryStore } = require('./data/local-store.js');
const { DomainError } = require('./domain/errors.js');
const { stampUpdates } = require('./change-signals.js');
const TABLES = ['users', 'spaces', 'invitations', 'wishes', 'countdowns', 'moments', 'memories', 'media', 'interactions','habits','checkins','letters','periods'];
const PREFIX = 'piggymi_';
const clone = value => JSON.parse(JSON.stringify(value));
// These operations only read individual user/space documents, so all reads can
// happen inside one transaction without the hydrate-then-recheck round trip.
const SCOPE_ACTIONS = new Set([
  'profile.get', 'profile.update', 'profile.alias', 'space.create', 'space.get',
  'space.setStartDate','space.cover','avatar.prepare','avatar.complete','avatar.reset','media.prepare','media.complete', 'weather.pair', 'weather.sharing', 'weather.publish',
  'weather.configure', 'weather.target', 'weather.publishPartner', 'weather.refresh',
  'notify.settings', 'notify.configure', 'notify.grant'
]);
const READ_TABLES = {
  'wish.list': ['wishes', 'media'],
  'countdown.list': ['countdowns'],
  'countdown.featured': ['countdowns'],
  'moment.list': ['moments', 'media'],
  'moment.calendar': ['moments'],
  'memory.list': ['memories', 'media'],
  'interaction.list': ['interactions'],
  'checkin.calendar': ['checkins'],
  'letter.list':['letters'], 'letter.summary':['letters']
};
const DETAIL_TABLES = {
  'wish.get': 'wishes', 'countdown.get': 'countdowns',
  'letter.get':'letters',
  'moment.get': 'moments', 'memory.get': 'memories'
};
function missing(error) { return /DOCUMENT_NOT_EXIST|DOCUMENT_NOT_FOUND|document.*not.*exist|document.*not.*found/i.test(`${error.code || ''} ${error.errCode || ''} ${error.message || ''}`); }
async function doc(database, table, id) {
  try { const result = await database.collection(PREFIX + table).doc(id).get(); const value = Array.isArray(result.data) ? result.data[0] : result.data; return value && value._id ? value : null; }
  catch (error) { if (missing(error)) return null; throw error; }
}
async function query(db, table, where) {
  const records = [];
  for (let offset = 0; ; offset += 100) {
    const result = await db.collection(PREFIX + table).where(where).orderBy('_id', 'asc').skip(offset).limit(100).get();
    records.push(...result.data); if (result.data.length < 100) return records;
  }
}
async function referencedMedia(db, state, spaceIds) {
  for (const spaceId of spaceIds) {
    const ids = [...new Set([...state.wishes, ...state.moments, ...state.memories]
      .filter(record => record.spaceId === spaceId)
      .flatMap(record => Array.isArray(record.mediaIds) ? record.mediaIds : []))];
    // Fetch only attached photos; pending uploads and unrelated library images
    // are not needed for read-only lists. Keep batches small and scoped.
    for (let offset = 0; offset < ids.length; offset += 20) {
      state.media.push(...await query(db, 'media', { spaceId, _id: db.command.in(ids.slice(offset, offset + 20)) }));
    }
  }
}
function contentTables(action) {
  if (READ_TABLES[action]) return READ_TABLES[action];
  if(action==='space.cover')return ['media'];
  if(action.startsWith('meeting.'))return ['countdowns','wishes'];
  if(action.startsWith('letter.') || action.startsWith('letterPhoto.'))return ['letters','media','memories'];
  if(action==='revisit.pick')return ['moments','memories','media'];
  if (action === 'space.unbind') return ['memories', 'media'];
  if (action.startsWith('wish.')) return ['wishes','media'];
  if (action.startsWith('countdown.')) return ['countdowns'];
  if (action.startsWith('interaction.')) return ['interactions'];
  if(action.startsWith('checkin.'))return ['habits','checkins'];
  if (action === 'media.discard') return ['wishes','moments','memories','media','letters'];
  if (action.startsWith('moment.') || action.startsWith('memory.')) return ['moments', 'memories', 'media'];
  if (action.startsWith('media.') || action.startsWith('avatar.')) return ['media'];
  if (action === 'profile.delete') return ['wishes', 'countdowns', 'moments', 'memories', 'media', 'interactions','habits','checkins','letters','periods'];
  return [];
}
async function hydrate(db, userId, action, data) {
  const state = Object.fromEntries(TABLES.map(name => [name, []]));
  const locks = new Map();
  async function load(table, id) {
    const key = `${table}/${id}`;
    if (locks.has(key)) return state[table].find(value => value._id === id) || null;
    const value = await doc(db, table, id); locks.set(key, value ? value._rev || 0 : null);
    if (value) state[table].push(value); return value;
  }
  const user = await load('users', userId);
  if (action === 'profile.get') return { state, locks };
  if (user && user.spaceId) await load('spaces', user.spaceId);
  // A paired account also reaches the partner's space; both keep their own records.
  if (user && user.pairSpaceId && action !== 'space.get') await load('spaces', user.pairSpaceId);
  if (action.startsWith('invite.') && typeof data.token === 'string' && data.token.trim()) {
    const result = await query(db, 'invitations', { token: data.token.trim() });
    if (result[0]) { await load('invitations', result[0]._id); await load('spaces', result[0].spaceId); }
  }
  for (const space of state.spaces) {
    for (const id of space.memberIds) await load('users', id);
    if (action.startsWith('invite.') || action === 'profile.delete' || action === 'space.unbind') {
      for (const invite of await query(db, 'invitations', { spaceId: space._id })) await load('invitations', invite._id);
    }
  }
  if(action.startsWith('period.')){
    const {partnerOf}=require('./domain/weather-sharing.js'),{sharing,registered}=require('./domain/periods.js');
    const own=state.spaces.find(s=>user && s._id===user.spaceId),partner=user && partnerOf(state,user);
    // Load only authorized owners. A disabled partner's history is not queried.
    if(user && own && registered(user)){
      const owners=[...(user.gender==='female' ? [user._id]:[]),...(partner && sharing(partner,user,own) ? [partner._id]:[])];
      for(const ownerId of owners){
        const owner=state.users.find(u=>u._id===ownerId);
        if(action==='period.get' && ownerId===user._id && !owner.periodSettings)continue;
        const filter={ownerId};if(action!=='period.save' || ownerId!==userId)filter.deletedAt=null;
        if(ownerId!==user._id){filter.sharedWithId=user._id;filter.relationId=own.relationId || null;}
        state.periods.push(...await query(db,'periods',filter));
      }
    }
    return {state,locks};
  }
  if(['space.get','space.cover'].includes(action))for(const s of state.spaces)if(s.wePage && s.wePage.coverMediaId)await load('media',s.wePage.coverMediaId);
  if(action==='space.cover'){
    if(data.patch && typeof data.patch.coverMediaId==='string' && data.patch.coverMediaId)await load('media',data.patch.coverMediaId);
    return {state,locks};
  }
  if(['avatar.prepare','avatar.reset','media.prepare'].includes(action))return {state,locks};
  if(['avatar.complete','media.complete'].includes(action)){
    if(typeof data.id==='string' && data.id.trim() && data.id.length<=160)await load('media',data.id.trim());
    return {state,locks};
  }
  const spaceIds = [...new Set([user && user.spaceId, user && user.pairSpaceId].filter(Boolean))];
  const detailTable = DETAIL_TABLES[action];
  if (detailTable) {
    if (typeof data.id === 'string' && data.id.trim() && data.id.length <= 160) {
      const record = await load(detailTable, data.id.trim());
      // Leave the authorization decision to the domain, but never fetch media
      // for a record outside the caller's spaces.
      if (record && (!spaceIds.includes(record.spaceId) || record.deletedAt !== null)) {
        state[detailTable] = [];
      } else if (record) {
        for (const id of new Set(record.mediaIds || [])) await load('media', id);
      }
    }
    return { state, locks };
  }
  const mediaRead = READ_TABLES[action] && READ_TABLES[action].includes('media');
  const tables = contentTables(action).filter(table => !mediaRead || table !== 'media');
  for (const spaceId of spaceIds) await Promise.all(tables.map(async table => {
    const filter = { spaceId };
    if (READ_TABLES[action] && table !== 'media' && table !== 'interactions' && table !== 'checkins') filter.deletedAt = null;
    if (action === 'interaction.list') filter.toId = userId;
    if (action === 'letter.summary') {
      filter.recipientId = userId;
      filter.status = 'sent';
    }
    if (action === 'wish.list' && table === 'wishes') {
      if (data.visibility === undefined || ['shared', 'private'].includes(data.visibility)) filter.visibility = data.visibility === undefined ? 'shared' : data.visibility;
      if (data.visibility === 'private') filter.ownerId = userId;
    }
    state[table].push(...await query(db, table, filter));
  }));
  if (action === 'moment.list') {
    const { recordDate } = require('./domain/daily.js');
    state.moments = state.moments.filter(record => (!data.date || recordDate(record) === data.date) &&
      (data.owner !== 'mine' || record.ownerId === userId) && (data.owner !== 'partner' || record.ownerId !== userId));
  }
  if (mediaRead) await referencedMedia(db, state, spaceIds);
  if (tables.includes('media') && (action.startsWith('avatar.') || action === 'profile.delete')) state.media.push(...await query(db, 'media', { spaceId: `avatar:${userId}` }));
  return { state, locks };
}
function changesBetween(state, next, userId, openid) {
  const caller = next.users.find(value => value._id === userId);
  if (caller && openid) caller._openid = openid;
  for (const interaction of next.interactions) {
    const recipient = next.users.find(value => value._id === interaction.toId);
    if (!interaction._openid && recipient && recipient._openid) interaction._openid = recipient._openid;
  }
  const changes = [];
  for (const table of TABLES) {
    const before = new Map(state[table].map(value => [value._id, value]));
    for (const value of next[table]) {
      const previous = before.get(value._id);
      if (JSON.stringify(previous) !== JSON.stringify(value)) {
        changes.push({ table, value, rev: (previous?._rev || 0) + 1 });
      }
      before.delete(value._id);
    }
    for (const value of before.values()) changes.push({ table, value, remove: true });
  }
  // Writers still advance space revisions: content queries must detect pairing,
  // unbinding and concurrent content changes before committing their result.
  if (changes.length) {
    for (const space of state.spaces) {
      if (!changes.some(change => change.table === 'spaces' && change.value._id === space._id)) {
        changes.push({ table: 'spaces', value: space, rev: (space._rev || 0) + 1 });
      }
    }
  }
  return changes;
}
async function operate(state, operation, userId, openid, action, data) {
  // Calendar aggregation reads dates and moods directly from the authorized snapshot.
  // It has no media dependency or writes. execute still verifies the scope revisions.
  if (action === 'moment.calendar') return { result: await operation({ read: () => state }), changes: [] };
  const memory = createMemoryStore(state);
  const result = await operation(memory);
  const next = memory.read();
  stampUpdates(state, next, action, userId, data && data._clientMutationId);
  return { result, changes: changesBetween(state, next, userId, openid) };
}
async function commit(transaction, changes) {
  for (const change of changes) {
    const ref = transaction.collection(PREFIX + change.table).doc(change.value._id);
    if (change.remove) await ref.remove();
    else {
      const { _id, ...value } = clone(change.value);
      await ref.set({ data: { ...value, _rev: change.rev } });
    }
  }
}
function conflict(error) {
  return /TRANSACTION_CONFLICT|DATABASE_TRANSACTION_CONFLICT/i.test(`${error.code || ''} ${error.errCode || ''}`);
}
function createCloudStore(db) {
  return {
    async execute(userId, action, data, operation, openid) {
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          if (SCOPE_ACTIONS.has(action)) {
            // wx-server-sdk's transaction helper does not return the callback's
            // value and retries thrown errors. Preserve results and domain errors
            // explicitly, without retrying an invalid input as a network failure.
            let result, domainError;
            await db.runTransaction(async transaction => {
              result = undefined; domainError = null;
              const { state } = await hydrate(transaction, userId, action, data);
              let outcome;
              try { outcome = await operate(state, operation, userId, openid, action, data); }
              catch (error) {
                if (!(error instanceof DomainError)) throw error;
                domainError = error;
                return;
              }
              await commit(transaction, outcome.changes);
              result = outcome.result;
            });
            if (domainError) throw domainError;
            return result;
          }
          const { state, locks } = await hydrate(db, userId, action, data);
          const { result, changes } = await operate(state, operation, userId, openid, action, data);
          let scopeChanged = false;
          await db.runTransaction(async transaction => {
            scopeChanged = false;
            for (const [key, revision] of locks) {
              const [table, id] = key.split('/');
              const value = await doc(transaction, table, id);
              if ((value ? value._rev || 0 : null) !== revision) {
                // Return without writing, then hydrate a fresh snapshot outside
                // the SDK helper instead of retrying the same stale snapshot.
                scopeChanged = true;
                return;
              }
            }
            await commit(transaction, changes);
          });
          if (scopeChanged) continue;
          return result;
        } catch (error) {
          if (!conflict(error)) throw error;
        }
      }
      throw new DomainError('CONCURRENT_UPDATE', '内容正在更新，请稍后重试。');
    }
  };
}
module.exports = { createCloudStore, TABLES, PREFIX, hydrate };
