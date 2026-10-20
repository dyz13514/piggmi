// Each overlay owns its own lock. A page refresh cannot release another overlay.
const locks=new WeakMap();
function dockHidden(page) {return !!(page && locks.get(page) && locks.get(page).size);}
function syncDock(page) {
  if(!page)return;
  const hidden=dockHidden(page),bar=page.getTabBar && page.getTabBar();
  if(bar && bar.setData && (!bar.data || bar.data.hidden!==hidden))bar.setData({hidden});
  return hidden;
}
function setDockHidden(page,owner,hidden) {
  if(!page)return;
  let set=locks.get(page);if(!set){set=new Set();locks.set(page,set);}
  if(hidden)set.add(owner);else set.delete(owner);
  return syncDock(page);
}
function setOverlayDock(component,hidden,page) {
  if(hidden && !component._dockPage){const pages=typeof getCurrentPages==='function' ? getCurrentPages() : [];component._dockPage=page || pages[pages.length-1];}
  if(component._dockPage)setDockHidden(component._dockPage,component,hidden);
}
module.exports={dockHidden,syncDock,setDockHidden,setOverlayDock};
