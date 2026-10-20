const c=require('./content.js');
const {DomainError}=require('./errors.js');
const {today,isValidDate}=require('./calendar.js');
const {partnerOf}=require('./weather-sharing.js');
const {photoView}=require('./private-photos.js');
function readable(state,scope,r){
 const partner=partnerOf(state,scope.user);
 return r && r.deletedAt===null && (r.ownerId===scope.user._id || (r.status==='sent' && r.recipientId===scope.user._id && partner && partner._id===r.ownerId && r.relationId===scope.space.relationId));
}
function due(r,clock){return r.status==='sent' && r.openDate<=today(clock.now());}
function view(state,scope,r,clock,detail=false){
 const mine=r.ownerId===scope.user._id,unlocked=due(r,clock),partner=partnerOf(state,scope.user);
 const currentRelation=!r.recipientId || (partner && partner._id===r.recipientId && r.relationId===scope.space.relationId);
 const v={_id:r._id,title:r.title,openDate:r.openDate,status:r.status,mine,sender:c.authorName(state,r.ownerId),recipient:c.authorName(state,r.recipientId),unlocked,opened:!!r.openedAt,canEdit:mine && !unlocked && !!currentRelation};
 if(detail && (mine || unlocked)){v.text=r.text;v.photos=r.mediaIds.map(id=>photoView(state.media.find(m=>m._id===id)));}
 return v;
}
function record(state,context,data){const scope=c.currentSpace(state,context),r=state.letters.find(r=>r._id===data.id);if(!readable(state,scope,r))c.forbidden();return {...scope,record:r};}
async function list(store,context,data,{clock}){
 const state=store.read(),scope=c.currentSpace(state,context);
 const rows=state.letters.filter(r=>readable(state,scope,r)).sort((a,b)=>b.createdAt-a.createdAt || c.compareId(a,b));
 const page=c.paginate(rows,data.cursor);return {...page,items:page.items.map(r=>view(state,scope,r,clock)),ready:rows.filter(r=>r.recipientId===scope.user._id && due(r,clock) && !r.openedAt).length};
}
async function get(store,context,data,{clock}){const state=store.read(),scope=record(state,context,data);return view(state,scope,scope.record,clock,true);}
function save(store,context,data,{clock,ids}){return store.transaction(state=>{
 const scope=c.currentSpace(state,context),partner=partnerOf(state,scope.user),requestId=c.text(data.requestId,100,'请求标识');
 let r=data.id ? record(state,context,data).record : state.letters.find(l=>l.ownerId===scope.user._id && l.requestId===requestId);
 if(r && r.ownerId!==scope.user._id)c.forbidden();
 // A repeated create is a replay, even if the first response was lost.
 if(!data.id && r)return view(state,scope,r,clock,true);
 if(Object.prototype.hasOwnProperty.call(data,'relationId') && data.relationId!==(scope.space.relationId || null))throw new DomainError('FORBIDDEN','配对已变化，请重新打开写信页面。');

 if(r && due(r,clock))throw new DomainError('LETTER_FIXED','已经到打开日期，信的内容不能再修改。');
 if(!isValidDate(data.openDate) || data.openDate<=today(clock.now()))throw new DomainError('INVALID_INPUT','请选择明天或以后的打开日期。');
 const title=c.text(data.title,40,'信封标题'),text=c.text(data.text || '',2000,'正文',false);
 if(!Array.isArray(data.mediaIds) || data.mediaIds.length>3 || new Set(data.mediaIds).size!==data.mediaIds.length)throw new DomainError('INVALID_INPUT','一封信最多 3 张照片。');
 for(const id of data.mediaIds)if(!state.media.some(m=>m._id===id && m.ownerId===scope.user._id && m.spaceId===scope.space._id && m.kind==='letter' && m.status==='ready'))c.forbidden();
 if(!text && !data.mediaIds.length)throw new DomainError('INVALID_INPUT','写一点文字，或放一张照片。');
 const status=data.send===true ? 'sent' : 'draft';
 if(status==='sent' && !partner)throw new DomainError('SPACE_REQUIRED','绑定对方后才能寄出。');
 if(r && r.recipientId && (r.relationId!==scope.space.relationId || !partner || r.recipientId!==partner._id))throw new DomainError('FORBIDDEN','这封信属于以前的配对，只能保留阅读。');
 const now=clock.now();
 if(!r){r={_id:ids.newId(),spaceId:scope.space._id,ownerId:scope.user._id,requestId,createdAt:now,deletedAt:null};state.letters.push(r);}
 Object.assign(r,{title,text,mediaIds:data.mediaIds.slice(),openDate:data.openDate,status,updatedAt:now});
 if(status==='sent'){
  if(!scope.space.relationId){const relationId=ids.newId();for(const s of state.spaces.filter(s=>s._id===scope.space._id || s._id===partner.spaceId))s.relationId=relationId;}
  r.recipientId=partner._id;r.relationId=scope.space.relationId;
 }
 return view(state,scope,r,clock,true);
});}
function withdraw(store,context,data,{clock}){return store.transaction(state=>{
 const scope=record(state,context,data),r=scope.record;
 if(r.ownerId!==scope.user._id)c.forbidden();
 if(due(r,clock))throw new DomainError('LETTER_FIXED','信已经到期，不能撤回。');
 r.status='draft';r.updatedAt=clock.now();return view(state,scope,r,clock,true);
});}
function open(store,context,data,{clock}){return store.transaction(state=>{
 const scope=record(state,context,data),r=scope.record;
 if(!due(r,clock) && r.ownerId!==scope.user._id)throw new DomainError('LETTER_LOCKED','还没到打开日期。');
 if(r.recipientId===scope.user._id && !r.openedAt)r.openedAt=clock.now();
 return view(state,scope,r,clock,true);
});}
function cherish(store,context,data,{clock,ids}){return store.transaction(state=>{
 const scope=record(state,context,data),r=scope.record;
 if(!due(r,clock))throw new DomainError('LETTER_LOCKED','到打开日期后才能珍藏。');
 let memory=state.memories.find(m=>m.ownerId===scope.user._id && m.sourceLetterId===r._id && m.deletedAt===null);
 if(!memory){
  const mediaIds=r.mediaIds.map(id=>{const source=state.media.find(m=>m._id===id);const copy={...source,_id:ids.newId(),spaceId:scope.space._id,ownerId:scope.user._id};state.media.push(copy);return copy._id;});
  const now=clock.now();memory={_id:ids.newId(),spaceId:scope.space._id,ownerId:scope.user._id,title:r.title,date:r.openDate,text:r.text,mediaIds,coverMediaId:mediaIds[0] || '',sourceMomentId:null,sourceLetterId:r._id,createdAt:now,updatedAt:now,deletedAt:null,requestId:ids.newId()};
  state.memories.push(memory);
 }
 return {_id:memory._id};
});}
async function summary(store,context,data,deps){return {ready:(await list(store,context,{},deps)).ready};}
module.exports={list,summary,get,save,withdraw,open,cherish};
