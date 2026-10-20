const { loadOverview, refresh, hide } = require('../../services/page-state.js');
const account = require('../../services/account-actions.js');
Page({
  data: { isCloud: false, loading: false, busy: false, error: '', profile: null, space: null, members: [], showTestTools: false, testAccounts: [{ id: 'demo-a', label: '测试账号 A' }, { id: 'demo-b', label: '测试账号 B' }, { id: 'demo-outsider', label: '第三个账号' }] },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApp(); },
  getPlatform() { return wx; },
  onShow() { this.setData({ isCloud: getApp().globalData.dataMode === 'cloud', showTestTools: getApp().globalData.dataMode === 'local' && getApp().globalData.localTestTools === true }); return loadOverview(this); },
  onHide() { hide(this); }, onUnload() { hide(this); },
  onRetry() { return refresh(this); },
  onRelationship() { wx.navigateTo({ url: '/pages/relationship/index' }); },
  onLogout() { return account.logout(this, wx, getApp()); },
  onDeleteAccount() { return account.confirmDeletion(this, wx, getApp()); },
  onSwitchAccount(event) { if (this.data.loading || this.data.busy) return; try { getApp().globalData.session.selectUser(event.currentTarget.dataset.userId); return this.onShow(); } catch (error) { this.setData({ error: error.message }); } }
});
