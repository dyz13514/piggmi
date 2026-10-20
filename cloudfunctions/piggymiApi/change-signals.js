// The client observes counters on its own user document. Private wish activity never
// changes the partner's counters, and read-only/no-op requests emit nothing.
function business(record) {
  if (!record) return null;
  const { _rev, _openid, _updates, _updateTokens, ...value } = record;
  return JSON.stringify(value);
}
function changed(before, after) {
  const previous = new Map(before.map(record => [record._id, record]));
  const rows = [];
  for (const record of after) {
    const old = previous.get(record._id);
    if (business(old) !== business(record)) rows.push({ before: old, after: record });
    previous.delete(record._id);
  }
  for (const record of previous.values()) rows.push({ before: record, after: null });
  return rows;
}
function stampUpdates(before, after, action, userId, token) {
  const recipients = new Set([userId]);
  for (const space of [...before.spaces, ...after.spaces]) for (const id of space.memberIds) recipients.add(id);
  const plan = new Map();
  const add = (topic, ids = recipients) => {
    for (const id of ids) {
      if (!plan.has(id)) plan.set(id, new Set());
      plan.get(id).add(topic);
    }
  };
  const prefix = action.split('.')[0];
  if(prefix==='period'){
    const {partnerOf}=require('./domain/weather-sharing.js'),{sharing}=require('./domain/periods.js');
    const rows=changed(before.periods,after.periods),owners=new Set(rows.map(row=>(row.after || row.before).ownerId)),settingsOwners=new Set();
    for(const row of changed(before.users,after.users))if(JSON.stringify(row.before && row.before.periodSettings)!==JSON.stringify(row.after && row.after.periodSettings)){const id=(row.after || row.before)._id;owners.add(id);settingsOwners.add(id);}
    for(const ownerId of owners){
      add('period',[ownerId]);
      for(const state of [before,after]){
        const owner=state.users.find(u=>u._id===ownerId),partner=owner && partnerOf(state,owner),space=state.spaces.find(s=>owner && s._id===owner.spaceId);
        if(!owner || !space || !partner || !sharing(owner,partner,space))continue;
        const visible=r=>r && r.ownerId===ownerId && r.sharedWithId===partner._id && r.relationId===(space.relationId || null) && [owner.spaceId,owner.pairSpaceId].includes(r.spaceId);
        if(settingsOwners.has(ownerId) || rows.some(row=>visible(row.before) || visible(row.after)))add('period',[partner._id]);
      }
    }
  } else if (prefix === 'wish') {
    for (const row of changed(before.wishes, after.wishes)) {
      const shared = [row.before, row.after].some(record => record && record.visibility === 'shared');
      add('wish', shared ? recipients : [(row.after || row.before).ownerId]);
    }
  } else if (prefix === 'moment' || prefix === 'memory') {
    if (changed(before.moments, after.moments).length) add('moment');
    if (changed(before.memories, after.memories).length) add('memory');
  } else if (prefix === 'checkin') {
    if (changed(before.habits, after.habits).length || changed(before.checkins, after.checkins).length) add('checkin');
  } else if (prefix === 'letter') {
    for(const row of changed(before.letters,after.letters)){const r=row.after || row.before;add('letter',[r.ownerId]);if([row.before,row.after].some(v=>v && v.status==='sent') && r.recipientId)add('letter',[r.recipientId]);}
    if(changed(before.memories,after.memories).length)add('memory');
  } else if (prefix === 'countdown' || prefix==='meeting') {
    if (changed(before.countdowns, after.countdowns).length) add('countdown');
  } else if (prefix === 'weather') {
    if (changed(before.users, after.users).length) add('weather');
  } else if (action === 'profile.alias') {
    if (changed(before.users, after.users).length) add('profile', [userId]);
  } else if (action === 'profile.update' || prefix === 'avatar') {
    if (changed(before.users, after.users).length) add('profile');
    if (action==='profile.update' && changed(before.users,after.users).some(row=>(row.before && row.before.gender)!==(row.after && row.after.gender))) add('period');
  } else if (['space.cover','space.setStartDate'].includes(action)) {
    if(changed(before.spaces,after.spaces).length)add('couple');
  } else if (['space.create', 'space.unbind', 'invite.accept', 'profile.delete'].includes(action)) {
    if (changed(before.spaces, after.spaces).length || changed(before.users, after.users).length) add('space');
  }
  for (const [id, topics] of plan) {
    const user = after.users.find(record => record._id === id);
    if (!user) continue;
    const versions = { ...(user._updates || {}) };
    for (const topic of topics) versions[topic] = (Number.isSafeInteger(versions[topic]) ? versions[topic] : 0) + 1;
    user._updates = versions;
    const tokens={...(user._updateTokens || {})};
    for(const topic of topics) {if(typeof token==='string' && /^[a-zA-Z0-9-]{8,100}$/.test(token))tokens[topic]=token;else delete tokens[topic];}
    user._updateTokens=tokens;
  }
}
module.exports = { stampUpdates };
