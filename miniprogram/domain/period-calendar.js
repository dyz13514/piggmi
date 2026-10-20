const {isValidDate,today}=require('./calendar.js');
const DAY=86400000;
const stamp=date=>Date.parse(date+'T00:00:00Z');
const distance=(a,b)=>Math.round((stamp(b)-stamp(a))/DAY);
function add(date,days){const value=new Date(stamp(date)+days*DAY).toISOString().slice(0,10);return isValidDate(value) ? value:null;}
const kindOf=record=>record.kind || 'period';
function median(values){if(!values.length)return null;const sorted=values.slice().sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);return Math.round(sorted.length%2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2);}
function summary(records,settings={},now){
 const date=today(now),sorted=records.slice().sort((a,b)=>b.startDate.localeCompare(a.startDate) || a._id.localeCompare(b._id));
 const periods=sorted.filter(r=>kindOf(r)==='period'),latest=periods[0];
 const active=periods.find(r=>!r.endDate && r.startDate<=date) || null;
 const ovulation=sorted.find(r=>kindOf(r)==='ovulation' && (!latest || r.startDate>=latest.startDate)) || null;
 // Only actual starts advance a cycle. An estimate never creates a health record.
 const intervals=periods.slice(1,7).map((r,i)=>distance(r.startDate,periods[i].startDate)).filter(n=>n>0);
 const completed=periods.find(r=>r.endDate);
 const cycleDays=settings.cycleDays || intervals[0] || 28;
 const periodDays=settings.periodDays || (completed ? distance(completed.startDate,completed.endDate)+1 : 5);
 const previousOvulation=latest && sorted.find(r=>kindOf(r)==='ovulation' && r.startDate<latest.startDate && (!periods[1] || r.startDate>=periods[1].startDate));
 const observedLead=previousOvulation ? distance(previousOvulation.startDate,latest.startDate):0;
 const ovulationLeadDays=settings.ovulationLeadDays || (observedLead>0 && observedLead<=cycleDays ? observedLead:14);
 const basis=JSON.stringify([periods.slice(0,2).map(r=>[r._id,r.startDate,r.endDate]),ovulation && [ovulation._id,ovulation.startDate,ovulation.endDate],cycleDays,periodDays,ovulationLeadDays]);
 let start=ovulation ? add(ovulation.startDate,ovulationLeadDays) : latest ? add(latest.startDate,cycleDays) : null;
 let end=start ? add(start,periodDays-1):null;
 let ovulationDate=start ? add(start,ovulation ? cycleDays-ovulationLeadDays : -ovulationLeadDays):null;
 // Short user-entered cycles must not put an estimate before its actual anchor.
 const anchor=latest && latest.startDate;
 if(ovulationDate && ((anchor && ovulationDate<=anchor) || (ovulation && ovulationDate<=(ovulation.endDate || ovulation.startDate))))ovulationDate=null;
 let source=ovulation ? 'ovulation':settings.cycleDays ? 'manual':intervals.length ? 'history':'default';
 const adjustment=settings.predictionAdjustment;
 if(start && end && adjustment && adjustment.basis===basis){start=adjustment.startDate;end=adjustment.endDate;ovulationDate=adjustment.ovulationDate;source='adjusted';}
 return {
  active:active ? {id:active._id,startDate:active.startDate,day:distance(active.startDate,date)+1}:null,
  recordedOvulation:ovulation ? {id:ovulation._id,startDate:ovulation.startDate,endDate:ovulation.endDate}:null,
  cycleDays,periodDays,ovulationLeadDays,
  prediction:start && end ? {startDate:start,endDate:end,ovulationDate,past:start<date,source,intervals:intervals.length,basis}:null
 };
}
function monthDays(month,people,now){
 const count=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).getUTCDate(),date=today(now);
 return Array.from({length:count},(_,i)=>{
  const day=month+'-'+String(i+1).padStart(2,'0'),actual=[],estimated=[],ovulationActual=[],ovulationEstimated=[];
  for(const person of people){
   if(!person.enabled && !person.canEdit)continue;
   if(person.records.some(r=>kindOf(r)==='period' && r.startDate<=day && (r.endDate || date)>=day))actual.push(person.ownerId);
   else if(person.prediction && person.prediction.startDate<=day && person.prediction.endDate>=day)estimated.push(person.ownerId);
   if(person.records.some(r=>kindOf(r)==='ovulation' && r.startDate<=day && (r.endDate || r.startDate)>=day))ovulationActual.push(person.ownerId);
   else if(person.prediction && person.prediction.ovulationDate===day && !actual.includes(person.ownerId))ovulationEstimated.push(person.ownerId);
  }
  return {date:day,actual,estimated,ovulationActual,ovulationEstimated};
 });
}
module.exports={add,distance,median,kindOf,summary,monthDays};
