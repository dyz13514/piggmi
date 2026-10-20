const { DomainError } = require('../domain/errors.js');
const { createActions } = require('../domain/actions.js');
function createLocalTransport({ store, session, clock, ids }) {
  const deps = { clock, ids };
  return {
    async call({ action, data = {} }) {
      try {
        const context = { userId: session.currentUserId(), local: true };
        return { ok: true, data: await createActions(store, context, deps).call(action, data) };
      } catch (error) {
        if (error instanceof DomainError) return { ok: false, error: { code: error.code, message: error.message } };
        return { ok: false, error: { code: 'INTERNAL_ERROR', message: '操作未完成，请稍后重试。' } };
      }
    }
  };
}
module.exports = { createLocalTransport };
