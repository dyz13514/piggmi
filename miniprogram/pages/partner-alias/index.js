const { touch } = require('../../services/feedback.js');
const { loadOverview, refresh, runAction, hide } = require('../../services/page-state.js');
Page({
  data: { loading: false, busy: false, error: '', profile: null, space: null, members: [], alias: '', partnerName: '' },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApp(); },
  onShow() { this.setData({ partnerName: '' }); return loadOverview(this); },
  onHide() { hide(this); }, onUnload() { hide(this); },
  onOverviewLoaded(profile, space) { const partner = space && space.members.find(value => value._id !== profile._id); if (this.draftUserId !== profile._id) { this.draftUserId = profile._id; this.setData({ alias: profile.partnerAlias }); } this.setData({ partnerName: partner ? partner.nickname : '' }); },
  onInput(event) { this.setData({ alias: event.detail.value }); },
  onRetry() { return refresh(this); },
  onSave() { if (this.data.partnerName) return runAction(this, client => client.call('profile.alias', { alias: this.data.alias }), () => {touch(wx);wx.navigateBack({ delta: 1 });}); }
});
