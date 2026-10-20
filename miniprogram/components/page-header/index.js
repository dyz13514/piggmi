const { layout } = require('../../services/presentation.js');
const { touch } = require('../../services/feedback.js');
Component({
  behaviors: [require('../../services/motion-behavior.js')], properties: { title: String }, data: { navTop: 48, navHeight: 32 }, lifetimes: { attached() { this.setData(layout(wx)); } }, methods: { onBack() {touch(wx); wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/index/index' }) }); } } });
