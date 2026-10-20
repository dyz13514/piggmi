// Keep already uploaded photos when a different photo fails. Draft rows never reach save.
async function chooseEditorPhotos(page, state, count, active, retryId) {
  const original = page.data.photos.slice();
  const retry = retryId && original.find(row => row._id === retryId && row.uploadState === 'failed');
  if (retryId && !retry) return [];
  let progressive = false;
  const apply = rows => {
    if (!active()) return;
    progressive = true;
    const photos = retry ? original.flatMap(row => row._id === retryId ? rows : [row]) : original.concat(rows);
    const patch = {photos};
    if (page.data.coverMediaId) {
      const previous = page.data.photos.findIndex(row => row._id === page.data.coverMediaId);
      if (previous >= 0 && photos[previous]) patch.coverMediaId = photos[previous]._id;
    }
    page.setData(patch);
  };
  const rows = await state.photos.choose(retry ? 1 : count, active, {
    ...(retry ? {files:[{tempFilePath:retry.path}]} : {}), onChange:apply
  });
  // Local/demo adapters have no upload phase and keep the original return contract.
  if (active() && !progressive) apply(rows);
  if (active() && page.data.photos.some(row => row.uploadState === 'failed')) {
    page.setData({error:'部分照片上传失败，成功的已保留。点照片下方重试，或移除后保存。'});
  }
  return rows;
}
function hasUnfinishedPhotos(page) {
  if (!(page.data.photos || []).some(row => row.uploadState && row.uploadState !== 'ready')) return false;
  page.setData({error:'还有照片未上传完成，请先重试或移除失败的照片。'});
  return true;
}
function mediaIds(photos) {
  return photos.filter(row => !row.uploadState || row.uploadState === 'ready').map(row => row._id);
}
module.exports = {chooseEditorPhotos,hasUnfinishedPhotos,mediaIds};
