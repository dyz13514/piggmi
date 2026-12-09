const { createEditPage } = require('../../services/journal-pages.js');
const { createWishEditPage } = require('../../services/wish-editor.js');
// Use the same save, upload, validation and identity rules as the routed editors.
const controllers=[createEditPage('moment',{},()=>({})),createWishEditPage({},()=>({}))];
const names=new Set(controllers.flatMap(controller=>Object.keys(controller).filter(name=>typeof controller[name]==='function')));
const methods={};
for(const name of names)methods[name]=function(...args){const fn=this._controller && this._controller[name];if(typeof fn==='function')return fn.apply(this,args);};
Component({
  options:{styleIsolation:'apply-shared'},
  properties:{kind:String,initialDate:String,initialCategory:String,navTop:Number,navHeight:Number},
  data:{busy:false,loading:true,motionClass:''},
  lifetimes:{
    attached(){
      const platform=new Proxy({},{get:(_,key)=>key==='navigateBack' ? ()=>this.triggerEvent('saved') : typeof wx[key]==='function' ? wx[key].bind(wx) : wx[key]});
      this._controller=this.properties.kind==='wish' ? createWishEditPage(platform,()=>getApp()) : createEditPage(this.properties.kind,platform,()=>getApp());
      this.updateTopics=this._controller.updateTopics;
      const {navTop,navHeight,...data}=this._controller.data;this.setData(data);
      this.onLoad({date:this.properties.initialDate || '',category:this.properties.initialCategory || ''});this.onShow();
    },
    detached(){this.onUnload();}
  },
  pageLifetimes:{hide(){this.onHide();},show(){if(this._controller && !this._visible)this.onShow();}},
  methods
});
