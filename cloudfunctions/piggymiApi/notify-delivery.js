// Reserve quota and the dedup key atomically. Never call WeChat inside a retried transaction.
const notify = require('./domain/notify.js');
const { PREFIX } = require('./cloud-store.js');
const { senderFor, failureKind } = require('./notify-sender.js');
const { randomUUID } = require('node:crypto');
async function readUser(db, id) {
  const result = await db.collection(PREFIX + 'users').doc(id).get();
  const value = Array.isArray(result.data) ? result.data[0] : result.data;
  return value && value._id ? value : null;
}
async function updateUser(db, id, operation) {
  for (let attempt=0; attempt<5; attempt++) {
    let result=null;
    try {
      await db.runTransaction(async transaction => {
        result=null;
        const user=await readUser(transaction,id);
        if(!user)return;
        result=await operation(user,transaction);
        if(!result)return;
        const {_id,...data}=user;
        await transaction.collection(PREFIX+'users').doc(id).set({data:{...data,_rev:(user._rev || 0)+1}});
      });
      return result;
    } catch(error) {
      if(!/TRANSACTION_CONFLICT|DATABASE_TRANSACTION_CONFLICT/i.test(`${error.code || ''} ${error.errCode || ''}`) || attempt===4)throw error;
    }
  }
}
async function deliver({cloud,db,recipientId,event,now,validate,makePayload}) {
  const api=senderFor(cloud);
  if(!api)return {sent:false,code:'NO_OPENAPI'};
  const token=randomUUID();
  const reservation=await updateUser(db,recipientId,async(user,transaction)=>{
    if(!user._openid || !notify.moduleEnabled(user,event.module) || notify.quotaFor(user)[event.module]<=0)return null;
    if(event.merge ? notify.recentKey(user,event.key,now) : notify.hasKey(user,event.key))return null;
    if(validate && !await validate(transaction,user))return null;
    const payload=await makePayload(user);
    if(!payload)return null;
    const quota=notify.quotaFor(user);quota[event.module]--;user.notifyQuota=quota;
    notify.pushKey(user,event.key,now);
    user.notifyLog[user.notifyLog.length-1]={k:event.key,at:now,token,state:'reserved'};
    return {payload:{...payload,touser:user._openid},grantVersion:(user.notifyGrantVersions || {})[event.module] || 0};
  });
  if(!reservation)return {sent:false,code:'SKIPPED'};
  let outcome, reason = 'REJECTED';
  try {
    const result = await api.send(reservation.payload);
    const raw = result?.errCode ?? result?.errcode;
    const code = /^-?\d+$/.test(String(raw)) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(code)) throw new Error('Malformed response');
    outcome = code === 0 ? {sent:true} : {sent:false,code};
  } catch(error) {
    reason = failureKind(error);
    const code = Number(error?.errCode ?? error?.errcode ?? error?.code);
    outcome = {sent:false,code:Number.isSafeInteger(code) && code !== 0 ? code : 'SEND_UNCERTAIN'};
  }
  if(outcome.sent)return outcome;
  // A numeric WeChat rejection did not deliver. Refund using the latest user snapshot;
  // a network timeout is ambiguous, so retain the reservation to prevent duplicate sends.
  const refund = reason === 'TOKEN' || (typeof outcome.code === 'number' && !['TIMEOUT','NETWORK'].includes(reason));
  await updateUser(db,recipientId,user=>{
    if(!notify.logFor(user).some(entry=>entry && entry.token===token))return null;
    const quota=notify.quotaFor(user);
    if(outcome.code===43101 && reason!=='TOKEN'){
      const newlyGranted=Math.max(0,((user.notifyGrantVersions || {})[event.module] || 0)-reservation.grantVersion);
      quota[event.module]=Math.min(quota[event.module],newlyGranted);
    }
    else if(refund)quota[event.module]=Math.min(notify.QUOTA_CAP,quota[event.module]+1);
    user.notifyQuota=quota;
    user.notifyLog=refund ? notify.logFor(user).filter(entry=>entry.token!==token) : notify.logFor(user).map(entry=>entry.token===token ? {...entry,state:'uncertain'} : entry);
    return true;
  });
  console.error('piggymiApi notification send failed',event.module,outcome.code,api.channel,reason);
  return outcome;
}
module.exports={deliver};
