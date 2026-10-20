const { DomainError } = require('../domain/errors.js');
const USER_IDS = ['demo-a', 'demo-b', 'demo-outsider'];
function createLocalSession({ read, write, enabled = true }) {
  let userId = read() || 'demo-a';
  if (!USER_IDS.includes(userId)) throw new DomainError('STORAGE_CORRUPT', '测试账号数据异常，请联系开发者。');
  return {
    currentUserId: () => userId,
    selectUser(next) {
      if (!enabled) throw new DomainError('TEST_TOOLS_DISABLED', '当前版本未开放测试账号切换。');
      if (!USER_IDS.includes(next)) throw new DomainError('INVALID_INPUT', '请选择有效的测试账号。');
      try { write(next); }
      catch (error) { throw new DomainError('STORAGE_WRITE_FAILED', '切换账号未保存，请重试。'); }
      userId = next;
    }
  };
}
module.exports = { createLocalSession, USER_IDS };
