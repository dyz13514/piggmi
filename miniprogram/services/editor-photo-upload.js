const { flushUpdates } = require('./page-updates.js');
const failedHint = '部分照片上传失败，成功的已保留。点照片下方重试，或移除后保存。';
const domainHint = '微信拦截了照片上传，请先配置服务器域名。已选照片仍保留在此页。';
const unfinishedHint = '还有照片未上传完成，请先重试或移除失败的照片。';

function photoState(page, photos, photoPicking = !!page.data.photoPicking) {
  const photoFailed = photos.some(row => row.uploadState === 'failed');
  const photoBusy = photoPicking || photos.some(row => row.uploadState && !['failed','ready'].includes(row.uploadState));
  const patch = { photos, photoBusy, photoFailed, photoPicking };
  if (!page.data.error || [failedHint,unfinishedHint,domainHint].includes(page.data.error)) {
    patch.error = photos.some(row => row.uploadCode === 'MEDIA_DOMAIN_BLOCKED') ? domainHint : photoFailed ? failedHint : '';
  }
  return patch;
}

// A picker reserves the remaining slots only until previews arrive. Uploads and
// retries then live independently, tied to this draft and login generation.
async function addEditorPhotos(page, state, limit, retryId) {
  const { session } = state;
  if (!page.data.canEdit || page.data.busy || page.data.loading || page._picking || page._disposed) return [];
  if (retryId) {
    if (!page.data.photos.some(row => row._id === retryId && row.uploadState === 'failed')) return [];
  } else if (page.data.photoPicking || page.data.photos.length >= limit) return [];
  const user = session.currentUserId(), version = session.version?.(), scope = page._loadedScope;
  if (page.draftUserId && user !== page.draftUserId) return [];
  if (!page._photoActive?.()) {
    const valid = () => !page._disposed && page._photoActive === valid &&
      session.currentUserId() === user && session.version?.() === version && page._loadedScope === scope;
    page._photoActive = valid;
    page._photoJobs = new Set();
  }
  const active = page._photoActive, jobs = page._photoJobs;
  const job = {};
  jobs.add(job);
  if (!retryId) page.setData({photoPicking:true,photoBusy:true});
  try {
    const rows = await chooseEditorPhotos(page,state,limit-page.data.photos.length,active,retryId);
    return active() ? rows : [];
  } catch (error) {
    if (active()) page.setData({error:error.message});
    return [];
  } finally {
    jobs.delete(job);
    if (page._photoActive === active) {
      if (!page._disposed && (!active() || !jobs.size)) {
        page.setData(photoState(page,page.data.photos,false));
        flushUpdates(page);
      }
      if (!jobs.size || !active()) page._photoActive = null;
    }
  }
}

async function chooseEditorPhotos(page, state, count, active, retryId) {
  const retry = retryId && page.data.photos.find(row => row._id === retryId && row.uploadState === 'failed');
  if (retryId && !retry) return [];
  let previous;
  // The adapter reports the batch in selection order. Resolve each slot by
  // its last ID in the live list so moves, removals and sibling retries survive.
  const present = index => !previous || page.data.photos.some(row => row._id === previous[index]._id);
  const apply = rows => {
    if (!active()) return;
    const photos = page.data.photos.slice();
    let cover = page.data.coverMediaId;
    rows.forEach((row,i) => {
      const before = previous?.[i];
      if (!before && !retry) { photos.push(row); return; }
      if (before && before.uploadState === 'ready') return;
      const id = before ? before._id : retryId;
      const pos = photos.findIndex(item => item._id === id);
      if (pos < 0) return;
      photos[pos] = row;
      if (cover === id) cover = row._id;
    });
    const patch = photoState(page,photos,!previous && !retry ? false : !!page.data.photoPicking);
    previous = rows;
    if (cover !== page.data.coverMediaId) patch.coverMediaId = cover;
    page.setData(patch);
  };
  try {
    const rows = await state.photos.choose(retry ? 1 : count, active, {
      ...(retry ? {files:[{tempFilePath:retry.path}]} : {}), onChange:apply, present
    });
    if (active() && !previous) apply(rows);
    return rows;
  } finally {
    if (active() && !retry && !previous) page.setData(photoState(page,page.data.photos,false));
  }
}
function hasUnfinishedPhotos(page) {
  if (!(page.data.photos || []).some(row => row.uploadState && row.uploadState !== 'ready')) return false;
  page.setData({error:unfinishedHint});
  return true;
}
function mediaIds(photos) {
  return photos.filter(row => !row.uploadState || row.uploadState === 'ready').map(row => row._id);
}
module.exports = {addEditorPhotos,photoState,chooseEditorPhotos,hasUnfinishedPhotos,mediaIds};
