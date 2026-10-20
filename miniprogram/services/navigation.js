const { syncDock } = require('./dock-visibility.js');
const tabs = [
  { text: '此刻', path: '/pages/index/index', icon: 'home' },
  { text: '心愿', path: '/pages/wishes/index', icon: 'heart' },
  { text: '回忆', path: '/pages/memories/index', icon: 'album' }
];
function go(platform, url, options = {}) {
  const index=tabs.findIndex(value=>value.path===url);
  if(index>=0){
    const pending=peekDockMove(index),from=pending ? pending.from:dockSelection();
    if(!pending && from!==index)beginDockMove(from,index);
    const move=peekDockMove(index);
    return platform.switchTab({...options,url,fail:error=>{
      const active=peekDockMove(index);
      if(move && active && active.id===move.id)cancelDockMove(from);
      if(options.fail)options.fail(error);
    }});
  }
  return platform.navigateTo({ ...options, url });
}
let dockIndex = 0;
let dockMove = null;
let moveSerial=0;
function dockSelection(index) { if (Number.isInteger(index) && tabs[index]) dockIndex=index;return dockIndex; }
function beginDockMove(from, to) { dockMove={id:++moveSerial,from,to,at:Date.now()};dockSelection(to); }
function peekDockMove(index) {
  if(dockMove && Date.now()-dockMove.at>=5000)dockMove=null;
  return dockMove && dockMove.to===index ? dockMove:null;
}
function takeDockMove(index) {
  const move=peekDockMove(index);if(move)dockMove=null;return move;
}
function cancelDockMove(index) { dockMove=null;dockSelection(index); }
function select(page, index) {
  dockSelection(index);
  const bar=page.getTabBar && page.getTabBar();
  if(bar) {
    if(bar.showSelection)bar.showSelection(index);
    else if(bar.syncSelection)bar.syncSelection(index);
    else bar.setData({selected:index,error:''});
  }
  syncDock(page);
}
function pauseDock(page){const bar=page && page.getTabBar && page.getTabBar();if(bar && bar.hideSelection)bar.hideSelection();}
module.exports = { pauseDock, tabs, go, select, dockSelection, beginDockMove, peekDockMove, takeDockMove, cancelDockMove };
