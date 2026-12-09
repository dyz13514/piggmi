const content = require('./content.js');
const spaces = require('./spaces.js');
const wishes = require('./wishes.js');
const letters = require('./letters.js');
const countdowns = require('./countdowns.js');
const handbook = require('./handbook.js');
const meeting = require('./meeting.js');
const interactions = require('./interactions.js');
const periods = require('./periods.js');
const checkins = require('./checkins.js');
const { createJournal } = require('./journal.js');
const { categoryLabel } = require('./wish-categories.js');
const { statusFilters } = require('./wish-status.js');
const { partnerOf } = require('./weather-sharing.js');
const { today } = require('./calendar.js');
const kindOf = require('./period-calendar.js').kindOf;
const { DomainError } = require('./errors.js');
const moments = createJournal('moments');
const memories = createJournal('memories');
const statusLabel = status => (statusFilters.find(item => item.value === status) || { label: status }).label;
// Export pages through the same cursor contract the app uses, so every view
// carries the existing permission filtering instead of a bespoke query.
async function collect(fetch, base = {}) {
  const items = []; let cursor;
  for (let page = 0; page < 500; page++) {
    const result = await fetch(cursor === undefined ? { ...base } : { ...base, cursor });
    items.push(...result.items);
    if (!result.nextCursor) return items;
    cursor = result.nextCursor;
  }
  throw new DomainError('EXPORT_TOO_LARGE', '记录数量超出导出上限，请联系开发者调整。');
}
function registryOf() {
  const photos = new Map();
  const register = photo => {
    if (!photo || typeof photo._id !== 'string' || !photo._id) return null;
    const encoded = typeof photo.encoded === 'string' && photo.encoded ? photo.encoded : null;
    const path = typeof photo.path === 'string' ? photo.path : '';
    // Pending uploads have a bare cloudPath and no storage object yet; letter
    // attachments live in the database as encoded blobs without a path.
    if (!encoded && !path.startsWith('cloud://')) return null;
    if (!photos.has(photo._id)) photos.set(photo._id, encoded ? { _id: photo._id, path: '', encoded } : { _id: photo._id, path });
    return photo._id;
  };
  return { register, list: () => [...photos.values()] };
}
function locationLine(location) {
  if (!location) return '';
  const parts = [location.name, location.address].filter(Boolean);
  return parts.length ? `地点：${parts.join(' · ')}` : '';
}
function journalEntry(register, view, includesDate) {
  const lines = [];
  if (view.moodLabel) lines.push(`心情：${view.moodSymbol ? `${view.moodSymbol} ` : ''}${view.moodLabel}`);
  if (view.activity) lines.push(`小事：${view.activity}`);
  // 回忆有独立标题，作者写进正文行；日常以作者作为条目标题。
  if (view.title) { lines.unshift(`记录：${view.ownerNickname}`); if (view.text) lines.push(view.text); }
  else if (view.text) lines.push(view.text);
  const location = locationLine(view.location); if (location) lines.push(location);
  const comments = view.comments.flatMap(comment => {
    const result = { author: comment.authorNickname, text: comment.text };
    if (Number.isFinite(comment.createdAt)) {
      const date = today(comment.createdAt);
      if (!includesDate(date)) return [];
      if (date !== (view.recordDate || view.date)) result.date = date;
    }
    return [result];
  });
  return { lines, photoIds: view.photos.map(register).filter(Boolean), comments };
}
function wishEntry(register, view) {
  const lines = [`分类：${categoryLabel(view.category)} · 状态：${statusLabel(view.status)}`];
  if (view.note) lines.push(view.note);
  return { title: view.title, lines, photoIds: view.photos.map(register).filter(Boolean), comments: [] };
}
function letterEntry(register, view) {
  const lines = [`寄件人：${view.sender} · 收件人：${view.recipient}`];
  lines.push(`状态：${view.mine ? (view.status === 'draft' ? '草稿（仅自己可见）' : view.unlocked ? '已到开启日期' : '未到开启日期') : view.unlocked ? '已开启' : '未到开启日期，正文暂不导出'}`);
  const detail = view.mine || view.unlocked ? view : null;
  if (detail && detail.text) lines.push(detail.text);
  const photoIds = detail ? detail.photos.map(register).filter(Boolean) : [];
  return { title: `${view.openDate} · ${view.title}`, lines, photoIds, comments: [] };
}
async function assemble(store, context, deps, keys, dateRange) {
  const selected = handbook.selection(keys);
  const range = handbook.dateRange(dateRange);
  const includesDate = date => handbook.inRange(range, date);
  const diary = handbook.timeline(range);
  if (!deps || !deps.clock) throw new DomainError('INVALID_INPUT', '导出需要可用的时间服务。');
  const spaceView = await spaces.getCurrentSpace(store, context);
  if (!spaceView) throw new DomainError('SPACE_REQUIRED', '请先创建或加入你们的空间。');
  const state = store.read(), scope = content.currentSpace(state, context);
  const register = registryOf();
  // 封面：仅引用已就绪的封面照片；文字栏沿用「我们」页当前内容。
  const coverMedia = spaceView.wePage && spaceView.wePage.coverMediaId ? state.media.find(item => item._id === spaceView.wePage.coverMediaId) : null;
  const coverPhotoId = coverMedia ? register.register({ _id: coverMedia._id, path: coverMedia.path }) : null;
  const sections = [];
  const push = (id, heading, entries, note) => { if (selected.has(id) && entries.length) sections.push({ id, heading, note: note || '', entries }); };
  for (const [key, journal] of [['moments', moments], ['memories', memories]]) {
    if (!selected.has(key)) continue;
    const items = await collect(cursor => journal.list(store, context, { ...cursor, owner: 'all' }));
    for (const item of items) {
      const date = key === 'memories' ? item.date : item.recordDate;
      if (!includesDate(date)) continue;
      const entry = journalEntry(register.register, item, includesDate);
      entry.title = key === 'memories' ? item.title : item.ownerNickname;
      diary.add(date, item.createdAt, entry);
    }
  }
  for (const [id, visibility, heading] of [['wishes', 'shared', '共同心愿'], ['private-wishes', 'private', '我的私密心愿']]) {
    if (!selected.has(id)) continue;
    const items = await collect(cursor => wishes.list(store, context, { ...cursor, visibility }));
    items.sort((a,b) => a.createdAt - b.createdAt || content.compareId(a,b));
    push(id, heading, items.filter(item => !range || (Number.isFinite(item.createdAt) && includesDate(today(item.createdAt))))
      .map(item => wishEntry(register.register, item)));
  }
  const countdownViews = selected.has('countdowns') || selected.has('meetings')
    ? await collect(cursor => countdowns.list(store, context, cursor, deps)) : [];
  // 计划条目存在与否只用于决定取哪些编号；内容仍通过 meeting.get 的权限校验下发。
  const planIds = state.countdowns.filter(record => scope.spaceIds.includes(record.spaceId) && record.deletedAt === null &&
    includesDate(record.targetDate) && Array.isArray(record.plan) && record.plan.some(item => !item.deletedAt))
    .map(record => record._id);
  const meetingEntries = [];
  for (const id of selected.has('meetings') ? planIds : []) {
    const plan = await meeting.get(store, context, { id });
    const parent = countdownViews.find(view => view._id === id);
    meetingEntries.push({ title: `${plan.title}（${plan.targetDate}）`, lines: plan.items.map(item => `${item.done ? '☑' : '□'} ${item.title} · ${item.ownerNickname}`), photoIds: [], comments: [] });
    if (parent && parent.note) meetingEntries[meetingEntries.length - 1].lines.push(`备注：${parent.note}`);
  }
  push('meetings', '见面计划', meetingEntries);
  if (selected.has('checkins')) {
    for (const mark of checkins.visibleChecks(state, scope).filter(item => item.completed && includesDate(item.date))) {
      diary.add(mark.date, mark.completedAt || mark.createdAt, {
        title: content.authorName(state, mark.ownerId) + ' · 打卡「' + mark.habitTitle + '」',
        lines: [mark.emoji, mark.note].filter(Boolean), photoIds: [], comments: []
      });
    }
  }
  const envelopes = selected.has('letters') ? await collect(cursor => letters.list(store, context, cursor, deps)) : [];
  const letterEntries = [];
  for (const envelope of envelopes.filter(item => includesDate(item.openDate))
    .sort((l, r) => l.openDate.localeCompare(r.openDate) || content.compareId(l, r)))
    letterEntries.push(letterEntry(register.register, await letters.get(store, context, { id: envelope._id }, deps)));
  push('letters', '时光信箱', letterEntries, '未到开启日期的收件正文不会出现在导出里。');
  const periodMarks = [];
  if (selected.has('periods') && periods.registered(scope.user)) {
    const people = [];
    if (scope.user.gender === 'female') people.push({ nickname: scope.user.nickname, mine: true, records: periods.allowed(state, scope, scope.user) });
    const partner = partnerOf(state, scope.user);
    if (partner && partner.gender === 'female' && periods.sharing(partner, scope.user, scope.space)) people.push({ nickname: partner.nickname, mine: false, records: periods.allowed(state, scope, partner) });
    for (const person of people) {
      for (const record of person.records) {
        const isPeriod = kindOf(record) === 'period';
        const end = record.endDate || (isPeriod ? today(deps.clock.now()) : record.startDate);
        if (range && (end < range.startDate || record.startDate > range.endDate)) continue;
        const startDate = range && record.startDate < range.startDate ? range.startDate : record.startDate;
        const endDate = range && end > range.endDate ? range.endDate : end;
        periodMarks.push({ ...record, startDate, endDate, recordedEnd: record.endDate ? endDate : '',
          label: person.nickname + ' · ' + (isPeriod ? '经期' : '排卵记录') });
      }
    }
  }
  if (selected.has('interactions')) {
    for (const item of interactions.received(state, context)) {
      const date = today(item.createdAt);
      if (!includesDate(date)) continue;
      const kind = item.kind === 'miss' ? '想你' : '抱抱';
      diary.add(date, item.createdAt, { title:'收到' + content.authorName(state,item.fromId) + '的' + kind, lines:[], photoIds:[], comments:[] });
    }
  }
  const dates = diary.finish(selected.has('countdowns') ? countdownViews : [],
    selected.has('countdowns') ? spaceView.relationshipStartDate : '', periodMarks);
  const photos = register.list();
  let knownBytes = 0, cloudPhotos = 0;
  for (const photo of photos) { if (photo.encoded) knownBytes += Math.ceil(photo.encoded.length * 3 / 4); else cloudPhotos++; }
  return {
    generatedAt: deps.clock.now(), generatedLabel: today(deps.clock.now()), range,
    cover: {
      names: spaceView.members.map(member => member.nickname),
      startDate: selected.has('countdowns') && includesDate(spaceView.relationshipStartDate) ? spaceView.relationshipStartDate || '' : '',
      title: spaceView.wePage && spaceView.wePage.title || '', caption: spaceView.wePage && spaceView.wePage.caption || '',
      footer: spaceView.wePage && spaceView.wePage.footer || '', coverPhotoId
    },
    dates, sections, photos,
    stats: { days:dates.length, ...Object.fromEntries(sections.map(section => [section.id, section.entries.length])) },
    estimate: { knownBytes, cloudPhotos }
  };
}
module.exports = { assemble, statusLabel };
