const {today}=require('../domain/calendar.js');
const {distance,kindOf}=require('../domain/period-calendar.js');
const shortDate=date=>`${Number(date.slice(5,7))}月${Number(date.slice(8,10))}日`;
function personView(person,profile,now=Date.now()){
 const mine=person.ownerId===profile._id,name=mine ? '我':profile.partnerAlias || person.nickname,date=today(now);
 let title='还没有记录',detail=person.canEdit ? '记下月经和排卵日期，也可以补记、修改':'等待女方本人记录';
 if(person.active){title=`经期第 ${person.active.day} 天`;detail=`${shortDate(person.active.startDate)}开始，记得照顾好自己`;}
 else if(person.recordedOvulation && person.recordedOvulation.startDate<=date && (person.recordedOvulation.endDate || person.recordedOvulation.startDate)>=date){title=person.recordedOvulation.startDate===(person.recordedOvulation.endDate || person.recordedOvulation.startDate) ? '今天有排卵记录':`排卵记录第 ${distance(person.recordedOvulation.startDate,date)+1} 天`;detail=`${shortDate(person.recordedOvulation.startDate)} · 本人记录`;}
 else if(person.prediction){const n=distance(date,person.prediction.startDate);title=n<0 ? '预计日期已过' : n===0 ? '预计今天开始':n<=7 ? `预计 ${n} 天后开始`:`预计${shortDate(person.prediction.startDate)}开始`;detail=n<0 ? '等实际开始后再记录':'实际以本人记录为准';}
 const p=person.prediction;
 return {...person,mine,name,title,detail,showOvulationNote:!!(person.recordedOvulation && (person.active || (person.recordedOvulation.endDate || person.recordedOvulation.startDate)<date)),
  predictionLabel:p ? `${shortDate(p.startDate)} — ${shortDate(p.endDate)}`:'',
  ovulationLabel:p && p.ovulationDate ? shortDate(p.ovulationDate):'',
  recordedOvulationLabel:person.recordedOvulation ? shortDate(person.recordedOvulation.startDate):'',
  predictionSource:p ? ({default:'暂按 28 天周期估算，可修改',history:'按最近两次实际开始日期估算',manual:'按你填写的固定周期估算',ovulation:'按本周期排卵记录与间隔估算',adjusted:'已手动调整；实际记录变化后重算'}[p.source]):'',
  records:person.records.map(r=>({...r,kind:kindOf(r),kindLabel:kindOf(r)==='ovulation' ? '排卵 · 本人记录':'月经 · 实际记录',dateLabel:shortDate(r.startDate)+(r.endDate ? (r.endDate===r.startDate ? '':' — '+shortDate(r.endDate)):' — 进行中')}))};
}
function cellsFor(month,days,ownerId,selected){const first=new Date(month+'-01T00:00:00Z'),offset=(first.getUTCDay()+6)%7;return [...Array.from({length:offset},(_,i)=>({key:'blank-'+i,blank:true})),...days.map(day=>({key:day.date,date:day.date,day:Number(day.date.slice(8)),selected:day.date===selected,actual:day.actual.includes(ownerId),estimated:day.estimated.includes(ownerId),ovulationActual:(day.ovulationActual || []).includes(ownerId),ovulationEstimated:(day.ovulationEstimated || []).includes(ownerId)}))];}
function markCells(cells,snapshot){const days=new Map((snapshot && snapshot.days || []).map(day=>[day.date,day]));return cells.map(cell=>{const day=days.get(cell.date);return {...cell,periodActual:!!(day && day.actual.length),periodEstimated:!!(day && day.estimated.length && !day.actual.length),ovulationActual:!!(day && day.ovulationActual && day.ovulationActual.length),ovulationEstimated:!!(day && day.ovulationEstimated && day.ovulationEstimated.length && !(day.ovulationActual || []).length)};});}
module.exports={personView,cellsFor,markCells};
