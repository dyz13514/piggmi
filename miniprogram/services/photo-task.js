const { flushUpdates } = require('./page-updates.js');

// Keep the draft editable while the picker, compression and network calls finish.
async function runPhotoTask(page, state, operation) {
  if (page._picking || page.data.busy || page.data.loading) return;
  const session = state.session, user = session.currentUserId();
  const version = session.version && session.version(), scope = page._loadedScope;
  const active = () => !page._disposed && page._photoActive === active &&
    session.currentUserId() === user && (!session.version || session.version() === version) &&
    page._loadedScope === scope;
  page._photoActive = active;
  page._picking = true;
  page.setData({ photoBusy: true, error: '' });
  try {
    await operation(active);
  } catch (error) {
    if (active()) page.setData({ error: error.message });
  } finally {
    if (page._photoActive === active) {
      page._photoActive = null;
      page._picking = false;
      if (!page._disposed) {
        page.setData({ photoBusy: false });
        flushUpdates(page);
      }
    }
  }
}
module.exports = { runPhotoTask };
