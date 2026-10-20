const CONNECTION_HINT = '自动更新暂时中断，可下拉刷新；重新联网后会尝试恢复。';
function flushUpdates(page) {
  if (!page._visible || !page._pendingUpdates || !page._pendingUpdates.size || page._updatesTimer || page._updatesRefreshing) return;
  if (page.data.busy || page.data.loading || page.data.refreshing || page.data.pullRefreshing || page._picking) return;
  page._updatesTimer = setTimeout(async () => {
    page._updatesTimer = null;
    if (!page._visible || page.data.busy || page.data.loading || page.data.refreshing || page.data.pullRefreshing || page._picking) return;
    page._pendingUpdates.clear(); page._updatesRefreshing = true;
    try { await page._refreshUpdates(); }
    catch (error) { if(page._visible)page.setData({refreshError:error.message || CONNECTION_HINT}); }
    finally { page._updatesRefreshing = false; flushUpdates(page); }
  }, 100);
}
function attachUpdates(page, state, refresh) {
  if (!state.subscribeUpdates || page.isOnboarding || page._updatesStop) return;
  const userId = state.session.currentUserId();
  const interested = new Set(['profile', 'space', ...(page.updateTopics || ['moment','memory','wish','countdown','checkin'])]);
  page._pendingUpdates = new Set(); page._refreshUpdates = refresh;
  page._updatesStop = state.subscribeUpdates(event => {
    if (!page._visible) return;
    if (event.accountRemoved) { page._pendingUpdates.add('space'); flushUpdates(page); return; }
    if (state.session.currentUserId() !== userId) return;
    if (event.connected === false && !page.data.refreshError) page.setData({ refreshError: CONNECTION_HINT });
    if (event.connected === true && page.data.refreshError === CONNECTION_HINT) page.setData({ refreshError: '' });
    for (const topic of event.topics || []) if (interested.has(topic)) page._pendingUpdates.add(topic);
    flushUpdates(page);
  });
}
function detachUpdates(page) {
  if (page._updatesStop) page._updatesStop();
  page._updatesStop = null;
  if (page._updatesTimer) clearTimeout(page._updatesTimer);
  page._updatesTimer = null;
  if (page._pendingUpdates) page._pendingUpdates.clear();
}
module.exports = { attachUpdates, detachUpdates, flushUpdates };
