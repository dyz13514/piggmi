const c=require('./content.js');
const {DomainError}=require('./errors.js');
const {today,isValidDate}=require('./calendar.js');
const {partnerOf}=require('./weather-sharing.js');
const calendar=require('./period-calendar.js');
const registered=user=>!!user && ['male','female'].includes(user.gender);
const settingsFor=user=>user.periodSettings || {enabled:false,cycleDays:null,periodDays:null};
function sharing(user,partner,space){const s=settingsFor(user);return !!(user.gender==='female' && registered(partner) && s.enabled && s.partnerId===partner._id && s.relationId===(space.relationId || null));}
function allowed(state,scope,owner){
 if(owner._id===scope.user._id)return state.periods.filter(r=>r.ownerId===owner._id && r.deletedAt===null);
 if(!sharing(owner,scope.user,scope.space))return [];
 return state.periods.filter(r=>r.ownerId===owner._id && r.deletedAt===null && r.sharedWithId===scope.user._id && r.relationId===(scope.space.relationId || null) && scope.spaceIds.includes(r.spaceId));
}
function get(store,context,data={},deps){
 const state=store.read(),scope=c.currentSpace(state,context),partner=partnerOf(state,scope.user),date=today(deps.clock.now()),month=data.month || date.slice(0,7);
 if(typeof month!=='string' || !isValidDate(month+'-01'))throw new DomainError('INVALID_INPUT','请选择有效月份。');
 const people=(registered(scope.user) ? [scope.user,...(partner ? [partner]:[])]:[]).filter(owner=>owner.gender==='female').map(owner=>{
  const mine=owner._id===scope.user._id,settings=settingsFor(owner),enabled=mine ? settings.enabled===true : sharing(owner,scope.user,scope.space),rows=allowed(state,scope,owner).sort((a,b)=>b.startDate.localeCompare(a.startDate));
  const records=rows.filter((r,i)=>i<20 || (!r.endDate && calendar.kindOf(r)==='period') || (r.startDate<=month+'-31' && (r.endDate || (calendar.kindOf(r)==='ovulation' ? r.startDate:date))>=month+'-01')).map(r=>({_id:r._id,kind:calendar.kindOf(r),startDate:r.startDate,endDate:r.endDate,note:r.note,canEdit:mine}));
  const value=enabled || mine ? calendar.summary(rows,settings,deps.clock.now()) : {active:null,recordedOvulation:null,cycleDays:null,periodDays:null,ovulationLeadDays:null,prediction:null};
  return {ownerId:owner._id,nickname:owner.nickname,canEdit:mine,enabled,...value,settings:mine ? {cycleDays:settings.cycleDays || null,periodDays:settings.periodDays || null,ovulationLeadDays:settings.ovulationLeadDays || null}:null,records};
 });
 return {month,today:date,gender:scope.user.gender || '',registrationRequired:!registered(scope.user),relationId:scope.space.relationId || null,people,days:calendar.monthDays(month,people,deps.clock.now())};
}
function scopeFor(state,context,data){
 const scope=c.currentSpace(state,context);
 if(!registered(scope.user))throw new DomainError('GENDER_REQUIRED','请先登记性别。');
 if(scope.user.gender!=='female')throw new DomainError('FORBIDDEN','经期与排卵记录由女方本人填写。');
 if(!Object.prototype.hasOwnProperty.call(data,'relationId') || data.relationId!==(scope.space.relationId || null))throw new DomainError('FORBIDDEN','配对状态已变化，请重新打开经期记录。');
 return scope;
}
function configure(store,context,data,deps){return store.transaction(state=>{
 const scope=scopeFor(state,context,data),previous=settingsFor(scope.user),partner=partnerOf(state,scope.user),next={...previous};
 if(typeof data.enabled!=='boolean')throw new DomainError('INVALID_INPUT','请选择是否向伴侣展示记录。');
 for(const key of ['cycleDays','periodDays','ovulationLeadDays'])if(data[key]!==undefined){const v=data[key];if(v!==null && (!Number.isInteger(v) || v<1 || v>365))throw new DomainError('INVALID_INPUT','天数请填 1—365 的整数，或留空。');next[key]=v;delete next.predictionAdjustment;}
 if(data.resetPrediction===true)delete next.predictionAdjustment;
 if(data.prediction!==undefined){
  const prediction=calendar.summary(allowed(state,scope,scope.user),next,deps.clock.now()).prediction,p=data.prediction;
  if(!prediction || data.predictionBasis!==prediction.basis)throw new DomainError('CONCURRENT_UPDATE','实际记录已变化，请重新调整预计日期。');
  if(!p || !isValidDate(p.startDate) || !isValidDate(p.endDate) || p.endDate<p.startDate || (p.ovulationDate!==null && !isValidDate(p.ovulationDate)))throw new DomainError('INVALID_INPUT','请检查预计日期。');
  const rows=allowed(state,scope,scope.user),last=rows.reduce((date,r)=>r.startDate>date ? r.startDate:date,'');
  if(p.startDate<=last || (p.ovulationDate && p.ovulationDate<=last))throw new DomainError('INVALID_INPUT','预计日期应晚于最近一次实际记录的开始日期。');
  next.predictionAdjustment={basis:prediction.basis,startDate:p.startDate,endDate:p.endDate,ovulationDate:p.ovulationDate};
 }
 scope.user.periodSettings={...next,enabled:data.enabled,partnerId:partner ? partner._id:null,relationId:scope.space.relationId || null};
 return get({read:()=>state},context,data,deps);
});}
function save(store,context,data,deps){return store.transaction(state=>{
 const scope=scopeFor(state,context,data),now=deps.clock.now(),date=today(now);
 let record,request;
 if(data.id){record=state.periods.find(r=>r._id===data.id && r.ownerId===scope.user._id && r.deletedAt===null);if(!record)c.forbidden();}
 else {request=c.text(data.requestId,100,'请求标识');const prior=state.periods.find(r=>r.ownerId===scope.user._id && r.requestId===request);if(prior){if(prior.deletedAt!==null)throw new DomainError('REQUEST_ALREADY_USED','这条记录已删除，请重新添加。');return get({read:()=>state},context,data,deps);}}
 const kind=data.kind===undefined ? (record ? calendar.kindOf(record):'period'):data.kind;
 if(!['period','ovulation'].includes(kind) || (record && kind!==calendar.kindOf(record)))throw new DomainError('INVALID_INPUT','请选择月经或排卵记录；已有记录的类型不能更换。');
 const start=data.startDate,rawEnd=data.endDate===undefined || data.endDate===null || data.endDate==='' ? null:data.endDate,end=kind==='ovulation' && rawEnd===null ? start:rawEnd,note=c.text(data.note===undefined ? '' : data.note,160,'备注',false);
 if(!isValidDate(start) || start>date || (end!==null && (!isValidDate(end) || end<start || end>date)))throw new DomainError('INVALID_INPUT','请选择今天或以前的日期，结束日期不能早于开始日期。');
 if(state.periods.some(r=>r.ownerId===scope.user._id && r.deletedAt===null && calendar.kindOf(r)===kind && (!record || r._id!==record._id) && r.startDate<=(end || '9999-12-31') && start<=(r.endDate || (kind==='ovulation' ? r.startDate:'9999-12-31'))))throw new DomainError('PERIOD_OVERLAP',kind==='period' ? '与已有经期重叠，请先检查或结束上一条记录。':'与已有排卵记录重叠，请直接修改已有记录。');
 if(record)Object.assign(record,{kind,startDate:start,endDate:end,note,updatedAt:now});
 else {const partner=partnerOf(state,scope.user);state.periods.push({_id:deps.ids.newId(),spaceId:scope.space._id,ownerId:scope.user._id,relationId:scope.space.relationId || null,sharedWithId:partner ? partner._id:null,kind,startDate:start,endDate:end,note,requestId:request,createdAt:now,updatedAt:now,deletedAt:null});scope.user.periodSettings={...settingsFor(scope.user),enabled:true,partnerId:partner ? partner._id:null,relationId:scope.space.relationId || null};}
 return get({read:()=>state},context,data,deps);
});}
function remove(store,context,data,deps){return store.transaction(state=>{scopeFor(state,context,data);const record=state.periods.find(r=>r._id===data.id && r.ownerId===context.userId && r.deletedAt===null);if(!record)c.forbidden();record.deletedAt=deps.clock.now();record.updatedAt=record.deletedAt;return get({read:()=>state},context,data,deps);});}
module.exports={get,configure,save,remove,sharing,settingsFor,registered,allowed};
