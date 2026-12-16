const { repeatLabels } = require('../domain/countdown-schedule.js');

const repeatValues = Object.keys(repeatLabels);
const repeatOptions = Object.values(repeatLabels);
const remindOptions = Array.from({ length: 31 }, (_, days) => days ? `提前 ${days} 天及当天` : '仅当天');

function reminderState(record = {}) {
  const repeatIndex = Math.max(0, repeatValues.indexOf(record.repeat));
  const remindIndex = Number.isInteger(record.remindDays) && remindOptions[record.remindDays] ? record.remindDays : 0;
  return { repeat: repeatValues[repeatIndex], repeatIndex, remindDays: remindIndex, remindIndex };
}

function changeReminder(state, field, value) {
  const index = Number(value);
  if (field === 'repeat' && repeatValues[index]) return reminderState({ ...state, repeat: repeatValues[index] });
  if (field === 'remindDays' && remindOptions[index]) return reminderState({ ...state, remindDays: index });
  return state;
}

module.exports = { repeatOptions, remindOptions, reminderState, changeReminder };
