const c=require('./content.js');
const {DomainError}=require('./errors.js');
function available(state,scope,id){return state.wishes.find(w=>w._id===id && w.deletedAt===null && scope.spaceIds.includes(w.spaceId) && w.visibility==='shared');}
function view(state,scope){const r=scope.record;return {_id:r._id,title:r.title,targetDate:r.targetDate,note:r.note,items:(r.plan || []).filter(i=>!i.deletedAt).map(i=>{
 const wish=i.wishId && available(state,scope,i.wishId),unavailable=!!i.wishId && !wish;
 return {_id:i._id,title:unavailable ? '原心愿已不可用' : (i.title || (wish ? wish.title : '')),done:i.done,ownerId:i.ownerId,ownerNickname:c.authorName(state,i.ownerId),updatedByName:c.authorName(state,i.updatedBy),unavailable,canEdit:!unavailable && i.ownerId===scope.user._id,canManage:i.ownerId===scope.user._id};
})};}
function get(store,context,data){const state=store.read();return view(state,c.recordFor(state,'countdowns',context,data));}
function mutate(method){return (store,context,data,{clock,ids})=>store.transaction(state=>{
 const scope=c.recordFor(state,'countdowns',context,data),r=scope.record,now=clock.now();
 const items=r.plan || (r.plan=[]);
 if(method==='add'){
  const requestId=c.text(data.requestId,100,'请求标识');
  if(items.some(i=>i.requestId===requestId && i.ownerId===scope.user._id))return view(state,scope);
  if(items.filter(i=>!i.deletedAt).length>=20)throw new DomainError('INVALID_INPUT','一次最多安排 20 个小计划。');
  const wishId=data.wishId ? c.text(data.wishId,160,'心愿') : '';
  if(wishId && !available(state,scope,wishId))c.forbidden();
  items.push({_id:ids.newId(),title:wishId ? '' : c.text(data.title,80,'小计划'),wishId,ownerId:scope.user._id,done:false,updatedBy:scope.user._id,updatedAt:now,deletedAt:null,requestId});
 }else{
  const item=items.find(i=>i._id===data.itemId && !i.deletedAt);if(!item)c.forbidden();
  if(method!=='check' && item.ownerId!==scope.user._id)c.forbidden();
  if(method==='check'){
   if(typeof data.done!=='boolean')throw new DomainError('INVALID_INPUT','请选择完成状态。');
   if(item.wishId && !available(state,scope,item.wishId))c.forbidden();
   item.done=data.done;
  }else if(method==='remove')item.deletedAt=now;
  else {if(item.wishId && !available(state,scope,item.wishId))c.forbidden();item.title=c.text(data.title,80,'小计划');}
  item.updatedBy=scope.user._id;item.updatedAt=now;
 }
 r.updatedAt=now;return view(state,scope);
});}
module.exports={get,add:mutate('add'),check:mutate('check'),update:mutate('update'),remove:mutate('remove')};
