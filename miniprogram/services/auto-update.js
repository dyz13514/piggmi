// 体验版/正式版新包自动生效：新版本下载完成后不在编辑中途重启，
// 而是等用户下一次回到前台（切后台再打开）时静默应用。
const state = { ready:false, manager:null };
function check(platform) {
  if (!platform || typeof platform.getUpdateManager !== 'function') return null;
  const manager = platform.getUpdateManager();
  state.manager = manager; state.ready = false;
  if (manager.onCheckForUpdate) manager.onCheckForUpdate(() => {});
  manager.onUpdateReady(() => { state.ready = true; });
  manager.onUpdateFailed(() => { state.ready = false; });
  return manager;
}
function syncOnShow() { if (!state.ready || !state.manager) return false; state.ready = false; state.manager.applyUpdate(); return true; }
function ready() { return state.ready; }
module.exports = { check, syncOnShow, ready };
