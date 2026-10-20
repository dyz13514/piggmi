const { today } = require('../domain/calendar.js');
const weekday = date => ['日','一','二','三','四','五','六'][new Date(`${date}T00:00:00Z`).getUTCDay()] || '';
function editorMeta(now) { const date = today(now); return { editorToday: date, editorWeekday: weekday(date) }; }
module.exports = { editorMeta, weekday };
