const { touch } = require('../services/feedback.js');
const { dockHidden } = require('../services/dock-visibility.js');
const { tabs, go, dockSelection, beginDockMove, peekDockMove, takeDockMove, cancelDockMove } = require('../services/navigation.js');
Component({
  behaviors: [require('../services/motion-behavior.js')],
  data: { hidden:false, ready:false, selected:0, visualIndex:0, travel:false, switching:false, pressed:false, lightX:50, error:'', tabs },
  lifetimes: {
    attached() {
      this._dockVisible=false;
      const pages=typeof getCurrentPages==='function' ? getCurrentPages() : [];
      this.setData({hidden:dockHidden(pages[pages.length-1])});
      this.syncSelection(dockSelection());
      const activate=()=>{
        const visiblePages=typeof getCurrentPages==='function' ? getCurrentPages():[],page=visiblePages[visiblePages.length-1];
        if(page && page.getTabBar && page.getTabBar()===this)this.showSelection(dockSelection());
      };
      if(typeof wx.nextTick==='function')wx.nextTick(activate);
    },
    detached() {this.stopMove();}
  },
  pageLifetimes: {
    show() { this._dockVisible=true;this.syncFromPage(); },
    hide() { this._dockVisible=false;this.stopMove();this.setData({travel:false,switching:false,pressed:false,lightX:50}); }
  },
  methods: {
    showSelection(index) {this._dockVisible=true;this.syncSelection(index);},
    hideSelection() {this._dockVisible=false;this.stopMove();this.setData({travel:false,switching:false,pressed:false,lightX:50});},
    syncFromPage() {
      const pages=typeof getCurrentPages==='function' ? getCurrentPages() : [], page=pages[pages.length-1];
      const route=page && page.route ? '/'+page.route.replace(/^\//,'') : '';
      const index=tabs.findIndex(tab=>tab.path===route);
      this.setData({hidden:dockHidden(page)});
      this.syncSelection(index<0 ? dockSelection() : index);
    },
    stopMove() {this._moveEpoch=(this._moveEpoch || 0)+1;if(this._moveTimer)clearTimeout(this._moveTimer);this._moveTimer=null;this._stagedMove=null;},
    syncSelection(index) {
      if(!tabs[index])return;
      const move=peekDockMove(index);dockSelection(index);
      if(move && move.from!==index && this._playedMove!==move.id){
        if(this._stagedMove===move.id && this._moveTimer)return;
        this.stopMove();this._stagedMove=move.id;const epoch=this._moveEpoch;
        // Mount at the previous slot. Consume the move only once this bar is visible.
        this.setData({ready:true,selected:index,visualIndex:move.from,travel:false,switching:false,error:''},()=>{
          if(!this._dockVisible || this._moveEpoch!==epoch)return;
          const staged=move.id;
          const paint=()=>{
            if(!this._dockVisible || this._stagedMove!==staged || this._moveEpoch!==epoch)return;
            this._moveTimer=setTimeout(()=>{
              this._moveTimer=null;
              if(!this._dockVisible || this._stagedMove!==staged || this._moveEpoch!==epoch)return;
              const pending=peekDockMove(index);
              if(!pending || pending.id!==staged){this.setData({visualIndex:index,travel:false});return;}
              takeDockMove(index);this._playedMove=staged;this._stagedMove=null;
              this.setData({visualIndex:index,travel:!this.data.hidden && this.data.motionClass!=='motion-off'});
            },32);
          };
          if(typeof wx.nextTick==='function')wx.nextTick(paint);else paint();
        });return;
      }
      if(this._moveTimer && this.data.selected===index)return;
      if(this.data.ready && this.data.selected===index && this.data.visualIndex===index)return;
      this.stopMove();this.setData({ready:true,selected:index,visualIndex:index,travel:false,switching:false,error:''});
    },
    onTabPress(event) {
      if (this.data.switching || this.data.motionClass==='motion-off') return;
      const index = Number(event.currentTarget.dataset.index);
      const pointer = event.touches && event.touches[0];
      const info = wx.getWindowInfo ? wx.getWindowInfo() : null;
      let lightX = index < this.data.visualIndex ? 18 : index > this.data.visualIndex ? 82 : 50;
      if (pointer && info && index === this.data.visualIndex) {
        const width = info.windowWidth, start = width * 60 / 750, slot = (width - 2 * start) / tabs.length;
        if (slot > 0 && Number.isFinite(pointer.clientX)) {
          lightX = Math.round(Math.max(0, Math.min(100, (pointer.clientX - start - slot * index) / slot * 100)));
        }
      }
      this.setData({ pressed:true, lightX });
    },
    onTabRelease() { if (this.data.pressed) this.setData({ pressed:false, lightX:50 }); },
    onSelect(event) {
      const index = Number(event.currentTarget.dataset.index);
      if (!tabs[index] || index === this.data.selected || this.data.switching) return;
      const previous=this.data.selected;
      touch(wx);beginDockMove(previous,index);this.setData({switching:true,error:''});
      // The destination plays one animation from the previous tab, without replaying initialization.
      go(wx,tabs[index].path,{
        fail:()=>{cancelDockMove(previous);this.stopMove();this.setData({selected:previous,visualIndex:previous,travel:false,error:'切换失败，请再试一次。'});},
        complete:()=>this.setData({switching:false})
      });
    }
  }
});
