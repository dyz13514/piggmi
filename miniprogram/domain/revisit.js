const c=require('./content.js');
const {today}=require('./calendar.js');
const {recordDate}=require('./daily.js');
const {createJournal}=require('./journal.js');
async function pick(store,context,data,{clock}){
 const state=store.read(),scope=c.currentSpace(state,context),date=today(clock.now());
 const rows=[...state.moments.map(r=>({...r,kind:'moment'})),...state.memories.map(r=>({...r,kind:'memory'}))]
 .filter(r=>r.deletedAt===null && scope.spaceIds.includes(r.spaceId) && recordDate(r)<date && (r.text.trim() || r.mediaIds.length || r.activity));
 const keys=new Set(),unique=rows.filter(r=>{const key=r.sourceMomentId || r._id;if(keys.has(key))return false;keys.add(key);return true;});
 const seen=Array.isArray(data.seen) ? data.seen.filter(x=>typeof x==='string' && x.length<=160).slice(-100) : [];
 const unseen=unique.filter(r=>!seen.includes(r._id)),pool=unseen.length ? unseen : unique;
 const anniversary=pool.filter(r=>recordDate(r).slice(5)===date.slice(5));
 const candidates=anniversary.length ? anniversary : pool;
 if(!candidates.length)return {record:null,total:0};
 const selected=candidates[Math.floor(Math.random()*candidates.length)];
 return {record:await createJournal(selected.kind==='moment' ? 'moments':'memories').get(store,context,{id:selected._id}),kind:selected.kind,total:unique.length,anniversary:!!anniversary.length,restarted:!unseen.length};
}
module.exports={pick};
