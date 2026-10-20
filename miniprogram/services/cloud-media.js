const { DomainError } = require('../domain/errors.js');
const { preparePhoto } = require('./photo-processing.js');
const invoke = (target, method, options) => new Promise((resolve, reject) => target[method]({ ...options, success: resolve, fail: reject }));
function createCloudMedia({ platform, client, session }) {
  let uploadBatch = 0;
  async function call(action, data) {
    const result = await client.call(action, data);
    if (!result.ok) throw new DomainError(result.error.code, result.error.message);
    return result.data;
  }
  async function choose(count) {
    if (!platform.chooseMedia) throw new DomainError('MEDIA_UNAVAILABLE', '当前环境无法选择照片。');
    try {
      const result = await invoke(platform, 'chooseMedia', { count, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'] });
      if (!Array.isArray(result.tempFiles) || result.tempFiles.length > count || result.tempFiles.some(value => !value.tempFilePath)) throw Error('Invalid pictures');
      return result.tempFiles;
    } catch (error) { if (/cancel/i.test(error.errMsg || '')) return []; throw new DomainError('MEDIA_PICK_FAILED', '照片选择失败，请重试。'); }
  }
  async function upload(prefix, file, active, report = () => {}, preparedId = () => {}) {
    report({uploadState:'processing',uploadLabel:'正在处理',progress:0});
    const processed=await preparePhoto(platform,file,{avatar:prefix==='avatar',active});
    if(!processed || !active())return null;
    report({uploadState:'preparing',uploadLabel:'准备上传'});
    const prepared = await call(`${prefix}.prepare`);
    preparedId(prepared.id);
    if (!active()) return null;
    const filePath=processed.tempFilePath;
    if (!active()) return null;
    report({uploadState:'uploading',uploadLabel:'正在上传',progress:0});
    const uploaded = await new Promise((resolve,reject) => {
      const task = platform.cloud.uploadFile({cloudPath:prepared.cloudPath,filePath,success:resolve,fail:reject});
      if(task && typeof task.onProgressUpdate === 'function')task.onProgressUpdate(value => {
        if(active())report({progress:Math.max(0,Math.min(99,Math.round(Number(value.progress) || 0)))});
      });
      if(task && typeof task.then === 'function')task.then(resolve,reject);
    });
    if (!active()) return null;
    report({uploadState:'confirming',uploadLabel:'正在确认',progress:99});
    return call(`${prefix}.complete`, { id: prepared.id, fileID: uploaded.fileID });
  }
  return {
    photos: {
      async choose(count, isActive = () => true, options={}) {
        if (!Number.isInteger(count) || count < 1 || count > 9) throw new DomainError('INVALID_INPUT', '最多选择 9 张照片。');
        const userId = session.currentUserId(), version = session.version ? session.version() : 0;
        const active = () => isActive() && session.currentUserId() === userId && (session.version ? session.version() : 0) === version;
        const files = options.files || await choose(count), photos = [];
        if (!active()) return [];
        if (!Array.isArray(files) || files.length > count || files.some(file => !file.tempFilePath)) throw new DomainError('INVALID_INPUT','照片选择结果无效，请重新选择。');
        if (typeof options.onChange === 'function' && !options.transform) {
          const batch = ++uploadBatch;
          const rows = files.map((file,index) => ({_id:`upload-${batch}-${index}`,path:file.tempFilePath,uploadState:'queued',uploadLabel:'等待上传',progress:0}));
          const prepared = new Set(), completed = new Set();
          const emit = () => {if(active())options.onChange(rows.map(row => ({...row})));};
          let cursor = 0;
          emit();
          async function worker() {
            while(active() && cursor < files.length) {
              const index = cursor++;
              const report = patch => {if(active()){rows[index]={...rows[index],...patch};emit();}};
              try {
                const value = await upload('media',files[index],active,report,id => prepared.add(id));
                if(value){completed.add(value._id);rows[index]={...value,path:files[index].tempFilePath,remotePath:value.path,uploadState:'ready',progress:100};emit();}
              } catch(error) {
                report({uploadState:'failed',uploadLabel:'上传失败，点此重试',uploadError:error instanceof DomainError ? error.message : '照片上传未完成，请检查网络后重试。'});
              }
            }
          }
          await Promise.all(Array.from({length:Math.min(2,files.length)},() => worker()));
          const abandoned=[...prepared].filter(id => !active() || !completed.has(id));
          if(abandoned.length)await call('media.discard',{ids:abandoned}).catch(() => {});
          return active() ? rows : [];
        }
        try {
          for (const selected of files) { if (!active()) break; const file=options.transform ? await options.transform(selected) : selected;if(!file || !active())break;const value = await upload('media', file, active); if (value) photos.push({...value,...(options.transform ? {previewPath:file.tempFilePath} : {})}); }
          if (!active()) { await this.discard(photos.map(value => value._id)); return []; } return photos;
        } catch (error) { await this.discard(photos.map(value => value._id)).catch(() => {});if(error instanceof DomainError)throw error;throw new DomainError('MEDIA_UPLOAD_FAILED', '照片上传未完成，文字草稿还在，请重试。'); }
      },
      async discard(ids) { if (ids.length) await call('media.discard', { ids }); }
    },
    avatars: {
      async choose(isActive = () => true) {
        const userId = session.currentUserId(), version = session.version ? session.version() : 0;
        const active = () => isActive() && session.currentUserId() === userId && (session.version ? session.version() : 0) === version;
        const files = await choose(1); if (!active() || !files.length) return false;
        try { return await upload('avatar', files[0], active); }
        catch (error) {if(error instanceof DomainError)throw error;throw new DomainError('MEDIA_UPLOAD_FAILED', '头像上传未完成，请检查网络后重试。'); }
      },
      reset: kind => call('avatar.reset', { kind })
    }
  };
}
module.exports = { createCloudMedia };
