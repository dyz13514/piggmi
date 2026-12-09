const { DomainError } = require('./errors.js');
const { assertRecordReadable } = require('./access.js');
const content = require('./content.js');
const { categoryValues } = require('./wish-categories.js');
const { statusValues, matchesStatus } = require('./wish-status.js');
function fields(data) {
  return {
    title: content.text(data.title, 80, '心愿'), note: content.text(data.note === undefined ? '' : data.note, 1000, '备注', false),
    kind: content.choice(data.kind, ['mine', 'remembered'], '类型'),
    category: content.choice(data.category === undefined ? 'other' : data.category, categoryValues, '分类'),
    visibility: content.choice(data.visibility, ['shared', 'private'], '可见范围'),
    status: content.choice(data.status === undefined ? 'wanted' : data.status, ['wanted', 'preparing', 'fulfilled'], '状态')
  };
}
function readable(state, context, data) {
  const scope = content.recordFor(state, 'wishes', context, data);
  assertRecordReadable(scope.user._id, scope, scope.record);
  return scope;
}
function owned(state, context, data) {
  const scope = readable(state, context, data);
  if (scope.record.ownerId !== scope.user._id) content.forbidden();
  return scope;
}
function attachments(state,scope,ids,spaceId) {
  if(!Array.isArray(ids) || ids.length>3 || new Set(ids).size!==ids.length)throw new DomainError('INVALID_INPUT','心愿最多附上 3 张不同的图片。');
  return ids.map(id=>{
    content.text(id,160,'图片编号');
    const media=state.media.find(value=>value._id===id && value.spaceId===spaceId && value.ownerId===scope.user._id);
    if(!media || (media.status && media.status!=='ready'))content.forbidden();
    return id;
  });
}
function view(state, record) {
  const mediaIds=record.mediaIds || [];
  return { ...record,mediaIds,photos:mediaIds.map(id=>state.media.find(value=>value._id===id && value.spaceId===record.spaceId)).filter(Boolean).map(value=>({_id:value._id,path:value.path})), category: record.category || 'other', ownerNickname: content.authorName(state, record.ownerId) };
}
async function list(store, context, data = {}) {
  const state = store.read(), { user, spaceIds } = content.currentSpace(state, context);
  const visibility = content.choice(data.visibility === undefined ? 'shared' : data.visibility, ['shared', 'private'], '可见范围');
  const category = content.choice(data.category === undefined ? 'all' : data.category, ['all', ...categoryValues], '分类');
  const status = content.choice(data.status === undefined ? 'all' : data.status, statusValues, '状态');
  const query = content.text(data.query === undefined ? '' : data.query, 100, '搜索内容', false).toLowerCase();
  if (data.pendingOnly !== undefined && typeof data.pendingOnly !== 'boolean') throw new DomainError('INVALID_INPUT', '心愿进展筛选无效。');
  if (data.ids !== undefined && (!Array.isArray(data.ids) || data.ids.length > 50 || data.ids.some(id => typeof id !== 'string' || !id.trim() || id.length > 160))) throw new DomainError('INVALID_INPUT', '请选择有效的候选心愿。');
  const records = state.wishes.filter(record => record.deletedAt === null && spaceIds.includes(record.spaceId) && record.visibility === visibility && (visibility === 'shared' || record.ownerId === user._id))
    .filter(record => (category === 'all' || (record.category || 'other') === category) && (!query || `${record.title}\n${record.note}`.toLowerCase().includes(query)) && matchesStatus(record, status) && (!data.pendingOnly || record.status !== 'fulfilled') && (data.ids === undefined || data.ids.includes(record._id)))
    .sort((l, r) => r.createdAt - l.createdAt || content.compareId(l, r));
  const result = content.paginate(records, data.cursor);
  return { ...result, items: result.items.map(record => view(state, record)) };
}
async function get(store, context, data) {
  const state = store.read(); return view(state, readable(state, context, data).record);
}
async function create(store, context, data, { clock, ids }) {
  return store.transaction(state => {
    const scope = content.currentSpace(state, context), requestId = content.text(data.requestId, 100, '请求标识');
    const prior = content.replay(state, 'wishes', scope, requestId); if (prior) return view(state, prior);
    const now = clock.now();
    const record = { ...fields(data),mediaIds:attachments(state,scope,data.mediaIds || [],scope.space._id), _id: ids.newId(), spaceId: scope.space._id, ownerId: scope.user._id, createdAt: now, updatedAt: now, deletedAt: null, requestId };
    state.wishes.push(record); return view(state, record);
  });
}
async function update(store, context, data, { clock }) {
  return store.transaction(state => {
    const scope=owned(state,context,data),{record}=scope;
    const next = fields({ title: record.title, note: record.note, kind: record.kind, category: record.category, visibility: record.visibility, status: record.status, ...data });
    if (record.visibility === 'private' && next.visibility === 'shared' && data.confirmPublic !== true) throw new DomainError('PUBLIC_CONFIRMATION_REQUIRED', '确认后，这条心愿的标题、备注和附图将向伴侣公开。');
    const mediaIds=attachments(state,scope,data.mediaIds===undefined ? record.mediaIds || [] : data.mediaIds,record.spaceId);
    Object.assign(record, next, {mediaIds, updatedAt: clock.now() }); return view(state, record);
  });
}
async function remove(store, context, data, { clock }) {
  return store.transaction(state => { const { record } = owned(state, context, data); record.deletedAt = clock.now(); record.updatedAt = record.deletedAt; return { id: record._id }; });
}
module.exports = { list, get, create, update, remove };
