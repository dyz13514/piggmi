const { selectedTheme } = require('./themes.js');
const { categoryLabel } = require('../domain/wish-categories.js');
function requestId() { return `request-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`; }
function confirmation(platform, title, content) {
  return new Promise(resolve => {
    if (!platform.showModal) { resolve(false); return; }
    platform.showModal({ title, content, confirmText: '确认', confirmColor: selectedTheme(platform).colors.accentInk, cancelText: '取消', success: result => resolve(result.confirm === true), fail: () => resolve(false) });
  });
}
const statusLabels = { wanted: '想做', preparing: '准备中', fulfilled: '已实现' };
function wishView(value) { return { ...value, category: value.category || 'other', categoryLabel: categoryLabel(value.category), statusLabel: statusLabels[value.status], kindLabel: value.kind === 'remembered' ? '记住你说过' : '我的愿望', visibilityLabel: value.visibility === 'private' ? '仅自己可见' : '共同可见' }; }
module.exports = { requestId, confirmation, wishView };
