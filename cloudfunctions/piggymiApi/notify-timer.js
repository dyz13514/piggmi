// 每日定时提醒（仅云端使用，由 config.json 的定时触发器调用）：只负责纪念日（当天／提前 N 天）。
// 每次运行都按最新数据现算：修改纪念日日期后无需维护待发送任务；没有纪念日（或都不该提醒）就什么都不发。
// 经期不走定时预测：只在女方本人登记记录时由 notify-dispatch 即时提醒伴侣。
const templates = require('./domain/notify-templates.js');
const calendar = require('./domain/period-calendar.js');
const { today } = require('./domain/calendar.js');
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
  if (!record || record.deletedAt !== null || typeof record.targetDate !== 'string') return [];
  const daysUntil = calendar.distance(date, record.targetDate);
  if (daysUntil < 0) return [];
  const remindDays = Number.isInteger(record.remindDays) && record.remindDays > 0 ? record.remindDays : 0;
  if (daysUntil === 0) return [{ module: 'countdown', key: `${record._id}:${record.targetDate}:today`, thing: `${record.title}就是今天`, date: record.targetDate }];
  if (remindDays > 0 && daysUntil === remindDays) return [{ module: 'countdown', key: `${record._id}:${record.targetDate}:lead`, thing: `${record.title}还有${daysUntil}天`, date: record.targetDate }];
  return [];
}
async function runTimer({ cloud, db, clock = { now: () => Date.now() } }) {
  const now = clock.now(), date = today(now);
  const countdowns = await queryAll(db, 'countdowns', {});
  // 没有任何纪念日就直接结束：不做预测、不给任何人发消息。
  if (countdowns.length === 0) return { ok: true, date, sent: 0 };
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
    const coupleCountdowns = countdowns.filter(record => spaceIds.includes(record.spaceId));
    const events = [];
    for (const record of coupleCountdowns) {
      const recordEvents = countdownEvents(record, date);
      for (const member of members) for (const event of recordEvents) events.push({ ...event, recipient: member, record });
    }
    for (const event of events) {
      const recipient = event.recipient;
      const outcome=await deliver({cloud,db,recipientId:recipient._id,event,now,
        validate:async transaction=>{
          const context=await partnerContext(transaction,recipient._id);
          if(!context || [...context.space.memberIds].sort().join('/')!==pairKey)return false;
          const record=await readDoc(transaction,'countdowns',event.record._id);
          const ids=[context.actor.spaceId,context.actor.pairSpaceId];
          return !!(record && ids.includes(record.spaceId) && countdownEvents(record,date).some(next=>next.key===event.key));
        },
        makePayload:()=>{
          const payload=templates.build(event.module,{thing:event.thing,date:event.date});
          return payload ? {templateId:templates.templates[event.module].id,page:templates.pageFor(event.module,''),data:payload,miniprogramState:templates.miniprogramState} : null;
        }
      });
      if(outcome.sent)sent++;
    }
  }
  return { ok: true, date, sent };
}
module.exports = { runTimer, countdownEvents };
