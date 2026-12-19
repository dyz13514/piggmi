const { DomainError } = require('../domain/errors.js');
const { preparePhoto } = require('./photo-processing.js');
const invoke = (target, method, options) => new Promise((resolve, reject) => target[method]({ ...options, success: resolve, fail: reject }));
function createCloudMedia({ platform, client, session }) {
  let uploadBatch = 0;
  let diagnostics = false;
  try { diagnostics = platform.getAccountInfoSync?.()?.miniProgram?.envVersion === 'develop'; }
  catch (_) { /* Diagnostics are optional. */ }
  // Independent limits shared by all editor batches, including single retries.
  function createQueue(limit) {
    const queue = [];
    let running = 0;
    function pump() {
      while (running < limit && queue.length) {
        const { job, resolve, reject } = queue.shift();
        running++;
        job().then(resolve,reject).finally(() => { running--; pump(); });
      }
    }
    return job => new Promise((resolve,reject) => { queue.push({job,resolve,reject}); pump(); });
  }
  const transfer = createQueue(2);
  const confirmPhoto = createQueue(2);
  async function retryTransient(operation, active, report, label) {
    for (let attempt = 0; active(); attempt++) {
      try { return await operation(); }
      catch (error) {
        if (!active()) return null;
        const reason = String(error.errMsg || error.message || '');
        if (/url not in domain list|不在.*合法域名/i.test(reason)) {
          throw new DomainError('MEDIA_DOMAIN_BLOCKED','微信未允许该上传域名，请联系管理员配置后重试。');
        }
        const transient = error.code === 'CLOUD_CONNECTION_FAILED' || error.code === 'CLOUD_OPERATION_FAILED' ||
          [408,429,500,502,503,504].includes(error.statusCode) ||
          /timeout|timed out|connection (reset|lost|refused)|network (error|disconnected)|socket hang up|ERR_NETWORK_CHANGED|ERR_CONNECTION_RESET/i.test(reason);
        if (!transient || attempt >= 2) throw error;
        report({uploadState:'retrying',uploadLabel:label + ' · ' + (attempt+1) + '/2'});
        await new Promise(resolve => setTimeout(resolve, 700 * 3 ** attempt + Math.random()*300));
      }
    }
    return null;
  }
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
  async function upload(prefix, file, active, report = () => {}, editor) {
    const started = Date.now();
    let preparation, prepareMs;
    function prepare() {
      if (!preparation && active()) {
        const start = Date.now();
        // Compression can still fail. Always collect the allocated ID for cleanup.
        preparation = call(prefix + '.prepare').then(value => {
          prepareMs = Date.now() - start;
          if (editor) editor.prepared.add(value.id);
          return { value };
        }, error => ({ error }));
      }
    }
    report({uploadState:'processing',uploadLabel:'正在处理',progress:0});
    let processed, processMs;
    try {
      processed = await preparePhoto(platform,file,{avatar:prefix==='avatar',active,onCompress:editor && prepare});
      if (!processed || !active()) return null;
      processMs = Date.now() - started;
      report({uploadState:'preparing',uploadLabel:'准备上传'});
      prepare();
    } finally {
      // Wait for an in-flight allocation even on cancellation or compression failure.
      if (preparation) await preparation;
    }
    if (!active() || !preparation) return null;
    const result = await preparation;
    if (result.error) throw result.error;
    const prepared = result.value;
    const transferStart = Date.now();
    const filePath=processed.tempFilePath;
    const uploaded = await retryTransient(() => new Promise((resolve,reject) => {
      report({uploadState:'uploading',uploadLabel:'正在上传',progress:0});
      const task = platform.cloud.uploadFile({cloudPath:prepared.cloudPath,filePath,success:resolve,fail:reject});
      if(task && typeof task.onProgressUpdate === 'function')task.onProgressUpdate(value => {
        if(active())report({progress:Math.max(0,Math.min(99,Math.round(Number(value.progress) || 0)))});
      });
      if(task && typeof task.then === 'function')task.then(resolve,reject);
    }), active, report, "重试上传");
    if (!uploaded || !active()) return null;
    const transferEnd = Date.now();
    const confirm = () => {
      report({uploadState:'confirming',uploadLabel:'正在确认',progress:99});
      return call(`${prefix}.complete`, { id: prepared.id, fileID: uploaded.fileID });
    };
    // media.complete accepts the same id + fileID again. Never repeat prepare
    // automatically: it allocates a new media record on every call.
    const finish = async () => {
      if (!active()) return null;
      const value = prefix === 'media' ? await retryTransient(confirm,active,report,'重试确认') : await confirm();
      if (editor && value && diagnostics) {
        const end = Date.now();
        console.info('[照片上传耗时 ms]', {processMs,prepareMs,uploadMs:transferEnd-transferStart,
          confirmWithQueueMs:end-transferEnd,totalMs:end-started});
      }
      return value;
    };
    // Returning the function releases the transfer slot before waiting for confirmation.
    return editor ? finish : finish();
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
          let blockedDomain;
          const emit = () => {if(active())options.onChange(rows.map(row => ({...row})));};
          emit();
          await Promise.all(files.map(async (file,index) => {
            const present = () => active() && (!options.present || options.present(index));
            if (!present()) return;
            const report = patch => {
              if (!present()) return;
              if (patch.uploadState === 'confirming' && rows[index].uploadState === 'confirming') return;
              if (patch.progress !== undefined && !patch.uploadState) {
                const row = rows[index];
                if (row.uploadState !== 'uploading' || patch.progress <= row.progress) return;
              }
              rows[index] = {...rows[index],...patch};
              emit();
            };
            try {
              const finish = await transfer(async () => {
                if (!present()) return null;
                if (blockedDomain) throw blockedDomain;
                try { return await upload('media',file,present,report,{prepared}); }
                catch (error) {
                  if (error?.code === 'MEDIA_DOMAIN_BLOCKED') blockedDomain = error;
                  throw error;
                }
              });
              if (!finish || !present()) return;
              report({uploadState:'confirming',uploadLabel:'正在确认',progress:99});
              const value = await confirmPhoto(finish);
              if (value && present()) {
                completed.add(value._id);
                rows[index] = {...value,path:file.tempFilePath,remotePath:value.path,uploadState:'ready',progress:100};
                emit();
              }
            } catch (error) {
              report({uploadState:'failed',uploadLabel:'上传失败，点此重试',uploadCode:error?.code || '',
                uploadError:error instanceof DomainError ? error.message : '照片上传未完成，请检查网络后重试。'});
            }
          }));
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
