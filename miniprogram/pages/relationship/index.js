const { selectedTheme } = require('../../services/themes.js');
const { avatar } = require('../../services/presentation.js');
const { share } = require('../../services/invite-state.js');
const { touch } = require('../../services/feedback.js');
const { loadOverview, refresh, runAction, hide } = require('../../services/page-state.js');
Page({
  updateTopics: [],
  data: { isCloud: false, loading: false, busy: false, error: '', profile: null, space: null, members: [], invite: null },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApp(); },
  onShow() { this.setData({ isCloud: getApp().globalData.dataMode === 'cloud' }); return loadOverview(this); },
  onOverviewLoaded(profile,space) {this.setData({members:space ? space.members.map(member=>({...member,avatarSrc:avatar(member)})) : []}); const invite=this.data.invite;if(invite && (!space || space.memberIds.length!==1 || invite.inviterId!==profile._id || invite.spaceId!==space._id || invite.expiresAt<=Date.now())) this.setData({invite:null}); },
  onHide() { hide(this); }, onUnload() { hide(this); },
  onRetry() { return refresh(this); },
  onCreateInvite() { return runAction(this, client => client.call('invite.create'), invite => { touch(wx); this.setData({ invite }); }); },
  onShareAppMessage() { return share(this.data.invite); },
  onCopyInvite() { if (this.data.invite) wx.setClipboardData({ data: this.data.invite.token }); },
  onJoinSpace() { wx.navigateTo({ url: '/pages/join/index' }); },
  onUnbind() {
    if (this.data.busy || this.data.loading) return;
    const run = () => runAction(this, client => client.call('space.unbind'), () => {
      touch(wx);
      if (wx.showToast) wx.showToast({ title: '已解除配对', icon: 'success' });
      this.setData({ invite: null });
      return loadOverview(this,{force:true});
    });
    if (wx.showModal) return wx.showModal({ title:'解除配对', content:'解除后你们将看不到对方的记录，两边已保存的内容都会保留。', confirmText:'解除配对', confirmColor: selectedTheme(wx).colors.accentInk, success:res => { if (res.confirm) run(); } });
    return run();
  },
  onGoHome() { wx.switchTab({ url: '/pages/index/index' }); }
});
