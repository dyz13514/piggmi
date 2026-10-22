const { runAction } = require('./page-state.js');
const { touch } = require('./feedback.js');
const { timelineRows } = require('./journal-presentation.js');
function likeTimeline(page, id, key, platform) {
  const record = page.data[key].find(item => item._id === id);
  if (!record || !page.data.profile) return;
  const liked = !(record.likedBy || []).includes(page.data.profile._id);
  return runAction(page, client => client.call('moment.like', { id, liked }), value => {
    touch(platform);
    page.setData({ [key]: timelineRows(page.data[key].map(item => item._id === id ? value : item), page.data.profile, page.data.members) });
  });
}
module.exports = { likeTimeline };
