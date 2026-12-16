const { selectedTheme } = require('./themes.js');
const { clearScope, hide } = require('./page-state.js');
const invites = require('./invite-state.js');
function logout(page, platform, app, pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [page]) {
  if (page.data.busy || page.data.loading) return;
  try {
    const state=app.globalData,userId=state.session.currentUserId();
    app.globalData.logout();
    // Weather preferences and cached readings are local to the signed-in user.
    if(userId) {
      const key=`piggymi.weather.v1:${state.env || state.dataMode}:${userId}`;
      try { if(platform.removeStorageSync)platform.removeStorageSync(key);else platform.setStorageSync(key,{mode:'off',result:null}); } catch(_) {}
    }
    app.globalData.needsScopeCheck = true;
    app.globalData._scopeCheck = null;
    invites.clear(app, platform);
    for (const visiblePage of new Set([...pages, page])) {
      hide(visiblePage); clearScope(visiblePage);
      visiblePage.draftUser = null; visiblePage.draftUserId = null;
      visiblePage._mediaRetries = null;
    }
    platform.reLaunch({ url: '/pages/welcome/index', fail: () => page.setData({ error: '已退出登录，请重新打开小程序。' }) });
  } catch (error) { page.setData({ error: error.message || '退出登录未完成，请重试。' }); }
}
async function deleteAccount(page, platform, app, pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [page]) {
  if (page.data.busy || page.data.loading) return;
  page.setData({busy:true, error:''});
  try {
    const result = await app.globalData.client.call('profile.delete', { confirm: true });
    if (!result || result.ok !== true) {
      const error = result && result.error ? result.error : { message: '注销未完成，请重试。' };
      throw Object.assign(Error(error.message), { code: error.code });
    }
  } catch (error) {
    if (page._visible !== false) page.setData({busy:false, error:error.message || '注销未完成，请重试。'});
    return;
  }
  // The account no longer exists; finish like logout (login state, caches, page stack).
  page.setData({busy:false});
  logout(page, platform, app, pages);
}
function confirmDeletion(page,platform,app) {
  if(page.data.busy || page.data.loading)return;
  if(!platform.showModal) {page.setData({error:'无法打开注销确认，请在微信中重试。'});return;}
  const session=app.globalData.session,userId=session.currentUserId(),version=session.version ? session.version() : 0;
  return new Promise(resolve=>platform.showModal({
    title:'注销账号',content:'注销将永久删除你的账号和自己的内容，对方的账号和内容会保留。输入「注销」确认。',
    editable:true,placeholderText:'注销',confirmText:'永久注销',confirmColor: selectedTheme(platform).colors.accentInk,
    success(result) {
      if(!result.confirm || typeof result.content!=='string' || result.content.trim()!=='注销') {resolve();return;}
      if(page._visible===false || session.currentUserId()!==userId || (session.version ? session.version() : 0)!==version) {resolve();return;}
      resolve(deleteAccount(page,platform,app));
    },fail(){page.setData({error:'注销确认未打开，请重试。'});resolve();}
  }));
}
module.exports = { logout, deleteAccount, confirmDeletion };
