// Retry one failed signed URL per record/path; retain drafts and never loop indefinitely.
async function renewMedia(page,kind,id,path,apply,fallback) {
  const state=page.getApplication().globalData,userId=state.session && state.session.currentUserId(),epoch=page._epoch;
  const key=JSON.stringify([userId,kind,id,path]);page._mediaRetries=page._mediaRetries || new Set();
  if(!id || page._mediaRetries.has(key) || !state.client) {fallback();return;}
  page._mediaRetries.add(key);if(page._mediaRetries.size>50)page._mediaRetries.delete(page._mediaRetries.values().next().value);
  const active=()=>page._visible && page._epoch===epoch && state.session.currentUserId()===userId;
  try {
    const result=await state.client.call(`${kind}.get`,{id});
    if(!active())return;
    if(!result.ok) {fallback();return;}
    if(state.client.invalidate)state.client.invalidate([kind]);apply(result.data);
  } catch(_) {if(active())fallback();}
}
module.exports={renewMedia};
