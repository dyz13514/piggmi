// 动作完成后的微信订阅消息派发（仅云端使用）。
// 主操作事务提交成功后再发送：通知失败绝不影响业务动作本身。
const notify = require('./domain/notify.js');
const templates = require('./domain/notify-templates.js');
const periods = require('./domain/periods.js');
const { PREFIX } = require('./cloud-store.js');
const {deliver}=require('./notify-delivery.js');
// 这些动作会产生面向对方的通知；其余动作在 eventFor 中直接返回 null。
const NOTIFY_ACTIONS = new Set(['moment.create', 'moment.setMood', 'memory.create', 'moment.comment', 'moment.like', 'interaction.send', 'wish.create', 'wish.update', 'period.save']);
function excerpt(value, max) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return Array.from(text).slice(0, max).join('');
}
function momentSummary(record) {
  return excerpt(record.activity, 20) || excerpt(record.text, 20) || record.moodLabel || '新的日常';
}
// 纯函数：从动作结果提炼通知事件，供测试与派发共用。
function eventFor(action, data, result, actorId) {
  if (!NOTIFY_ACTIONS.has(action) || !result || typeof result !== 'object') return null;
  switch (action) {
    case 'moment.create':
      return { module: 'journal', kind: result.checkin === true ? 'mood' : 'moment', key: `journal:${result._id}`, title: momentSummary(result), pageId: result._id };
    case 'moment.setMood':
      // 同一天重复打卡只是刷新原记录（updatedAt 晚于 createdAt），不打扰对方。
      if (result.createdAt !== result.updatedAt) return null;
      return { module: 'journal', kind: 'mood', key: `journal:${result._id}`, title: result.moodLabel || '新的心情', pageId: result._id };
    case 'memory.create':
      return { module: 'journal', kind: 'memory', key: `journal:${result._id}`, title: excerpt(result.title, 20) || '新的回忆', pageId: result._id };
    case 'moment.comment': {
      if (result.ownerId === actorId) return null;
      const comments = Array.isArray(result.comments) ? result.comments : [];
      const last = comments[comments.length - 1];
      if (!last || last.ownerId !== actorId) return null;
      return { module: 'comment', recipientId: result.ownerId, key: `comment:${result._id}:${last._id}`, title: excerpt(last.text, 20), pageId: result._id };
    }
    case 'moment.like':
      if (data.liked !== true || !result.likeAdded || result.ownerId === actorId) return null;
      return { module:'comment', kind:'like', recipientId:result.ownerId, key:`like:${result._id}:${actorId}`, pageId:result._id };
    case 'interaction.send':
      if (result.toId === actorId) return null;
      return { module: 'interaction', recipientId: result.toId, key: 'interaction', merge: true, kind: result.kind === 'hug' ? 'hug' : 'miss' };
    case 'wish.create':
      // 私密心愿不向伴侣产生任何通知。
      if (result.visibility !== 'shared') return null;
      return { module: 'wish', kind: 'created', key: `wish:${result._id}`, title: excerpt(result.title, 20), pageId: result._id };
    case 'wish.update':
      if (result.visibility !== 'shared' || result.status !== 'fulfilled' || data.status !== 'fulfilled') return null;
      return { module: 'wish', kind: 'fulfilled', key: `wish-done:${result._id}`, title: excerpt(result.title, 20), pageId: result._id };
    case 'period.save': {
      // 经期只在女方本人登记新的经期记录时提醒伴侣：不做周期预测推送，正文用概括文字。
      if (data.id) return null; // 修改已有记录不打扰对方
      const kind = data.kind === undefined || data.kind === null ? 'period' : data.kind;
      if (kind !== 'period' || typeof data.startDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.startDate)) return null;
      return { module: 'period', kind: 'recorded', guard: 'sharing', key: `period:${data.requestId || data.startDate}`, date: data.startDate };
    }
    default: return null;
  }
}
function slotsFor(event, who, now) {
  switch (`${event.module}:${event.kind || ''}`) {
    case 'journal:moment': return { thing: `${who}发布了新的日常：${event.title}`, time: now };
    case 'journal:memory': return { thing: `${who}收藏了新的回忆：${event.title}`, time: now };
    case 'journal:mood': return { thing: `${who}记录了今天的心情：${event.title}`, time: now };
    case 'comment:like': return { who, thing: `${templates.clip(who, 8)}赞了你的日常`, time:now };
    case 'comment:': return { thing: `${who}评论了你：${event.title}`, time: now };
    case 'interaction:miss': return { thing: `${who}发来一句「想你」`, time: now };
    case 'interaction:hug': return { thing: `${who}送来一个抱抱`, time: now };
    // 心愿模板是「许愿人 + 心愿单名称」两个字段，昵称单独占一格，不再拼进摘要。
    case 'wish:created': return { who, thing: `许下了心愿：${event.title}` };
    case 'wish:fulfilled': return { who, thing: `实现了心愿：${event.title}` };
    // 伴侣侧正文只说「记得多关心」，不透露具体日期与身体状况。
    case 'period:recorded': return { thing: `${templates.clip(who, 6)}记录了经期，记得多关心彼此`, date: event.date };
    default: return null;
  }
}
async function readDoc(db, table, id) {
  try {
    const result = await db.collection(PREFIX + table).doc(id).get();
    const value = Array.isArray(result.data) ? result.data[0] : result.data;
    return value && value._id ? value : null;
  } catch (_) { return null; }
}
// 接收人只能是当前配对的另一半：解绑或换绑后 memberIds/pairSpaceId 立即失效。
async function partnerContext(db, actorId) {
  const actor = await readDoc(db, 'users', actorId);
  if (!actor || !actor.spaceId) return null;
  const space = await readDoc(db, 'spaces', actor.spaceId);
  if (!space || !Array.isArray(space.memberIds) || space.memberIds.length !== 2 || !space.memberIds.includes(actorId)) return null;
  const partnerId = space.memberIds.find(id => id !== actorId);
  const partner = partnerId ? await readDoc(db, 'users', partnerId) : null;
  if (!partner || partner.pairSpaceId !== space._id || !partner.spaceId) return null;
  const partnerSpace = await readDoc(db, 'spaces', partner.spaceId);
  if (!partnerSpace || !Array.isArray(partnerSpace.memberIds) || !partnerSpace.memberIds.includes(actorId)) return null;
  return { actor, space, partner };
}
function createDispatcher({ cloud, db, clock = { now: () => Date.now() } }) {
  return {
    async afterAction({ action, data, result, userId }) {
      try {
        const event=eventFor(action,data,result,userId);
        if(!event || !templates.configured(event.module))return null;
        const context=await partnerContext(db,userId);
        if(!context || (event.recipientId && event.recipientId!==context.partner._id))return null;
        const now=clock.now();
        return await deliver({cloud,db,recipientId:context.partner._id,event,now,
          validate:async transaction=>{
            const fresh=await partnerContext(transaction,userId);
            if (!fresh || fresh.partner._id!==context.partner._id || fresh.space._id!==context.space._id ||
                fresh.space.relationId!==context.space.relationId) return false;
            if (event.guard==='sharing') return periods.sharing(fresh.actor,fresh.partner,fresh.space);
            if (event.kind==='like') {
              const moment = await readDoc(transaction, 'moments', event.pageId);
              return !!(moment && moment.deletedAt===null && moment.ownerId===fresh.partner._id &&
                [fresh.actor.spaceId, fresh.actor.pairSpaceId].includes(moment.spaceId) &&
                (moment.likedBy || []).includes(userId));
            }
            return true;
          },
          makePayload:()=>{
            const slots=slotsFor(event,context.actor.nickname || '对方',now),payload=slots && templates.build(event.module,slots);
            return payload ? {templateId:templates.templates[event.module].id,page:templates.pageFor(event.module,event.pageId,event.kind),data:payload,miniprogramState:templates.miniprogramState} : null;
          }
        });
      } catch(error) {
        console.error('piggymiApi notify dispatch failed',error.code || error.errCode || error.name || 'Error');
        return null;
      }
    }
  };
}
module.exports = { NOTIFY_ACTIONS, eventFor, slotsFor, partnerContext, createDispatcher };
