const { addDays } = require('../domain/calendar.js');
const lunar = require('../data/lunar-festivals.js');
const solar = { '01-01': '元旦', '02-14': '情人节', '03-08': '妇女节', '05-01': '劳动节', '06-01': '儿童节', '10-01': '国庆节', '12-25': '圣诞节' };
// A date label, not a public-holiday or compensatory-work calendar.
function festivalOn(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  return [...new Set([lunar[date], solar[date.slice(5)]].filter(Boolean))].join(' · ');
}
function upcomingFestival(date) {
  for (let days = 1; days <= 3; days++) {
    const label = festivalOn(addDays(date, days));
    if (label) return { label, days };
  }
  return null;
}
module.exports = { festivalOn, upcomingFestival };
