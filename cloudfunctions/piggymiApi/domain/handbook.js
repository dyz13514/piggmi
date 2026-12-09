const { today, dateDistance, isValidDate, addDays } = require('./calendar.js');
const { nextOccurrence } = require('./countdown-schedule.js');
const { DomainError } = require('./errors.js');

const parts = [
  ['moments', '日常', true], ['memories', '回忆', true], ['checkins', '习惯打卡', true],
  ['countdowns', '倒计时与纪念日', true], ['periods', '经期与排卵记录', false],
  ['wishes', '共同心愿', false], ['private-wishes', '我的私密心愿', false],
  ['meetings', '见面计划', false], ['letters', '时光信箱', false], ['interactions', '想你与抱抱', false]
].map(([key, label, checked]) => ({ key, label, checked }));

function selection(keys = parts.filter(part => part.checked).map(part => part.key)) {
  if (!Array.isArray(keys) || !keys.length || keys.some(key => !parts.some(part => part.key === key))) {
    throw new DomainError('INVALID_INPUT', '请至少选择一项有效的手账内容。');
  }
  return new Set(keys);
}

function dateRange(value) {
  if (value === undefined) return null;
  const { startDate, endDate } = value || {};
  if (!isValidDate(startDate) || !isValidDate(endDate) || startDate > endDate) {
    throw new DomainError('INVALID_INPUT', '请选择有效的开始和结束日期，结束日期须在开始当天或之后。');
  }
  return { startDate, endDate };
}

function inRange(range, date) {
  return !range || (date >= range.startDate && date <= range.endDate);
}

function rangeLabel(range) {
  if (!range) return '全部日期';
  return range.startDate === range.endDate ? range.startDate : `${range.startDate} 至 ${range.endDate}`;
}

function timeline(range) {
  const days = new Map();
  function day(date) {
    if (!days.has(date)) days.set(date, { date, entries: [], tags: [] });
    return days.get(date);
  }
  function add(date, stamp, entry) {
    const timed = Number.isFinite(stamp) && today(stamp) === date;
    const time = timed ? new Date(stamp + 8 * 3600000).toISOString().slice(11, 16) : '';
    day(date).entries.push({ ...entry, title: [time, entry.title].filter(Boolean).join(' · '), stamp: timed ? stamp : Infinity });
  }
  function finish(countdowns, startDate, periods) {
    const addOccurrences = record => {
      if (!range) { day(record.targetDate); return; }
      let date = nextOccurrence(record, range.startDate);
      while (date && date <= range.endDate) {
        day(date);
        const nextDay = addDays(date, 1);
        date = nextDay && nextOccurrence(record, nextDay);
      }
    };
    if (startDate) addOccurrences({ targetDate: startDate, repeat: 'yearly' });
    for (const record of countdowns) addOccurrences(record);
    for (const record of periods) day(record.startDate);
    return [...days.values()].sort((a,b) => a.date.localeCompare(b.date)).map(({date, entries, tags}) => {
      if (startDate && nextOccurrence({targetDate:startDate, repeat:'yearly'}, date) === date) tags.push('在一起纪念日');
      for (const item of countdowns) {
        const target = nextOccurrence(item, date);
        if (!target || !inRange(range, target)) continue;
        const remaining = dateDistance(date, target);
        if (!remaining) tags.push(item.title);
        else if (remaining <= item.remindDays) tags.push(item.title + '还有 ' + remaining + ' 天');
        if (!remaining && item.note) entries.push({title:item.title, lines:[item.note], comments:[], photoIds:[], stamp:Infinity});
      }
      for (const period of periods) {
        if (date >= period.startDate && date <= (period.endDate || period.startDate)) {
          tags.push(period.label);
          if (date === period.startDate) {
            const range = period.recordedEnd && period.recordedEnd !== date ? date + ' 至 ' + period.recordedEnd : '';
            const lines = [range, period.note].filter(Boolean);
            if (lines.length) entries.push({title:period.label, lines, comments:[], photoIds:[], stamp:Infinity});
          }
        }
      }
      entries.sort((a,b) => a.stamp - b.stamp);
      return {id:date, heading:date, tags, entries};
    });
  }
  return {add, finish};
}
module.exports = { parts, selection, dateRange, inRange, rangeLabel, timeline };
