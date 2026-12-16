// 每日定时提醒（仅云端使用，由 config.json 的定时触发器调用）：只负责纪念日（当天／提前 N 天）。
// 每次运行都按最新数据现算：修改纪念日日期后无需维护待发送任务；没有纪念日（或都不该提醒）就什么都不发。
// 经期不走定时预测：只在女方本人登记记录时由 notify-dispatch 即时提醒伴侣。
const templates = require('./domain/notify-templates.js');
const { nextOccurrence } = require('./domain/countdown-schedule.js');
const { today, addDays } = require('./domain/calendar.js');
const { PREFIX } = require('./cloud-store.js');
const {deliver}=require('./notify-delivery.js');
const {partnerContext}=require('./notify-dispatch.js');
async function readDoc(db, table, id) {
  try {
    const result = await db.collection(PREFIX + table).doc(id).get();
    const value = Array.isArray(result.data) ? result.data[0] : result.data;
    return value && value._id ? value : null;
  } catch (_) { return null; }
}
async function queryAll(db, table, filter) {
  const records = [];
  for (let offset = 0; ; offset += 100) {
    const result = await db.collection(PREFIX + table).where(filter).orderBy('_id', 'asc').skip(offset).limit(100).get();
    records.push(...result.data);
    if (result.data.length < 100) return records;
  }
}
// 纪念日事件：当天提醒一次；设置了提前天数时在「提前 N 天」当天再提醒一次。
function countdownEvents(record, date) {
  if (!record || record.deletedAt !== null) return [];
  const events = [];
  const onDate = nextOccurrence(record, date);
  if (onDate === date) {
    events.push({ module: 'countdown', key: `${record._id}:${date}:today`, thing: `${record.title}就是今天`, date });
  }
  const lead = Number.isInteger(record.remindDays) && record.remindDays > 0 ? record.remindDays : 0;
  const leadDate = lead ? addDays(date, lead) : null;
  if (leadDate && nextOccurrence(record, leadDate) === leadDate) {
    events.push({ module: 'countdown', key: `${record._id}:${leadDate}:lead`, thing: `${record.title}还有${lead}天`, date: leadDate });
  }
  return events;
}
async function runTimer({ cloud, db, clock = { now: () => Date.now() } }) {
  const now = clock.now(), date = today(now);
  const scheduled = new Map();
  for (const record of await queryAll(db, 'countdowns', { deletedAt: null })) {
    const events = countdownEvents(record, date);
    if (!events.length) continue;
    if (!scheduled.has(record.spaceId)) scheduled.set(record.spaceId, []);
    scheduled.get(record.spaceId).push(...events.map(event => ({ ...event, recordId: record._id })));
  }
  if (!scheduled.size) return { ok: true, date, sent: 0 };
  const spaces = (await queryAll(db, 'spaces', {})).filter(space => space && Array.isArray(space.memberIds) && space.memberIds.length === 2);
  // 一对伴侣有两个空间（各自一份记录）：按成员组合去重，避免重复发送。
  const seen = new Set();
  let sent = 0;
  for (const space of spaces) {
    const pairKey = [...space.memberIds].sort().join('/');
    if (seen.has(pairKey)) continue;
    seen.add(pairKey);
    const members = [];
    for (const id of space.memberIds) members.push(await readDoc(db, 'users', id));
    if (members.some(member => !member)) continue;
    const spaceIds = [...new Set([space._id, ...members.map(member => member.pairSpaceId).filter(Boolean)])];
    const events = spaceIds.flatMap(id => scheduled.get(id) || []);
    for (const event of events) for (const recipient of members) {
      const outcome = await sendReminder({cloud,db,now,date,pairKey,event,recipient});
      if(outcome.sent)sent++;
    }
  }
  return { ok: true, date, sent };
}
async function sendReminder({cloud,db,now,date,pairKey,event,recipient}) {
  return deliver({cloud,db,recipientId:recipient._id,event,now,
    validate:async transaction=>{
      const context=await partnerContext(transaction,recipient._id);
      if(!context || [...context.space.memberIds].sort().join('/')!==pairKey)return false;
      const record=await readDoc(transaction,'countdowns',event.recordId);
      const ids=[context.actor.spaceId,context.actor.pairSpaceId];
      return !!(record && ids.includes(record.spaceId) && countdownEvents(record,date).some(next=>next.key===event.key));
    },
    makePayload:()=>{
      const payload=templates.build(event.module,{thing:event.thing,date:event.date});
      return payload ? {templateId:templates.templates[event.module].id,page:templates.pageFor(event.module,''),data:payload,miniprogramState:templates.miniprogramState} : null;
    }
  });
}

// V2 has no timer triggers. Only consider records returned by the authenticated
// list operation. No global scan, no client-supplied recipient or date.
async function remindOnOpen({cloud, db, userId, items, now = Date.now()}) {
  const date = today(now);
  if (now < Date.parse(date + 'T08:30:00+08:00')) return;
  const events = items.flatMap(record => countdownEvents(record, date).map(event => ({...event, recordId:record._id})));
  if (!events.length) return;
  const context = await partnerContext(db, userId);
  if (!context) return;
  const pairKey = [...context.space.memberIds].sort().join('/');
  const notify = require('./domain/notify.js');
  for (const recipient of [context.actor, context.partner]) {
    if (!notify.moduleEnabled(recipient,'countdown') || !notify.quotaFor(recipient).countdown) continue;
    const event = events.find(item => !notify.hasKey(recipient, item.key));
    if (event) await sendReminder({cloud,db,now,date,pairKey,event,recipient});
  }
}
module.exports = { runTimer, countdownEvents, remindOnOpen };
