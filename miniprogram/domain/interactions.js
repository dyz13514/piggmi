const content = require('./content.js');
const { DomainError } = require('./errors.js');
function present(state, record) { return { ...record, senderName: content.authorName(state, record.fromId) }; }
async function send(store, context, data, { clock, ids }) {
  const kind = content.choice(data.kind, ['miss', 'hug'], '互动');
  const requestId = content.text(data.requestId, 100, '请求标识');
  return store.transaction(state => {
    const { user, space } = content.currentSpace(state, context);
    const toId = space.memberIds.find(id => id !== user._id);
    if (!toId || space.memberIds.length !== 2) throw new DomainError('PARTNER_REQUIRED', '等对方加入后，就可以送出互动。');
    const prior = state.interactions.find(value => value.spaceId === space._id && value.fromId === user._id && value.requestId === requestId);
    if (prior) { if (prior.kind !== kind) throw new DomainError('REQUEST_CONFLICT', '请重新发送这次互动。'); return present(state, prior); }
    const now = clock.now();
    if (state.interactions.some(value => value.spaceId === space._id && value.fromId === user._id && now - value.createdAt < 3000)) throw new DomainError('TOO_SOON', '刚刚已经送出，等一下再送吧。');
    const record = { _id: ids.newId(), spaceId: space._id, fromId: user._id, toId, kind, requestId, createdAt: now, readAt: null };
    state.interactions.push(record); return present(state, record);
  });
}
// Full received history in chronological order; the feed only shows the newest
// few, while the record export needs the whole list.
function received(state, context) {
  const { user, spaceIds } = content.currentSpace(state, context);
  return state.interactions.filter(value => spaceIds.includes(value.spaceId) && value.toId === user._id)
    .sort((a, b) => a.createdAt - b.createdAt || content.compareId(a, b));
}
async function list(store, context) {
  const state = store.read(), rows = [...received(state, context)].reverse();
  const unread = rows.filter(value => value.readAt === null);
  const visible = [...unread, ...rows.filter(value => value.readAt !== null)].slice(0, 3);
  return { items: visible.map(value => present(state, value)), unread: unread.length };
}
async function read(store, context, data, { clock }) {
  return store.transaction(state => {
    const { user, spaceIds } = content.currentSpace(state, context), id = content.text(data.id, 160, '互动编号');
    const record = state.interactions.find(value => value._id === id && spaceIds.includes(value.spaceId) && value.toId === user._id);
    if (!record) content.forbidden();
    if (record.readAt === null) record.readAt = clock.now();
    return present(state, record);
  });
}
async function collect(store,context,data,{clock}) {
  return store.transaction(state=>{
    const {user,spaceIds}=content.currentSpace(state,context),id=content.text(data.id,160,'互动编号');
    const anchor=state.interactions.find(value=>value._id===id && spaceIds.includes(value.spaceId) && value.toId===user._id);
    if(!anchor)content.forbidden();
    let readCount=0;
    for(const item of state.interactions)if(spaceIds.includes(item.spaceId) && item.toId===user._id && item.readAt===null && (item.createdAt<anchor.createdAt || (item.createdAt===anchor.createdAt && content.compareId(item,anchor)<=0))){item.readAt=clock.now();readCount++;}
    return {readCount,kind:anchor.kind};
  });
}
module.exports = { send, list, read, collect, received };
