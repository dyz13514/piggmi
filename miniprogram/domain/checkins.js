const content=require('./content.js');
const {DomainError}=require('./errors.js');
const {today,isValidDate}=require('./calendar.js');
const {customMark}=require('./checkin-marks.js');
function dateFor(data,clock){const date=data.date===undefined ? today(clock.now()) : data.date;if(!isValidDate(date))throw new DomainError('INVALID_INPUT','请选择有效的打卡日期。');return date;}
function partnerId(scope){return scope.space.memberIds.find(id=>id!==scope.user._id) || null;}
function visibleChecks(state,scope){return state.checkins.filter(item=>scope.spaceIds.includes(item.spaceId) && [scope.user._id,partnerId(scope)].includes(item.ownerId));}
function dayView(state,scope,date,clock){
  const checks=visibleChecks(state,scope).filter(item=>item.date===date && item.completed),partner=partnerId(scope),now=today(clock.now());
  const definitions=state.habits.filter(item=>scope.spaceIds.includes(item.spaceId) && item.deletedAt===null && today(item.createdAt)<=date && (!item.archivedAt || date<today(item.archivedAt) || (date<now && date===today(item.archivedAt)) || checks.some(check=>check.habitId===item._id)));
  const entries=new Map(definitions.map(item=>[item._id,{...item,available:true,canArchive:item.ownerId===scope.user._id && item.archivedAt===null}]));
  // Retain a person's own historical checks when the former partner's project is no longer accessible.
  for(const check of checks)if(!entries.has(check.habitId))entries.set(check.habitId,{_id:check.habitId,title:check.habitTitle,ownerId:check.ownerId,archivedAt:check.updatedAt,canArchive:false});
  const items=[...entries.values()].sort((a,b)=>(a.createdAt || 0)-(b.createdAt || 0) || content.compareId(a,b)).map(item=>{
    const mine=checks.find(check=>check.habitId===item._id && check.ownerId===scope.user._id),other=checks.find(check=>check.habitId===item._id && check.ownerId===partner);
    return {_id:item._id,title:item.title,ownerId:item.ownerId,canEdit:date<=now && !!item.available && (!item.archivedAt || (date<now && date<=today(item.archivedAt))),canArchive:item.canArchive,archived:!!item.archivedAt,mineDone:!!mine,partnerDone:!!other,bothDone:!!(partner && mine && other),mineEmoji:mine && mine.emoji || '',mineNote:mine && mine.note || '',partnerEmoji:other && other.emoji || '',partnerNote:other && other.note || ''};
  });
  return {date,editable:date<=now,canManage:date===now,items};
}
function list(store,context,data,deps){const state=store.read(),scope=content.currentSpace(state,context);return dayView(state,scope,dateFor(data,deps.clock),deps.clock);}
function create(store,context,data,{clock,ids}){
  if(dateFor(data,clock)!==today(clock.now()))throw new DomainError('INVALID_INPUT','只能在今天创建打卡项目。');
  return store.transaction(state=>{
    const scope=content.currentSpace(state,context),requestId=content.text(data.requestId,100,'请求标识'),title=content.text(data.title,24,'打卡项目');
    const existing=content.replay(state,'habits',scope,requestId);if(existing)return dayView(state,scope,today(clock.now()),clock);
    if(state.habits.filter(item=>item.ownerId===scope.user._id && !item.archivedAt && item.deletedAt===null).length>=20)throw new DomainError('INVALID_INPUT','最多同时保留 20 个打卡项目，先归档不用的项目吧。');
    if(state.habits.some(item=>scope.spaceIds.includes(item.spaceId) && !item.archivedAt && item.deletedAt===null && item.title===title))throw new DomainError('INVALID_INPUT','已经有这个打卡项目了。');
    const now=clock.now();state.habits.push({_id:ids.newId(),spaceId:scope.space._id,ownerId:scope.user._id,title,requestId,createdAt:now,updatedAt:now,deletedAt:null,archivedAt:null});
    return dayView(state,scope,today(now),clock);
  });
}
function set(store,context,data,{clock,ids}){
  if(typeof data.completed!=='boolean')throw new DomainError('INVALID_INPUT','请选择是否完成打卡。');
  const emoji=data.emoji===undefined ? undefined : customMark(data.emoji);
  const note=data.note===undefined ? undefined : content.text(data.note,80,'打卡标注',false);
  if(!data.completed && (data.emoji!==undefined || note!==undefined))throw new DomainError('INVALID_INPUT','完成打卡后再添加标注吧。');
  const date=dateFor(data,clock),currentDate=today(clock.now());if(date>currentDate)throw new DomainError('INVALID_INPUT','打卡只能记录到今天为止。');
  return store.transaction(state=>{
    const scope=content.currentSpace(state,context),id=content.text(data.habitId,160,'打卡项目');
    const habit=state.habits.find(item=>item._id===id && scope.spaceIds.includes(item.spaceId) && item.deletedAt===null);
    if(!habit || date<today(habit.createdAt) || (habit.archivedAt && data.completed && (date===currentDate || date>today(habit.archivedAt))))content.forbidden();
    let check=state.checkins.find(item=>item.ownerId===scope.user._id && item.habitId===id && item.date===date && scope.spaceIds.includes(item.spaceId));
    const now=clock.now();
    if(!check && data.completed){check={_id:ids.newId(),spaceId:scope.space._id,ownerId:scope.user._id,habitId:id,habitTitle:habit.title,requestId:`checkin-${date}`,date,completed:false,createdAt:now,updatedAt:now,deletedAt:null};state.checkins.push(check);}
    if(check){
      const changed=check.completed!==data.completed || (emoji!==undefined && check.emoji!==emoji) || (note!==undefined && check.note!==note);
      if(check.completed!==data.completed)check.completedAt=data.completed ? now : null;
      check.completed=data.completed;
      if(emoji!==undefined)check.emoji=emoji;
      if(note!==undefined)check.note=note;
      if(changed)check.updatedAt=now;
    }
    return dayView(state,scope,date,clock);
  });
}
function archive(store,context,data,{clock}){
  return store.transaction(state=>{
    const scope=content.recordFor(state,'habits',context,data);if(scope.record.ownerId!==scope.user._id)content.forbidden();
    if(!scope.record.archivedAt){scope.record.archivedAt=clock.now();scope.record.updatedAt=clock.now();}
    return dayView(state,scope,today(clock.now()),clock);
  });
}
function calendar(store,context,data,{clock}){
  if(typeof data.month!=='string' || !isValidDate(data.month+'-01'))throw new DomainError('INVALID_INPUT','请选择有效的月份。');
  const state=store.read(),scope=content.currentSpace(state,context),days=new Map(),partner=partnerId(scope);
  for(const check of visibleChecks(state,scope))if(check.completed && check.date.startsWith(data.month+'-')){
    const day=days.get(check.date) || {date:check.date,mine:0,partner:0,count:0};
    if(check.ownerId===scope.user._id)day.mine++;else if(check.ownerId===partner)day.partner++;
    day.count++;days.set(check.date,day);
  }
  return {month:data.month,days:[...days.values()].sort((a,b)=>a.date.localeCompare(b.date))};
}
module.exports={list,create,set,archive,calendar,visibleChecks};
