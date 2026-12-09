const { isValidDate, today, addDays, dateDistance, describeDate } = require('./calendar.js');

const repeatLabels = Object.freeze({ none: '不重复', weekly: '每周', monthly: '每月', yearly: '每年' });

function dateInMonth(monthNumber, preferredDay) {
  const year = Math.floor(monthNumber / 12), month = monthNumber % 12;
  const day = Math.min(preferredDay, new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

function nextOccurrence(record, from) {
  const { targetDate, repeat } = record;
  if (!isValidDate(targetDate) || !isValidDate(from)) return null;
  if (targetDate >= from) return targetDate;
  if (repeat === 'weekly') return addDays(targetDate, Math.ceil(dateDistance(targetDate, from) / 7) * 7);
  if (repeat !== 'monthly' && repeat !== 'yearly') return null;

  const [year, month] = from.split('-').map(Number);
  const [, anchorMonth, anchorDay] = targetDate.split('-').map(Number);
  const monthNumber = year * 12 + (repeat === 'yearly' ? anchorMonth : month) - 1;
  const current = dateInMonth(monthNumber, anchorDay);
  const next = current >= from ? current : dateInMonth(monthNumber + (repeat === 'yearly' ? 12 : 1), anchorDay);
  return isValidDate(next) ? next : null;
}

function scheduleView(record, now) {
  const repeat = record.repeat || 'none';
  const displayDate = nextOccurrence(record, today(now)) || record.targetDate;
  return { repeat, displayDate, ...describeDate(displayDate, now) };
}

function compareUpcoming(left, right) {
  const leftPast = left.days < 0, rightPast = right.days < 0;
  if (leftPast !== rightPast) return leftPast ? 1 : -1;
  return (leftPast ? right.days - left.days : left.days - right.days) ||
    (left._id < right._id ? -1 : left._id > right._id ? 1 : 0);
}

module.exports = { repeatLabels, nextOccurrence, scheduleView, compareUpcoming };
