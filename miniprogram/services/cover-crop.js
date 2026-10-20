const RATIO=113/60;
function clamp(view){const width=view.imageWidth*view.scale,height=view.imageHeight*view.scale;return {...view,x:Math.min(0,Math.max(view.frameWidth-width,view.x)),y:Math.min(0,Math.max(view.frameHeight-height,view.y))};}
function fit(imageWidth,imageHeight,frameWidth,frameHeight){const scale=Math.max(frameWidth/imageWidth,frameHeight/imageHeight);return clamp({imageWidth,imageHeight,frameWidth,frameHeight,scale,baseScale:scale,x:(frameWidth-imageWidth*scale)/2,y:(frameHeight-imageHeight*scale)/2});}
function zoom(view,multiple,anchor={x:view.frameWidth/2,y:view.frameHeight/2}){const scale=view.baseScale*Math.max(1,Math.min(4,multiple)),ratio=scale/view.scale;return clamp({...view,scale,x:anchor.x-(anchor.x-view.x)*ratio,y:anchor.y-(anchor.y-view.y)*ratio});}
module.exports={RATIO,fit,clamp,zoom};
