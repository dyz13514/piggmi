const {patchEntry,recordKind,presentNames}=require('./cache-patches.js');
const { scheduleView, compareUpcoming } = require('../domain/countdown-schedule.js');
const { today } = require('../domain/calendar.js');
// Record bodies and signed photo URLs stay in memory. Only the mailbox count
// may survive a restart, after fresh account, space and revision checks.
const READS = new Set(['period.get','meeting.get','letter.summary','letter.list','letter.get','profile.get','space.get','wish.list','wish.get','countdown.list','countdown.featured','countdown.get','moment.list','moment.calendar','moment.get','memory.list','memory.get','interaction.list','checkin.list','checkin.calendar','weather.pair']);
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key,stable(value[key])]));
  return value;
}
function createReadClient(transport, { session, environment = '', storage, now = () => Date.now(), ttl = 30000, maxEntries = 100, maxBytes = 2 * 1024 * 1024 } = {}) {
  const countKey = 'piggymi.mailbox-count.v1:' + environment;
  let letterRevision, verifiedSpace;
  let root = '', spaceId, pairSpaceId, members, bytes = 0, sequence = 0;
  const ownMutations=new Set();
  const entries = new Map(), flights = new Map(), versions = new Map();
  const stats = { reads:0, writes:0, hits:0, joined:0 };
  function sync() {
    const next = JSON.stringify([environment,session.currentUserId(),session.version ? session.version() : 0]);
    if (next !== root) { root = next; spaceId = undefined; pairSpaceId = undefined; members = undefined; letterRevision = undefined; verifiedSpace = undefined; entries.clear(); bytes = 0; sequence++; versions.clear();ownMutations.clear(); }
    return root;
  }
  const topic = action => action.split('.')[0];
  const version = action => `${sequence}/${versions.get(topic(action)) || 0}`;
  function drop(key) { const entry = entries.get(key); if(entry) {bytes -= entry.size;entries.delete(key);} }
  function invalidate(topics) {
    sync();
    if (!topics || topics.some(name => ['letter','space','profile'].includes(name))) {
      if (storage && verifiedSpace) {
        try { storage.removeStorageSync(countKey); } catch (_) {}
      }
      letterRevision = undefined;
      if (!topics || topics.includes('space')) verifiedSpace = undefined;
    }
    if (!topics) { sequence++; entries.clear(); bytes=0;return; }
    for (const name of topics) versions.set(name,(versions.get(name)||0)+1);
    for (const [key,entry] of entries) if(topics.includes(entry.topic)) drop(key);
  }
  function key(action,data) {
    // Home omits the default owner, while the calendar sends it explicitly.
    const params = action === 'moment.list' && data?.owner === 'all' ? {...data,owner:undefined} : data;
    return JSON.stringify([sync(),spaceId === undefined ? 'unknown' : spaceId,pairSpaceId || null,action,stable(params)]);
  }
  function stash(action,data,result) {
    const cacheKey=key(action,data),size=JSON.stringify(result).length*2;drop(cacheKey);
    if(size>maxBytes || (action.startsWith('letter.') && action!=='letter.summary') || action==='meeting.get') return;
    entries.set(cacheKey,{result:clone(result),savedAt:now(),day:today(now()),size,topic:topic(action),action,data:clone(data)});bytes+=size;
    while(entries.size>maxEntries || bytes>maxBytes) drop(entries.keys().next().value);
  }
  function cached(action,data) {
    const cacheKey=key(action,data),entry=entries.get(cacheKey);
    if(!entry || now()-entry.savedAt>=ttl || ((action==='period.get' || action==='checkin.list' || action.startsWith('letter.') || (action==='countdown.list' && (data.cursor || entry.result.data.nextCursor))) && entry.day!==today(now()))) return null;
    entries.delete(cacheKey);entries.set(cacheKey,entry);const result=clone(entry.result);
    if(action.startsWith('countdown.') && result.ok && result.data) {
      const update=record=>({...record,...scheduleView(record,now())});
      if(Array.isArray(result.data.items))result.data.items=result.data.items.map(update).sort(compareUpcoming);
      else if(result.data.targetDate)result.data=update(result.data);
    }
    if(!['profile.get','space.get'].includes(action)){
      const profile=entries.get(key('profile.get',{}))?.result.data,space=entries.get(key('space.get',{}))?.result.data;
      return presentNames(result,[...(space && space.members || []),...(profile ? [profile]:[])]);
    }
    return result;
  }
  function observe(action,result) {
    if(!result.ok) return;
    let next, paired, nextMembers;
    if(action==='profile.get') {next=result.data.spaceId;paired=result.data.pairSpaceId || null;}
    else if(action==='space.get') {
      next=result.data ? result.data._id : null;
      if(!result.data || Object.prototype.hasOwnProperty.call(result.data,'pairSpaceId')) paired=result.data ? result.data.pairSpaceId : null;
      if(result.data && Array.isArray(result.data.memberIds)) nextMembers=JSON.stringify(result.data.memberIds.slice().sort());
    }
    else return;
    if(next===undefined) return;
    if((spaceId!==undefined && spaceId!==next) || (paired!==undefined && pairSpaceId!==undefined && pairSpaceId!==paired) || (nextMembers!==undefined && members!==undefined && members!==nextMembers)) invalidate();
    spaceId=next;
    if(paired!==undefined) pairSpaceId=paired;
    if(nextMembers!==undefined) members=nextMembers;
    if (action === 'profile.get' && result.data._id === session.currentUserId())
      letterRevision = result.data._updates?.letter;
    if (action === 'space.get') verifiedSpace = result.data?._id &&
      JSON.stringify([session.currentUserId(),spaceId,pairSpaceId,members,result.data.relationId || null]);
  }
  function changed(action,data={}) {
    if(action==='profile.update' && data.gender!==undefined)return ['profile','space','period'];
    if(['profile.update','profile.alias','avatar.complete','avatar.reset'].includes(action))return ['profile','space'];
    if(['space.cover','space.setStartDate'].includes(action))return ['space'];
    if(action==='avatar.prepare')return ['avatar'];
    if(action.startsWith('profile.') || action.startsWith('space.') || action==='invite.accept') return null;
    if(action.startsWith('wish.') && !READS.has(action))return ['wish','meeting'];
    if(action==='meeting.add' || action==='meeting.check' || action==='meeting.update' || action==='meeting.remove')return ['meeting','countdown'];
    if(action==='letter.cherish')return ['letter','memory'];
    if(action==='moment.cherish') return ['memory'];
    return [topic(action)];
  }
  function restore(saved,action,data,value,topics){
    if(!topics)return;
    for(const entry of saved)if(topics.includes(entry.topic) && now()-entry.savedAt<ttl){
      const result=patchEntry(entry,action,data,value,session.currentUserId());
      if(result){stash(entry.action,entry.data,result);const restored=entries.get(key(entry.action,entry.data));if(restored && entry.action!=='period.get'){restored.savedAt=entry.savedAt;restored.day=entry.day;}}
    }
    if(['profile.update','profile.alias','avatar.complete','avatar.reset'].includes(action) && value && value._id===session.currentUserId())stash('profile.get',{}, {ok:true,data:value});
    const kind=recordKind(action);
    if(kind && value && value._id && !action.endsWith('.delete'))stash(kind+'.get',{id:value._id},{ok:true,data:value});
  }
  const client = {
    stats,
    invalidate,
    ownsMutation(token) {sync();return typeof token==='string' && ownMutations.has(token);},
    reconcile(action,data,value) {
      const topics=changed(action,data),saved=[...entries.values()];invalidate(topics);
      restore(saved,action,data,value,topics);
    },
    setTTL(value) { if(value===Infinity || (Number.isFinite(value) && value>=0))ttl=value; },
    peek(action,data={}) {return READS.has(action) ? cached(action,data) : null;},
    async call(action,data={}) {
      const caller=sync(),read=READS.has(action) || action==='identity.get' || action==='invite.preview' || ['weather.current','weather.cities','weather.locate'].includes(action);
      const topics=read ? [] : changed(action,data),saved=read ? [] : [...entries.values()];
      let token;
      if(read) stats.reads++;else {
        stats.writes++;invalidate(topics);
        token=`${now().toString(36)}-${Math.random().toString(36).slice(2)}-${stats.writes}`;
        ownMutations.add(token);while(ownMutations.size>100)ownMutations.delete(ownMutations.values().next().value);
      }
      const generation=read ? '' : JSON.stringify([sequence,topics && topics.map(name=>versions.get(name))]);
      const result=await transport.call(action,read ? data : {...data,_clientMutationId:token});
      if(sync()===caller) {
        if(!read && generation===JSON.stringify([sequence,topics && topics.map(name=>versions.get(name))])) {
          invalidate(topics);
          if(result.ok)restore(saved,action,data,result.data,topics);
        }
        observe(action,result);
        if(!result.ok && ['AUTH_REQUIRED','UNAUTHORIZED','PROFILE_REQUIRED','SPACE_REQUIRED','FORBIDDEN'].includes(result.error.code)) invalidate();
      }
      return result;
    },
    async read(action,data={},options={}) {
      if(!READS.has(action)) return client.call(action,data);
      sync();
      if(!options.force) {const result=cached(action,data);if(result){stats.hits++;return result;}}
      const countScope = () => storage && action === 'letter.summary' && verifiedSpace &&
        Number.isSafeInteger(letterRevision) && JSON.stringify([verifiedSpace,letterRevision,today(now())]);
      const scope = countScope();
      if (scope && !options.force) {
        try {
          const saved = storage.getStorageSync(countKey);
          const age = now() - saved.at;
          if (saved.scope === scope && age >= 0 && age < Math.min(ttl,30000) && Number.isSafeInteger(saved.ready) && saved.ready >= 0) {
            stats.hits++;
            return {ok:true,data:{ready:saved.ready}};
          }
        } catch (_) {}
      }
      for(let attempt=0;attempt<3;attempt++) {
        const caller=sync(),generation=version(action),flightKey=key(action,data)+'/'+generation;
        let pending=flights.get(flightKey);
        if(!pending) {
          pending=Promise.resolve(client.call(action,data));flights.set(flightKey,pending);
          pending.finally(()=>{if(flights.get(flightKey)===pending) flights.delete(flightKey);}).catch(()=>{});
        } else stats.joined++;
        const result=await pending;
        if(sync()!==caller) return {ok:false,error:{code:'UNAUTHORIZED',message:'账号已切换，请重新打开页面。'}};
        if(!result.ok) return clone(result);
        if(version(action)!==generation) continue;
        if(result.ok) stash(action,data,result);
        if (scope && scope === countScope() && Number.isSafeInteger(result.data?.ready)) {
          try { storage.setStorageSync(countKey,{scope,at:now(),ready:result.data.ready}); } catch (_) {}
        }
        return clone(result);
      }
      return {ok:false,error:{code:'CONCURRENT_UPDATE',message:'内容正在更新，请稍后重试。'}};
    },
    inspect() {sync();return {entries:entries.size,bytes,flights:flights.size};}
  };
  return client;
}
function readingClient(client, force=false) {const call=(action,data={},options={})=>client.read ? client.read(action,data,{force:force || options.force}) : client.call(action,data);return {...client,call,read:call};}
async function readPages(client, action, data={}, count=0, options={}) {
  const reader=readingClient(client,options.force);let items=[],cursor;
  for(let page=0;page===0 || items.length<count;page++) {
    const result=await reader.call(action,cursor ? {...data,cursor} : data);
    if(!result.ok) return result;
    items=items.concat(result.data.items);cursor=result.data.nextCursor;
    if(!cursor) break;
  }
  return {ok:true,data:{items,nextCursor:cursor}};
}
module.exports={createReadClient,readingClient,readPages};
