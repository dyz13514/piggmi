const {repeatLabels}=require('../domain/countdown-schedule.js');
const { isAvatarKind } = require('../domain/avatars.js');
const { DomainError } = require('../domain/errors.js');
const { isValidDate } = require('../domain/calendar.js');
const { moodFor } = require('../domain/daily.js');
const { categoryValues } = require('../domain/wish-categories.js');
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const empty = () => ({ users: [], spaces: [], invitations: [] });
const id = value => typeof value === 'string' && value.trim().length > 0;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const limited = (value, max, required = false) => typeof value === 'string' && (!required || value.trim().length > 0) && Array.from(value).length <= max;
const contentRecord = value => object(value) && id(value._id) && id(value.spaceId) && id(value.ownerId) && limited(value.requestId, 100, true) && Number.isFinite(value.createdAt) && Number.isFinite(value.updatedAt) && (value.deletedAt === null || Number.isFinite(value.deletedAt));
const photoIds = value => Array.isArray(value) && value.length <= 9 && value.every(id) && new Set(value).size === value.length;
const commentEntry = value => object(value) && id(value._id) && id(value.ownerId) && limited(value.text, 200, true) && Number.isFinite(value.createdAt);
const validLikes = value => value === undefined || (Array.isArray(value) && value.every(id) && new Set(value).size === value.length);
const journalRecord = value => contentRecord(value) && validLikes(value.likedBy) && validLocation(value.location) && limited(value.text, 2000) && photoIds(value.mediaIds) && (value.text.trim().length > 0 || value.mediaIds.length > 0 || !!moodFor(value.mood, value.customMood) || (limited(value.activity, 40) && value.activity.trim().length > 0)) && (value.checkin === undefined || typeof value.checkin === 'boolean') && (value.comments === undefined || (Array.isArray(value.comments) && value.comments.length <= 200 && value.comments.every(commentEntry)));
function validLocation(value){try{require('../domain/record-location.js').location(value);return true;}catch(_){return false;}}
function validPredictionAdjustment(v){return v===undefined || (object(v) && limited(v.basis,4000,true) && isValidDate(v.startDate) && isValidDate(v.endDate) && v.endDate>=v.startDate && (v.ovulationDate===null || isValidDate(v.ovulationDate)));}
function validPeriodSettings(value){return value===undefined || (object(value) && typeof value.enabled==='boolean' && validPredictionAdjustment(value.predictionAdjustment) && (value.ovulationLeadDays===undefined || value.ovulationLeadDays===null || (Number.isInteger(value.ovulationLeadDays) && value.ovulationLeadDays>=1 && value.ovulationLeadDays<=365)) && ['cycleDays','periodDays'].every(k=>value[k]===null || (Number.isInteger(value[k]) && value[k]>=1 && value[k]<=365)) && (value.partnerId===null || id(value.partnerId)) && (value.relationId===null || id(value.relationId)));}
function validWeatherShare(value) {
  if(value===undefined)return true;
  if(!object(value) || value.enabled!==true || !id(value.partnerId) || !limited(value.version,128,true))return false;
  const reading=value.snapshot;
  return reading===null || (object(reading) && Object.keys(reading).every(key=>['temperature','weatherCode','isDay','observedAt','fetchedAt','location'].includes(key)) && Number.isFinite(reading.temperature) && Math.abs(reading.temperature)<=100 && Number.isInteger(reading.weatherCode) && typeof reading.isDay==='boolean' && Number.isFinite(reading.observedAt) && Number.isFinite(reading.fetchedAt) && limited(reading.location,80,true));
}
function upgrade(state) {
  if (object(state)) for (const key of ['wishes', 'countdowns', 'moments', 'memories', 'media', 'interactions','habits','checkins','letters','periods']) if (!Object.prototype.hasOwnProperty.call(state, key)) state[key] = [];
  if (object(state) && Array.isArray(state.users)) for (const user of state.users) if (object(user)) {
    for (const [key, value] of Object.entries({ avatarKind: user._id === 'demo-b' ? 'rabbit' : 'pig', avatarPath: '', partnerAlias: '', pairSpaceId: null })) if (!Object.prototype.hasOwnProperty.call(user, key)) user[key] = value;
  }
  return state;
}
function validate(state) {
  const valid = object(state) && ['users', 'spaces', 'invitations'].every(key => Array.isArray(state[key])) &&
    state.users.every(user => object(user) && id(user._id) && id(user.nickname) && (user.spaceId === null || id(user.spaceId)) && (user.pairSpaceId === undefined || user.pairSpaceId === null || id(user.pairSpaceId)) && isAvatarKind(user.avatarKind) && limited(user.avatarPath, 1000) && limited(user.partnerAlias, 20) && (user.gender===undefined || ['', 'male', 'female'].includes(user.gender)) && validPeriodSettings(user.periodSettings) && validWeatherShare(user.weatherShare) && (user.weatherSharingPreference===undefined || typeof user.weatherSharingPreference==='boolean') && (user.onboardingComplete === undefined || typeof user.onboardingComplete === 'boolean')) &&
    state.spaces.every(space => object(space) && id(space._id) && Array.isArray(space.memberIds) && space.memberIds.length >= 1 && space.memberIds.length <= 2 && space.memberIds.every(id) && new Set(space.memberIds).size === space.memberIds.length && Number.isFinite(space.createdAt)) &&
    state.invitations.every(invite => object(invite) && id(invite._id) && id(invite.token) && id(invite.spaceId) && id(invite.inviterId) && Number.isFinite(invite.expiresAt) && ['active', 'revoked', 'accepted'].includes(invite.status) && (invite.status === 'accepted' ? id(invite.acceptedBy) : invite.acceptedBy === null)) &&
    Array.isArray(state.wishes) && state.wishes.every(value => contentRecord(value) && limited(value.title, 80, true) && limited(value.note, 1000) && ['mine', 'remembered'].includes(value.kind) && (value.mediaIds===undefined || (photoIds(value.mediaIds) && value.mediaIds.length<=3)) && (value.category === undefined || categoryValues.includes(value.category)) && ['shared', 'private'].includes(value.visibility) && ['wanted', 'preparing', 'fulfilled'].includes(value.status)) &&
    Array.isArray(state.countdowns) && state.countdowns.every(value => contentRecord(value) && limited(value.title, 40, true) && limited(value.note, 500) && isValidDate(value.targetDate) && typeof value.featured === 'boolean' && (value.repeat === undefined || (typeof value.repeat === 'string' && Object.prototype.hasOwnProperty.call(repeatLabels, value.repeat))) && (value.plan===undefined || (Array.isArray(value.plan) && value.plan.every(i=>object(i) && id(i._id) && id(i.ownerId) && limited(i.title,80) && typeof i.done==='boolean' && id(i.updatedBy) && Number.isFinite(i.updatedAt) && (i.deletedAt===null || Number.isFinite(i.deletedAt)))))) &&
    new Set(state.countdowns.filter(value => value.featured && value.deletedAt === null).map(value => value.spaceId)).size === state.countdowns.filter(value => value.featured && value.deletedAt === null).length &&
    Array.isArray(state.moments) && state.moments.every(value => journalRecord(value) && (value.mood === undefined || value.mood === '' || !!moodFor(value.mood, value.customMood)) && (value.activity === undefined || limited(value.activity, 40)) && (value.recordDate === undefined || isValidDate(value.recordDate))) &&
    Array.isArray(state.memories) && state.memories.every(value => journalRecord(value) && limited(value.title, 80, true) && isValidDate(value.date) && (value.sourceMomentId === null || id(value.sourceMomentId)) && (value.coverMediaId === undefined || value.coverMediaId === '' || value.mediaIds.includes(value.coverMediaId))) &&
    Array.isArray(state.interactions) && state.interactions.every(value => object(value) && id(value._id) && id(value.spaceId) && id(value.fromId) && id(value.toId) && value.fromId !== value.toId && ['miss', 'hug'].includes(value.kind) && limited(value.requestId, 100, true) && Number.isFinite(value.createdAt) && (value.readAt === null || Number.isFinite(value.readAt))) &&
    Array.isArray(state.periods) && state.periods.every(v=>contentRecord(v) && (v.kind===undefined || ['period','ovulation'].includes(v.kind)) && isValidDate(v.startDate) && (v.endDate===null || (isValidDate(v.endDate) && v.endDate>=v.startDate)) && limited(v.note,160) && (v.relationId===null || id(v.relationId)) && (v.sharedWithId===null || id(v.sharedWithId))) &&
    Array.isArray(state.letters) && state.letters.every(v=>contentRecord(v) && limited(v.title,40,true) && limited(v.text,2000) && photoIds(v.mediaIds) && v.mediaIds.length<=3 && isValidDate(v.openDate) && ['draft','sent'].includes(v.status) && (v.status!=='sent' || (id(v.recipientId) && id(v.relationId)))) &&
    Array.isArray(state.media) && state.media.every(value => object(value) && id(value._id) && id(value.spaceId) && id(value.ownerId) && limited(value.path, 1000, true) && Number.isFinite(value.createdAt) && (value.kind!=='letter' || (limited(value.encoded,220000,true) && value.status==='ready'))) &&
    Array.isArray(state.habits) && state.habits.every(value=>contentRecord(value) && limited(value.title,24,true) && (value.archivedAt===null || Number.isFinite(value.archivedAt))) &&
    Array.isArray(state.checkins) && state.checkins.every(value=>contentRecord(value) && id(value.habitId) && limited(value.habitTitle,24,true) && isValidDate(value.date) && typeof value.completed==='boolean') &&
    new Set(state.checkins.map(value=>JSON.stringify([value.ownerId,value.habitId,value.date]))).size===state.checkins.length &&
    [...state.moments, ...state.memories].every(record => record.mediaIds.every(key => state.media.some(value => value._id === key && value.spaceId === record.spaceId))) &&
    new Set(state.memories.filter(value => value.deletedAt === null && value.sourceMomentId).map(value => `${value.spaceId}/${value.sourceMomentId}`)).size === state.memories.filter(value => value.deletedAt === null && value.sourceMomentId).length;
  if (!valid) {
    throw new DomainError('STORAGE_CORRUPT', '本地数据格式异常，请保留数据并联系开发者。');
  }
}
function createStore({ read, write }) {
  let state;
  try { const value = read(); state = upgrade(clone(value == null ? empty() : value)); }
  catch (error) { throw new DomainError('STORAGE_CORRUPT', '暂时无法读取本地数据。'); }
  validate(state);
  let queue = Promise.resolve();
  return {
    read: () => clone(state),
    transaction(mutator) {
      const execute = async () => {
        const draft = clone(state);
        const result = clone(await mutator(draft));
        validate(draft);
        const next = clone(draft);
        try { await write(clone(next)); }
        catch (error) { throw new DomainError('STORAGE_WRITE_FAILED', '保存失败，请检查本地存储后重试。'); }
        state = next;
        return result;
      };
      const result = queue.then(execute);
      queue = result.catch(() => {});
      return result;
    }
  };
}
function createMemoryStore(seed = empty()) {
  let saved = clone(seed);
  return createStore({ read: () => saved, write: next => { saved = next; } });
}
module.exports = { createStore, createMemoryStore };
