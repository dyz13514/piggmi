const invites = require('../../services/invite-state.js');
const { touch } = require('../../services/feedback.js');
const { loadOverview, refresh, runAction, hide, current, resultData } = require('../../services/page-state.js');
Page({
  data: { isCloud: false, loading: false, busy: false, error: '', profile: null, space: null, members: [], token: '', preview: null, previewToken: '' },
  getPlatform() { return wx; },
  onLoad(options = {}) { if (options.token) this.setData({token:invites.remember(getApp(),wx,options.token)}); },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApp(); },
  onShow() { const token = invites.pending(getApp(),wx) || this.data.token; this.setData({ token, isCloud: getApp().globalData.dataMode === 'cloud', preview: null, previewToken: '' }); return loadOverview(this); },
  async onOverviewLoaded(profile, space, ticket) {
    const token = this.data.token.trim(); if (!token) return;
    const preview = resultData(await ticket.state.client.call('invite.preview',{token}));
    if (current(this,ticket) && this.data.token.trim() === token) this.setData({preview,previewToken:token});
  },
  onHide() { hide(this); }, onUnload() { hide(this); },
  onRetry() { return refresh(this); },
  onTokenInput(event) { invites.clear(getApp(),wx); this.setData({ token: event.detail.value, preview: null, previewToken: '' }); },
  onPreviewInvite() {
    const token = this.data.token.trim();
    invites.remember(getApp(),wx,token);
    return runAction(this, client => client.call('invite.preview', { token }), preview => {
      if (this.data.token.trim() === token) this.setData({ preview, previewToken: token });
    });
  },
  onCancelInvite() { invites.clear(getApp(),wx); this.setData({token:'',preview:null,previewToken:''}); wx.switchTab({url:'/pages/index/index'}); },
  onEnterSpace() { const client=getApp().globalData.client;if(client.invalidate)client.invalidate();invites.clear(getApp(),wx);wx.switchTab({url:'/pages/index/index'}); },
  onConfirmJoin() {
    const token = this.data.token.trim();
    if (!token) { this.setData({ error: '请填写对方的邀请码。' }); return; }
    const status = this.data.preview && this.data.previewToken === token ? this.data.preview.status : null;
    if(status && !['ready','joined'].includes(status)) {this.setData({error:this.data.preview.reason || '这条邀请已无法使用，请向对方获取新的邀请码。'});return;}
    return runAction(this, client => client.call('invite.accept', { token }), () => {
      invites.clear(getApp(),wx); touch(wx);
      if (wx.showToast) wx.showToast({ title: '配对成功', icon: 'success' });
      wx.switchTab({ url: '/pages/index/index' });
    });
  }
});
