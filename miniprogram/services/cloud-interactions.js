const { received } = require('./home-widgets.js');
const { touch } = require('./feedback.js');
const mark = record => record ? JSON.stringify([record._id,record.createdAt,record.readAt]) : '';
function subscribe(page,state) {
  if(page._interactionStop)page._interactionStop();if(!state.watchInteractions || !page.data.space)return;
  const userId=state.session.currentUserId();let alive=true,timer=null,serial=0,watcher;
  let fingerprint, notifyId = '';
  const seen = new Set((page.data.received || []).map(item => item._id));
  const active=()=>alive && page._visible && state.session.currentUserId()===userId;
  const stop=()=>{alive=false;if(timer)clearTimeout(timer);if(watcher)watcher.close();if(page._interactionStop===stop)page._interactionStop=null;};
  page._interactionStop=stop;
  watcher=state.watchInteractions(snapshot=>{
    if(!active())return;
    if(snapshot && Array.isArray(snapshot.docs)) {
      const latest=snapshot.docs[0],next=mark(latest);
      if(fingerprint===next)return;
      if(fingerprint===undefined) {
        const known=(page.data.received || []).find(value=>latest && value._id===latest._id);
        fingerprint=next;if(latest)seen.add(latest._id);
        if((!latest && !(page.data.received || []).length) || (known && mark(known)===next))return;
      } else { fingerprint=next;if(latest && !seen.has(latest._id) && latest.toId===userId && latest.readAt===null)notifyId=latest._id;if(latest)seen.add(latest._id); }
    }
    if(timer)clearTimeout(timer);
    if(state.client.invalidate)state.client.invalidate(['interaction']);
    timer=setTimeout(async()=>{
      const ticket=++serial;
      const result=await (state.client.read ? state.client.read('interaction.list',{}, {force:true}) : state.client.call('interaction.list'));
      if(active() && ticket===serial) {
        page.setData(result.ok ? {...received(result.data),interactionError:''}:{interactionError:result.error.message});
        if(result.ok && notifyId && result.data.items.some(item=>item._id===notifyId && item.readAt===null)) {notifyId='';touch(page.getPlatform ? page.getPlatform() : (typeof wx!=='undefined' ? wx : {}));}
      }
    },150);
  },()=>{if(active())page.setData({interactionError:'互动连接暂时中断，重新打开此刻会重连。'});});
  if(!alive && watcher)watcher.close();
}
module.exports={subscribe};
