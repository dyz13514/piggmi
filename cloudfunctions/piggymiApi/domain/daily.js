const moods = [
  { id: 'happy', label: '开心', symbol: '☺' },
  { id: 'calm', label: '平静', symbol: '😌' },
  { id: 'miss', label: '想你', symbol: '♡' },
  { id: 'tired', label: '疲惫', symbol: '☾' },
  { id: 'sad', label: '难过', symbol: '☂' },
  { id: 'restless', label: '烦躁', symbol: '﹏' }
];
const activities = ['吃了好吃的', '散步', '学习', '工作', '运动', '一起聊天'];
const { DomainError } = require('./errors.js');
function customMood(value) {
  const fail = () => { throw new DomainError('INVALID_INPUT', '请输入表情，或画一张脸；心情名称最多 12 个字。'); };
  if (!value || typeof value !== 'object' || Array.isArray(value) || !['emoji', 'drawing'].includes(value.type)) return fail();
  const label = typeof value.label === 'string' ? value.label.trim() : '';
  if (Array.from(label).length > 12) return fail();
  if (value.type === 'emoji') {
    if (typeof value.emoji !== 'string') return fail();
    const emoji = value.emoji.trim();
    // Keep composed keyboard emoji (skin tones, flags and family sequences) intact.
    if (!emoji || Array.from(emoji).length > 24 || /[\s\u0000-\u001f\u007f]/.test(emoji)) return fail();
    return { type: 'emoji', emoji, label: label || '自定义心情' };
  }
  if (!Array.isArray(value.strokes) || !value.strokes.length) return fail();
  const strokes = value.strokes.map(stroke => {
    if (!Array.isArray(stroke) || !stroke.length) return fail();
    return stroke.map(point => {
      if (!Array.isArray(point) || point.length !== 2 || !point.every(n => Number.isFinite(n) && n >= 0 && n <= 100) || Math.hypot(point[0] - 50, point[1] - 50) > 49) return fail();
      return point.map(n => Math.round(n * 10) / 10);
    });
  });
  return { type: 'drawing', strokes, label: label || '画的心情' };
}
function moodFor(id, custom) {
  if (id !== 'custom') return moods.find(value => value.id === id);
  try { const value = customMood(custom); return { id: 'custom', label: value.label, symbol: value.type === 'emoji' ? value.emoji : '☺' }; }
  catch (_) { return undefined; }
}
const recordDate = record => record.recordDate || record.date || require('./calendar.js').today(record.createdAt);
module.exports = { moods, activities, moodFor, recordDate, customMood };
