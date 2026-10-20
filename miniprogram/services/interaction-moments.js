const {preferences}=require('./feedback.js');
function stopInteractionMotion(page) {clearTimeout(page._interactionMotionTimer);page._interactionMotionTimer=null;page.setData({interactionMotion:''});}
function playInteraction(page,kind,direction,message) {
  stopInteractionMotion(page);
  const motion=preferences(page.getPlatform()).motion;
  page.setData({interactionDirection:direction,interactionMessage:message},()=>{
    if(page._visible && motion)page.setData({interactionMotion:kind});
  });
  if(motion)page._interactionMotionTimer=setTimeout(()=>{if(page._visible)page.setData({interactionMotion:''});},1500);
}
module.exports={playInteraction,stopInteractionMotion};
