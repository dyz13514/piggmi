const {today}=require('../domain/calendar.js');
const {distance,kindOf}=require('../domain/period-calendar.js');
const shortDate=date=>`${Number(date.slice(5,7))}月${Number(date.slice(8,10))}日`;
function cycleStatus(person,date,periodToday,observedToday){
 const {active,prediction:p,canEdit}=person;
 const status=(phase,icon,title,detail)=>({phase,phaseIcon:'/images/ui/'+icon,title,detail});
 if(active)return status('active','drop.svg',`经期第 ${active.day} 天`,`${shortDate(active.startDate)}开始 · ${canEdit ? '记得照顾好自己':'记得多关心她'}`);
 if(observedToday)return status('observed','cycle-flower.svg','今天有排卵记录','本人记录的迹象 · 仅供参考');
 if(periodToday)return status('finished','check.png','今天月经已结束',`${shortDate(periodToday.startDate)}开始 · 本次共 ${distance(periodToday.startDate,date)+1} 天`);
 if(!p)return status('empty','calendar.png','还没有记录',canEdit ? '可以从今天开始，也可以补记之前的日期':'等待对方记录');
 const days=distance(date,p.startDate);
 if(days<0)return status('past','cycle-clock.svg','已过预计经期开始日',`原预计${shortDate(p.startDate)}开始 · 暂无新记录`);
 if(days===0)return status('due','drop.svg','预计今天来月经','实际日期以本人记录为准');
 if(p.ovulationDate===date)return status('estimated','cycle-flower.svg','预计今天排卵',`仅为估算 · 下次月经预计${shortDate(p.startDate)}`);
 if(days<=7)return status('soon','cycle-moon.svg',`预计 ${days} 天后来月经`,`预计${shortDate(p.startDate)}开始 · 仅供参考`);
 return status('between','calendar.png',`下次月经预计${shortDate(p.startDate)}`,
  p.ovulationDate && p.ovulationDate>date && p.ovulationDate<p.startDate ? `预计${shortDate(p.ovulationDate)}排卵 · 仅供参考`:`距预计开始还有 ${days} 天`);
}
function personView(person,profile,now=Date.now()){
 const mine=person.ownerId===profile._id,name=mine ? '我':profile.partnerAlias || person.nickname,date=today(now);
 const periodToday=person.records.find(r=>kindOf(r)==='period' && r.endDate===date);
 const observedToday=person.records.find(r=>kindOf(r)==='ovulation' && r.startDate<=date && (r.endDate || r.startDate)>=date);
 const p=person.prediction;
 return {...person,mine,name,...cycleStatus(person,date,periodToday,observedToday),
  periodTodayId:periodToday ? periodToday._id:'',observedTodayId:observedToday ? observedToday._id:'',
  showOvulationNote:!!(person.recordedOvulation && (person.active || (person.recordedOvulation.endDate || person.recordedOvulation.startDate)<date)),
  predictionLabel:p ? `${shortDate(p.startDate)} — ${shortDate(p.endDate)}`:'',
  ovulationLabel:p && p.ovulationDate ? shortDate(p.ovulationDate):'',
  recordedOvulationLabel:person.recordedOvulation ? shortDate(person.recordedOvulation.startDate):'',
  predictionSource:p ? ({default:'暂按 28 天周期估算，可修改',history:'按最近两次实际开始日期估算',manual:'按你填写的固定周期估算',ovulation:'按本周期排卵记录与间隔估算',adjusted:'已手动调整；实际记录变化后重算'}[p.source]):'',
  records:person.records.map(r=>({...r,kind:kindOf(r),kindLabel:kindOf(r)==='ovulation' ? '排卵 · 本人记录':'月经 · 实际记录',dateLabel:shortDate(r.startDate)+(r.endDate ? (r.endDate===r.startDate ? '':' — '+shortDate(r.endDate)):' — 进行中')}))};
}
function cellsFor(month,days,ownerId,selected){const first=new Date(month+'-01T00:00:00Z'),offset=(first.getUTCDay()+6)%7;return [...Array.from({length:offset},(_,i)=>({key:'blank-'+i,blank:true})),...days.map(day=>({key:day.date,date:day.date,day:Number(day.date.slice(8)),selected:day.date===selected,actual:day.actual.includes(ownerId),estimated:day.estimated.includes(ownerId),ovulationActual:(day.ovulationActual || []).includes(ownerId),ovulationEstimated:(day.ovulationEstimated || []).includes(ownerId)}))];}
function markCells(cells,snapshot){const days=new Map((snapshot && snapshot.days || []).map(day=>[day.date,day]));return cells.map(cell=>{const day=days.get(cell.date);return {...cell,periodActual:!!(day && day.actual.length),periodEstimated:!!(day && day.estimated.length && !day.actual.length),ovulationActual:!!(day && day.ovulationActual && day.ovulationActual.length),ovulationEstimated:!!(day && day.ovulationEstimated && day.ovulationEstimated.length && !(day.ovulationActual || []).length)};});}
module.exports={personView,cellsFor,markCells};
