const KEY = 'piggymi.pending-invite.v1', TTL = 86400000;
function validToken(token) { return typeof token === 'string' && token.trim().length > 0 && token.trim().length <= 100 ? token.trim() : ''; }
function remember(app, platform, token) {
  token = validToken(token); if (!token) return '';
  const pending = { token, savedAt:Date.now() }; app.globalData.pendingInvite = pending;
  try { if (platform.setStorageSync) platform.setStorageSync(KEY,pending); } catch (_) { /* The in-memory invitation still survives page navigation. */ }
  return token;
}
function pending(app, platform) {
  let value = app.globalData.pendingInvite;
  try { if (!value && platform.getStorageSync) value = platform.getStorageSync(KEY); } catch (_) {}
  return value && Number.isFinite(value.savedAt) && Date.now() - value.savedAt < TTL ? validToken(value.token) : '';
}
function clear(app, platform) { delete app.globalData.pendingInvite; try { if (platform.removeStorageSync) platform.removeStorageSync(KEY); else if (platform.setStorageSync) platform.setStorageSync(KEY,null); } catch (_) {} }
function share(invite) { return invite && validToken(invite.token) && invite.expiresAt > Date.now() ? { title:'来加入我们的双人空间', path:`/pages/join/index?token=${encodeURIComponent(invite.token)}`, imageUrl:'/images/pair/pig-small.png' } : {title:'我们的小空间',path:'/pages/index/index',imageUrl:'/images/pair/pig-small.png'}; }
module.exports = { validToken, remember, pending, clear, share };
