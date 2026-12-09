const { DomainError } = require('./errors.js');
const marks = [
  { emoji: '😊', label: '很棒' },
  { emoji: '💪', label: '坚持' },
  { emoji: '🌱', label: '慢慢来' },
  { emoji: '🥳', label: '做到了' },
  { emoji: '😌', label: '轻松' },
  { emoji: '🥱', label: '有点累' }
];
function customMark(value) {
  if (typeof value !== 'string') throw new DomainError('INVALID_INPUT', '请输入表情，最多 24 个字符。');
  const emoji = value.trim();
  // Preserve complete keyboard emoji, including skin tones and joined family sequences.
  if (Array.from(emoji).length > 24 || /[\s\u0000-\u001f\u007f]/.test(emoji)) throw new DomainError('INVALID_INPUT', '请输入表情，最多 24 个字符，不能包含空格或换行。');
  return emoji;
}
module.exports = { marks, customMark };
