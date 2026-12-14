const { DomainError } = require('./errors.js');
const content = require('./content.js');
const { moods, moodFor, recordDate, customMood } = require('./daily.js');
const {location}=require('./record-location.js');
const { isValidDate, today } = require('./calendar.js');
function photoIds(state, scope, value, targetSpaceId) {
  if (!Array.isArray(value) || value.length > 9 || new Set(value).size !== value.length) throw new DomainError('INVALID_INPUT', '最多选择 9 张不同的照片。');
  return value.map(key => {
    const id = content.text(key, 160, '照片编号');
    // Photos stay in the space the record belongs to.
    const media = state.media.find(item => item._id === id && item.spaceId === targetSpaceId);
    const shared = [...state.moments, ...state.memories].some(record => record.spaceId === targetSpaceId && record.deletedAt === null && record.mediaIds.includes(id));
    if (!media || (media.status && media.status !== 'ready') || (media.ownerId !== scope.user._id && !shared)) content.forbidden();
    return id;
  });
}
function fields(collection, state, scope, data, now, targetSpaceId) {
  const text = content.text(data.text === undefined ? '' : data.text, 2000, '正文', false);
  const mediaIds = photoIds(state, scope, data.mediaIds === undefined ? [] : data.mediaIds, targetSpaceId);
  if (collection === 'moments') {
    const mood = content.choice(data.mood === undefined ? '' : data.mood, ['', 'custom', ...moods.map(value => value.id)], '心情');
    const activity = content.text(data.activity === undefined ? '' : data.activity, 40, '小事', false);
    const date = data.recordDate === undefined ? today(now) : data.recordDate;
    if (!isValidDate(date)) throw new DomainError('INVALID_INPUT', '请选择有效的记录日期。');
    if (!text && !mediaIds.length && !mood && !activity) throw new DomainError('INVALID_INPUT', '选一个心情，或记下一件小事。');
    return { text, mediaIds, location:location(data.location), mood, customMood: mood === 'custom' ? customMood(data.customMood) : null, activity, recordDate: date };
  }
  if (!text && !mediaIds.length) throw new DomainError('INVALID_INPUT', '写一点文字，或选择至少一张照片。');
  const title = content.text(data.title, 80, '回忆标题');
  if (!isValidDate(data.date)) throw new DomainError('INVALID_INPUT', '请选择 1900—2100 年之间的有效日期。');
  const coverMediaId = data.coverMediaId === undefined ? (mediaIds[0] || '') : data.coverMediaId;
  if (typeof coverMediaId !== 'string' || (coverMediaId && !mediaIds.includes(coverMediaId))) throw new DomainError('INVALID_INPUT', '封面需要选择作品中的照片。');
  return { text, mediaIds, location:location(data.location), title, date: data.date, coverMediaId };
}
function commentView(state, comment) { return { ...comment, authorNickname: content.authorName(state, comment.ownerId) }; }
function view(state, record) {
  const mood = moodFor(record.mood, record.customMood);
  const comments = Array.isArray(record.comments) ? record.comments : [];
  const likedBy = record.likedBy || [];
  return { ...record, likedBy, likeCount: likedBy.length, location:record.location || null, moodLabel: mood ? mood.label : '', moodSymbol: mood ? mood.symbol : '', activity: record.activity || '', recordDate: recordDate(record), coverMediaId: record.coverMediaId || record.mediaIds[0] || '', ownerNickname: content.authorName(state, record.ownerId), photos: record.mediaIds.map(id => { const media = state.media.find(value => value._id === id && value.spaceId === record.spaceId); return require('./private-photos.js').photoView(media); }), dateLabel: recordDate(record), commentCount: comments.length, comments: comments.map(comment => commentView(state, comment)) };
}
function owned(state, collection, context, data) {
  const scope = content.recordFor(state, collection, context, data);
  if (scope.record.ownerId !== scope.user._id) content.forbidden();
  return scope;
}
function scopedRecords(state, collection, context, data) {
  const { spaceIds, user } = content.currentSpace(state, context);
  const owner = content.choice(data.owner || 'all', ['all', 'mine', 'partner'], '成员筛选');
  if (data.date !== undefined && !isValidDate(data.date)) throw new DomainError('INVALID_INPUT', '请选择有效日期。');
  return state[collection].filter(record => spaceIds.includes(record.spaceId) && record.deletedAt === null &&
    (owner === 'all' || (owner === 'mine' ? record.ownerId === user._id : record.ownerId !== user._id)) &&
    (data.date === undefined || recordDate(record) === data.date));
}
function createJournal(collection) {
  if (!['moments', 'memories'].includes(collection)) throw Error('Unknown journal');
  return {
    async list(store, context, data = {}) {
      const state = store.read();
      const records = scopedRecords(state, collection, context, data)
        .sort((l, r) => collection === 'memories' ? r.date.localeCompare(l.date) || r.createdAt - l.createdAt || content.compareId(l, r) : r.createdAt - l.createdAt || content.compareId(l, r));
      const result = content.paginate(records, data.cursor);
      // Private letter attachments travel only after authorization. Bound each
      // list response so a gallery of cherished letters stays within one payload.
      const items=[];let bytes=0;
      for(const record of result.items){
        const size=record.mediaIds.reduce((sum,id)=>sum+(state.media.find(m=>m._id===id)?.encoded || '').length,0);
        if(items.length && bytes+size>1000000)break;
        items.push(record);bytes+=size;
      }
      return {items:items.map(record=>view(state,record)),nextCursor:items.length<result.items.length ? items[items.length-1]._id : result.nextCursor};
    },
    async calendar(store, context, data = {}) {
      if (collection !== 'moments') throw new DomainError('UNKNOWN_ACTION', '请选择日常日历。');
      if (typeof data.month !== 'string' || !isValidDate(`${data.month}-01`)) throw new DomainError('INVALID_INPUT', '请选择有效月份。');
      const days = {};
      // A mood expression counts from the last time it was set, so a refreshed
      // daily check-in outranks older records even though its creation is older.
      const touched = record => Math.max(record.createdAt, record.updatedAt || 0);
      for (const record of scopedRecords(store.read(), collection, context, { owner: data.owner })) {
        const date = recordDate(record); if (!date.startsWith(`${data.month}-`)) continue;
        const day = days[date] || (days[date] = { date, count: 0, moodSymbol: '', latest: -Infinity, members: Object.create(null) });
        day.count++;
        const stamp = touched(record), mood = moodFor(record.mood, record.customMood);
        if (stamp >= day.latest && mood) { day.moodSymbol = mood.symbol; day.latest = stamp; }
        const previous = day.members[record.ownerId];
        if (mood && (!previous || stamp > previous.stamp || (stamp === previous.stamp && content.compareId(record, previous) < 0))) {
          day.members[record.ownerId] = { stamp, ownerId: record.ownerId, mood: mood.id, customMood: record.customMood || null, moodLabel: mood.label, moodSymbol: mood.symbol };
        }
      }
      return { days: Object.values(days).map(({ latest, members, ...day }) => ({ ...day, moods: Object.values(members).map(({ stamp, ...mood }) => mood) })) };
    },
    async get(store, context, data) { const state = store.read(); return view(state, content.recordFor(state, collection, context, data).record); },
    async create(store, context, data, { clock, ids }) {
      return store.transaction(state => {
        const scope = content.currentSpace(state, context), requestId = content.text(data.requestId, 100, '请求标识');
        const prior = content.replay(state, collection, scope, requestId); if (prior) return view(state, prior);
        const now = clock.now();
        const record = { ...fields(collection, state, scope, data, now, scope.space._id), _id: ids.newId(), spaceId: scope.space._id, ownerId: scope.user._id, createdAt: now, updatedAt: now, deletedAt: null, requestId };
        if (collection === 'memories') record.sourceMomentId = null;
        state[collection].push(record); return view(state, record);
      });
    },
    async update(store, context, data, { clock }) {
      return store.transaction(state => { const scope = owned(state, collection, context, data); Object.assign(scope.record, fields(collection, state, scope, { ...scope.record, recordDate: recordDate(scope.record), ...data }, clock.now(), scope.record.spaceId), { updatedAt: clock.now() }); return view(state, scope.record); });
    },
    async remove(store, context, data, { clock }) {
      return store.transaction(state => { const { record } = owned(state, collection, context, data); record.deletedAt = clock.now(); record.updatedAt = record.deletedAt; return { id: record._id }; });
    },
    async cherish(store, context, data, { clock, ids }) {
      if (collection !== 'moments') throw new DomainError('UNKNOWN_ACTION', '请选择一条分享。');
      return store.transaction(state => {
        const { record: source, user } = content.recordFor(state, collection, context, data);
        // A cherished copy lives in the same space as its source so photos stay with their own space.
        const target = source.spaceId;
        const prior = state.memories.find(value => value.spaceId === target && value.sourceMomentId === source._id && value.deletedAt === null);
        if (prior) return view(state, prior);
        const now = clock.now();
        const record = { _id: ids.newId(), spaceId: target, ownerId: user._id, title: source.text ? Array.from(source.text).slice(0, 80).join('') : '值得记住的一天', date: recordDate(source), text: source.text || [moodFor(source.mood, source.customMood)?.label, source.activity].filter(Boolean).join(' · '), location:location(source.location), mediaIds: source.mediaIds.slice(), coverMediaId: source.mediaIds[0] || '', sourceMomentId: source._id, createdAt: now, updatedAt: now, deletedAt: null, requestId: ids.newId() };
        state.memories.push(record); return view(state, record);
      });
    },
    async setMood(store, context, data, { clock, ids }) {
      // One mood check-in per member per day; tapping again refreshes the same record.
      if (collection !== 'moments') throw new DomainError('UNKNOWN_ACTION', '请选择日常心情。');
      return store.transaction(state => {
        const scope = content.currentSpace(state, context);
        const mood = content.choice(data.mood, ['custom', ...moods.map(value => value.id)], '心情');
        const custom = mood === 'custom' ? customMood(data.customMood) : null;
        const date = data.date === undefined ? today(clock.now()) : data.date;
        if (!isValidDate(date) || date > today(clock.now())) throw new DomainError('INVALID_INPUT', '心情只能记录到今天为止。');
        const now = clock.now();
        const prior = state.moments.find(value => value.spaceId === scope.space._id && value.ownerId === scope.user._id && value.deletedAt === null && value.checkin === true && recordDate(value) === date);
        if (prior) { prior.mood = mood; prior.customMood = custom; prior.updatedAt = now; return view(state, prior); }
        const record = { _id: ids.newId(), spaceId: scope.space._id, ownerId: scope.user._id, text: '', mediaIds: [], mood, customMood: custom, activity: '', recordDate: date, checkin: true, comments: [], createdAt: now, updatedAt: now, deletedAt: null, requestId: ids.newId() };
        state.moments.push(record); return view(state, record);
      });
    },
    async like(store, context, data) {
      if (collection !== 'moments') throw new DomainError('UNKNOWN_ACTION', '请选择一条分享。');
      if (typeof data.liked !== 'boolean') throw new DomainError('INVALID_INPUT', '请选择有效的点赞状态。');
      return store.transaction(state => {
        const { record, user } = content.recordFor(state, collection, context, data);
        const likedBy = record.likedBy || [];
        // Set the requested state so retries never toggle a successful like off.
        record.likedBy = data.liked ? [...new Set([...likedBy, user._id])] : likedBy.filter(id => id !== user._id);
        return { ...view(state, record), likeAdded: data.liked && !likedBy.includes(user._id) };
      });
    },
    async comment(store, context, data, { clock, ids }) {
      // Comments live inside the moment record; they never touch updatedAt so the
      // calendar mood ranking (last touched wins) is unaffected by discussion.
      if (collection !== 'moments') throw new DomainError('UNKNOWN_ACTION', '请选择一条分享。');
      return store.transaction(state => {
        const { record, user } = content.recordFor(state, collection, context, data);
        const text = content.text(data.text, 200, '评论');
        const now = clock.now();
        const comments = Array.isArray(record.comments) ? record.comments : (record.comments = []);
        if (comments.length >= 200) throw new DomainError('INVALID_INPUT', '这条分享的评论已经满啦。');
        const recent = comments[comments.length - 1];
        if (recent && recent.ownerId === user._id && recent.text === text && now - recent.createdAt < 3000) return view(state, record);
        comments.push({ _id: ids.newId(), ownerId: user._id, text, createdAt: now });
        return view(state, record);
      });
    },
    async commentRemove(store, context, data) {
      if (collection !== 'moments') throw new DomainError('UNKNOWN_ACTION', '请选择一条分享。');
      return store.transaction(state => {
        const { record, user } = content.recordFor(state, collection, context, data);
        const commentId = content.text(data.commentId, 160, '评论编号');
        const comments = Array.isArray(record.comments) ? record.comments : [];
        const index = comments.findIndex(value => value._id === commentId);
        if (index < 0 || comments[index].ownerId !== user._id) content.forbidden();
        comments.splice(index, 1);
        return view(state, record);
      });
    }
  };
}
module.exports = { createJournal };
