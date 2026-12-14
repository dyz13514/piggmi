const content = require('./content.js');
const { DomainError } = require('./errors.js');
const { isValidDate } = require('./calendar.js');
const { repeatLabels, scheduleView, compareUpcoming } = require('./countdown-schedule.js');
function fields(data) {
  if (!isValidDate(data.targetDate)) throw new DomainError('INVALID_INPUT', '请选择有效日期（1900—2100 年）。');
  const remindDays = data.remindDays === undefined ? 0 : data.remindDays;
  if (!Number.isInteger(remindDays) || remindDays < 0 || remindDays > 30) throw new DomainError('INVALID_INPUT', '提醒天数请选择 0—30 的整数。');
  const repeat = data.repeat === undefined ? 'none' : data.repeat;
  if (typeof repeat !== 'string' || !Object.prototype.hasOwnProperty.call(repeatLabels, repeat)) throw new DomainError('INVALID_INPUT', '请选择有效的重复周期。');
  return { repeat, title: content.text(data.title, 40, '事件名称'), targetDate: data.targetDate, note: content.text(data.note === undefined ? '' : data.note, 500, '备注', false), remindDays };
}
function view(record, now) { const {plan,...value}=record;return { ...value, ...scheduleView(record, now) }; }
async function list(store, context, data = {}, { clock }) {
  const state = store.read(), { spaceIds } = content.currentSpace(state, context);
  const now = clock.now();
  const records = state.countdowns
    .filter(record => record.deletedAt === null && spaceIds.includes(record.spaceId))
    .map(record => view(record, now));
  records.sort(compareUpcoming);
  return content.paginate(records, data.cursor);
}
async function get(store, context, data, { clock }) { return view(content.recordFor(store.read(), 'countdowns', context, data).record, clock.now()); }
async function create(store, context, data, { clock, ids }) {
  return store.transaction(state => {
    const scope = content.currentSpace(state, context), requestId = content.text(data.requestId, 100, '请求标识');
    const prior = content.replay(state, 'countdowns', scope, requestId); if (prior) return view(prior, clock.now());
    const now = clock.now();
    const record = { ...fields(data), _id: ids.newId(), spaceId: scope.space._id, ownerId: scope.user._id, featured: false, createdAt: now, updatedAt: now, deletedAt: null, requestId };
    state.countdowns.push(record); return view(record, clock.now());
  });
}
async function update(store, context, data, { clock }) {
  return store.transaction(state => { const { record } = content.recordFor(state, 'countdowns', context, data); Object.assign(record, fields({ title: record.title, note: record.note, targetDate: record.targetDate, repeat: record.repeat, remindDays: record.remindDays === undefined ? 0 : record.remindDays, ...data }), { updatedAt: clock.now() }); return view(record, clock.now()); });
}
async function remove(store, context, data, { clock }) {
  return store.transaction(state => { const { record } = content.recordFor(state, 'countdowns', context, data); record.deletedAt = clock.now(); record.updatedAt = record.deletedAt; record.featured = false; return { id: record._id }; });
}
async function feature(store, context, data, { clock }) {
  return store.transaction(state => {
    const { record } = content.recordFor(state, 'countdowns', context, data);
    if (typeof data.featured !== 'boolean') throw new DomainError('INVALID_INPUT', '请选择是否展示到首页。');
    if (data.featured) state.countdowns.filter(value => value.spaceId === record.spaceId && value.featured).forEach(value => { value.featured = false; value.updatedAt = clock.now(); });
    record.featured = data.featured; record.updatedAt = clock.now(); return view(record, clock.now());
  });
}
async function featured(store, context, data, { clock }) {
  const state = store.read(), { space, spaceIds } = content.currentSpace(state, context);
  const record = state.countdowns.find(value => value.spaceId === space._id && value.deletedAt === null && value.featured)
    || state.countdowns.find(value => spaceIds.includes(value.spaceId) && value.deletedAt === null && value.featured);
  return record ? view(record, clock.now()) : null;
}
module.exports = { list, get, create, update, remove, feature, featured };
