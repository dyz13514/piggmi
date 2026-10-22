const { moodFor, recordDate } = require('../domain/daily.js');
const { today } = require('../domain/calendar.js');
const { avatar, pair } = require('./presentation.js');
function clockLabel(timestamp) {
  const date = new Date(timestamp + 8 * 3600000);
  return `${String(date.getUTCHours()).padStart(2,'0')}:${String(date.getUTCMinutes()).padStart(2,'0')}`;
}
function author(record, profile, members) {
  const person = members.find(item => item._id === record.ownerId);
  const own = profile && record.ownerId === profile._id;
  return { avatarSrc: person ? avatar(person) : '', authorName: own ? profile.nickname : (person && profile && profile.partnerAlias) || (person && person.nickname) || record.ownerNickname || '成员', isMine: !!own, tone: own ? 'mine' : 'partner' };
}
function timelineRows(records, profile, members = []) {
  return records.slice().sort((a,b) => b.createdAt-a.createdAt || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0)).map(record => {
    const mood = moodFor(record.mood, record.customMood), backdated = recordDate(record) !== today(record.createdAt);
    return { ...record, liked: !!(profile && (record.likedBy || []).includes(profile._id)), likeCount: (record.likedBy || []).length, ...author(record,profile,members), moodLabel: mood ? mood.label : '', moodSymbol: mood ? mood.symbol : '',
      timelineTime: backdated ? '补记' : clockLabel(record.createdAt), backdated,
      recordedAtLabel: backdated ? `补记于 ${today(record.createdAt).replace(/-/g,'/')} ${clockLabel(record.createdAt)}` : '' };
  });
}
function latestMoods(records) {
  const latest = new Map();
  for (const record of timelineRows(records,null)) if (moodFor(record.mood, record.customMood) && !latest.has(record.ownerId)) latest.set(record.ownerId,{ ownerId:record.ownerId,mood:record.mood,customMood:record.customMood || null });
  return [...latest.values()];
}
function dailyMoodRows(summary, profile, members = []) {
  if (!profile) return [];
  const people = [profile, members.find(item => item._id !== profile._id)];
  return people.map((person,index) => {
    const item = person && (summary && summary.moods || []).find(value => value.ownerId === person._id);
    const mood = item && moodFor(item.mood, item.customMood), unknown = summary && (!Array.isArray(summary.moods) || summary.partial);
    return { key:index===0 ? 'mine' : 'partner', tone:index===0 ? 'mine' : 'partner', ownerId:person ? person._id : '',
      name:index===0 ? profile.nickname : (profile.partnerAlias || (person && person.nickname) || '对方'), avatarSrc:person ? avatar(person) : '',
      mood:mood ? mood.id : '', customMood:item ? item.customMood || null : null, moodLabel:mood ? mood.label : !person ? '等对方加入' : unknown ? '待同步' : '未记录' };
  });
}
function galleryRows(records, profile, members = []) {
  const positions = new Map(), featured = new Set();
  return records.map((record,index) => {
    const month = record.date.slice(0,7), position = positions.get(month) || 0;
    positions.set(month,position+1);
    const cover = record.photos.find(photo => photo._id === record.coverMediaId) || record.photos[0] || null;
    const hero = !!cover && !featured.has(month); if (cover) featured.add(month);
    return { ...record, ...author(record,profile,members), cover, monthLabel:`${month.slice(0,4)}年${month.slice(5,7)}月`,
      monthNumber:month.slice(5,7), yearLabel:month.slice(0,4), dateShort:record.date.slice(5).replace('-','.'),
      showMonth:index===0 || records[index-1].date.slice(0,7)!==month,
      variant:!cover ? 'letter' : hero ? 'featured' : position%2 ? 'tilt-left' : 'tilt-right' };
  });
}
function galleryIdentity(profile,members) {
  if (!profile) return { galleryTitle:'',galleryPeople:[] };
  const value=pair(profile,members);
  return { galleryTitle:value.partner ? `${profile.nickname}和${value.partner.displayName}的回忆手账` : `${profile.nickname}的回忆手账`,
    galleryPeople:[value.headerUser,value.partner].filter(Boolean) };
}
module.exports = { timelineRows, dailyMoodRows, latestMoods, galleryRows, galleryIdentity, clockLabel };
