const {attachTheme,detachTheme}=require('../../services/themes.js');
const {fit,clamp,zoom}=require('../../services/cover-crop.js');
Component({
 data:{open:false,ready:false,saving:false,scale:100,error:''},
 lifetimes:{attached(){attachTheme(this,wx);},detached(){detachTheme(this);this.finish(null);}},
 pageLifetimes:{show(){attachTheme(this,wx);}},
 methods:{
  request(path,isActive=()=>true){
   attachTheme(this,wx);this.finish(null);this._serial=(this._serial || 0)+1;this._active=isActive;this._source=path;
   return new Promise(resolve=>{this._resolve=resolve;this.setData({open:true,ready:false,saving:false,scale:100,error:''},()=>wx.nextTick(()=>this.prepare()));});
  },
  prepare(){
   const serial=this._serial;
   this.createSelectorQuery().select('#crop-canvas').fields({node:true,size:true}).exec(result=>{
    if(serial!==this._serial)return;if(!this._resolve || !this._active())return this.finish(null);
    const frame=result && result[0];if(!frame || !frame.node || !frame.width)return this.setData({error:'裁剪区域未准备好，请取消后重试。'});
    const canvas=frame.node;canvas.width=Math.round(frame.width*2);canvas.height=Math.round(frame.height*2);
    const image=canvas.createImage();
    image.onload=()=>{if(serial!==this._serial)return;if(!this._resolve || !this._active())return this.finish(null);this._canvas=canvas;this._image=image;this._view=fit(image.width,image.height,frame.width,frame.height);this.draw();this.setData({ready:true});};
    image.onerror=()=>{if(serial===this._serial && this._resolve)this.setData({error:'照片未能打开，请重新选择。'});};wx.getImageInfo({src:this._source,success:info=>{if(serial===this._serial && this._resolve)image.src=info.path || this._source;},fail:()=>{if(serial===this._serial && this._resolve)this.setData({error:'照片未能打开，请重新选择。'});}});
   });
  },
  draw(){if(!this._canvas || !this._image || !this._view)return;const c=this._canvas,ctx=c.getContext('2d'),v=this._view;ctx.setTransform(c.width/v.frameWidth,0,0,c.height/v.frameHeight,0,0);ctx.clearRect(0,0,v.frameWidth,v.frameHeight);ctx.drawImage(this._image,v.x,v.y,v.imageWidth*v.scale,v.imageHeight*v.scale);},
  onStart(e){if(!this.data.ready || this.data.saving)return;this._gesture={view:{...this._view},touches:e.touches.map(t=>({x:t.x,y:t.y}))};},
  onMove(e){if(!this._gesture || this.data.saving)return;const start=this._gesture,a=start.touches,b=e.touches;if(a.length!==b.length){this.onStart(e);return;}
   if(b.length===2){const distance=p=>Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y),initial=distance(a);if(!initial)return;const v=zoom(start.view,start.view.scale/start.view.baseScale*distance(b)/initial,{x:(a[0].x+a[1].x)/2,y:(a[0].y+a[1].y)/2});this._view=clamp({...v,x:v.x+(b[0].x+b[1].x-a[0].x-a[1].x)/2,y:v.y+(b[0].y+b[1].y-a[0].y-a[1].y)/2});this.setData({scale:Math.round(this._view.scale/this._view.baseScale*100)});
   }else if(b.length===1)this._view=clamp({...start.view,x:start.view.x+b[0].x-a[0].x,y:start.view.y+b[0].y-a[0].y});this.draw();
  },
  onEnd(){this._gesture=null;},
  onScale(e){if(!this.data.ready || this.data.saving)return;this._view=zoom(this._view,e.detail.value/100);this.setData({scale:e.detail.value});this.draw();},
  onReset(){if(this.data.saving || !this._view)return;const v=this._view;this._view=fit(v.imageWidth,v.imageHeight,v.frameWidth,v.frameHeight);this.setData({scale:100});this.draw();},
  onCancel(){if(!this.data.saving)this.finish(null);},onBlock(){},
  onConfirm(){if(!this.data.ready || this.data.saving)return;if(!this._active())return this.finish(null);this.setData({saving:true,error:''});
   wx.canvasToTempFilePath({canvas:this._canvas,destWidth:1356,destHeight:720,fileType:'jpg',quality:.9,success:result=>this.finish(this._active() ? {tempFilePath:result.tempFilePath} : null),fail:()=>this.setData({saving:false,error:'裁剪未完成，请重试。'})},this);
  },
  finish(value){const resolve=this._resolve;this._resolve=null;this._canvas=null;this._image=null;this._gesture=null;if(resolve){this.setData({open:false});resolve(value);}}
 }
});
