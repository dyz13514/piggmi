const { DomainError } = require('./errors.js');
// Older cherished memories were stored beside the source, even when the other
// person created them. Keep those memories with their author before detaching.
function retainMemories(state, deps) {
  for (const memory of state.memories) {
    const owner=state.users.find(user=>user._id===memory.ownerId);
    if(!owner || !owner.spaceId || owner.spaceId===memory.spaceId) continue;
    const target=state.spaces.find(space=>space._id===owner.spaceId);
    if(!target || !target.memberIds.includes(owner._id) || owner.pairSpaceId!==memory.spaceId) continue;
    const replacements=new Map();
    for(const id of memory.mediaIds) {
      const source=state.media.find(media=>media._id===id && media.spaceId===memory.spaceId);
      if(!source) throw new DomainError('STORAGE_CORRUPT','回忆照片关联异常，内容已保留，请重试。');
      let copy=state.media.find(media=>media.spaceId===target._id && media.retainedFromMediaId===source._id);
      if(!copy) {
        copy={_id:deps.ids.newId(),spaceId:target._id,ownerId:owner._id,path:source.path,createdAt:deps.clock.now(),retainedFromMediaId:source._id};
        if(source.status)copy.status=source.status;
        if(source.kind==='letter'){copy.kind=source.kind;copy.encoded=source.encoded;}
        state.media.push(copy);
      }
      replacements.set(id,copy._id);
    }
    memory.spaceId=target._id;
    memory.mediaIds=memory.mediaIds.map(id=>replacements.get(id));
    if(memory.coverMediaId)memory.coverMediaId=replacements.get(memory.coverMediaId);
  }
}
module.exports={retainMemories};
