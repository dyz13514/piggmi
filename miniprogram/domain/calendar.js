const { DomainError } = require('./errors.js');
const DAY = 86400000;
function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1900 || year > 2100) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
function today(now) {
  if (!Number.isFinite(now)) throw new DomainError('INVALID_INPUT', '无法读取当前日期。');
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}
const dateStamp = date => Date.parse(date + 'T00:00:00Z');
function addDays(date, days) {
  if (!isValidDate(date)) return null;
  const shifted = new Date(dateStamp(date) + days * DAY).toISOString().slice(0, 10);
  return isValidDate(shifted) ? shifted : null;
}
function dateDistance(from, to) { return (dateStamp(to) - dateStamp(from)) / DAY; }
function describeDate(targetDate, now) {
  if (!isValidDate(targetDate)) throw new DomainError('INVALID_INPUT', '请选择有效日期（1900—2100 年）。');
  const days = dateDistance(today(now), targetDate);
  return { days, label: days === 0 ? '就是今天' : days > 0 ? `还有 ${days} 天` : `已过去 ${-days} 天` };
}
module.exports = { isValidDate, today, describeDate, addDays, dateDistance };
