// Reconcile only canonical write responses and complete lists. Partial pages,
// calendars, permissions and time-dependent letters still require a fresh read.
const {compareUpcoming}=require('../domain/countdown-schedule.js');
const {recordDate}=require('../domain/daily.js');
const {matchesStatus}=require('../domain/wish-status.js');
function recordKind(action){if(action==='moment.cherish' || action==='letter.cherish')return 'memory';return /^(moment|memory|wish|countdown)\.(create|update|delete|setMood|like|comment|commentRemove)$/.test(action) ? action.split('.')[0] : null;}
function matches(kind,row,data,userId){
 if(kind==='countdown')return true;
 if(kind==='wish')return row.visibility===(data.visibility || 'shared') && (row.visibility==='shared' || row.ownerId===userId) && (!data.category || data.category==='all' || (row.category || 'other')===data.category) && (!data.query || `${row.title}\n${row.note}`.toLowerCase().includes(data.query.trim().toLowerCase())) && matchesStatus(row,data.status) && (!data.pendingOnly || row.status!=='fulfilled') && (!data.ids || data.ids.includes(row._id));
 return (!data.owner || data.owner==='all' || (data.owner==='mine' ? row.ownerId===userId : row.ownerId!==userId)) && (!data.date || recordDate(row)===data.date);
}
function patchEntry(entry,action,input,value,userId){
 const result=entry.result;
 if(!result.ok)return null;
 if(action.startsWith('period.') && action!=='period.get' && entry.action==='period.get' && value && value.month===(entry.data.month || value.today.slice(0,7)))return {...result,data:value};
 if(['profile.update','profile.alias','avatar.complete','avatar.reset'].includes(action) && value && value._id===userId){
  if(entry.action==='profile.get')return {...result,data:value};
  if(entry.action==='space.get' && result.data)return {...result,data:{...result.data,members:(result.data.members || []).map(member=>member._id===userId ? {...member,nickname:value.nickname,gender:value.gender || '',avatarKind:value.avatarKind,avatarPath:value.avatarPath} : member)}};
 }
 if(action==='space.cover' && entry.action==='space.get' && result.data)return {...result,data:{...result.data,wePage:value}};
 if(action==='space.setStartDate' && entry.action==='space.get' && result.data)return {...result,data:{...result.data,relationshipStartDate:value.startDate}};
 const kind=recordKind(action),removed=action.endsWith('.delete'),id=removed ? value.id : value && value._id;
 if(!kind || !id)return null;
 if(entry.action===kind+'.get' && entry.data.id!==id)return result;
 if(entry.action===kind+'.get' && entry.data.id===id)return removed || (kind==='wish' && !matches(kind,value,{visibility:value.visibility},userId)) ? null : {...result,data:value};
 if(entry.action!==kind+'.list' || entry.data.cursor || !Array.isArray(result.data.items) || result.data.nextCursor!==null)return null;
 const items=result.data.items.filter(row=>row._id!==id);
 if(!removed && matches(kind,value,entry.data,userId))items.push(value);
 const compareId=(a,b)=>a._id<b._id ? -1 : a._id>b._id ? 1:0;
 items.sort((a,b)=>kind==='countdown' ? compareUpcoming(a,b) : (kind==='memory' ? b.date.localeCompare(a.date) : 0) || b.createdAt-a.createdAt || compareId(a,b));
 const page=items.slice(0,20);
 return {...result,data:{...result.data,items:page,nextCursor:items.length>20 ? page[19]._id : null}};
}
function presentNames(value,members){
 if(!value || typeof value!=='object')return value;
 if(Array.isArray(value))return value.map(item=>presentNames(item,members));
 const result={...value},name=members.find(member=>member._id===value.ownerId)?.nickname;
 if(name){if('ownerNickname' in result)result.ownerNickname=name;if('authorNickname' in result)result.authorNickname=name;}
 for(const key of Object.keys(result))if(result[key] && typeof result[key]==='object')result[key]=presentNames(result[key],members);
 return result;
}
module.exports={patchEntry,recordKind,presentNames};
