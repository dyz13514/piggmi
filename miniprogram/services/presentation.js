const { presetPath } = require('../domain/avatars.js');
const avatar = user => user && user.avatarPath ? user.avatarPath : presetPath(user && user.avatarKind);
function member(user) { return user ? { ...user, avatarSrc: avatar(user) } : null; }
function pair(profile, members) {
  const partner = members.find(value => value._id !== profile._id);
  return { headerUser: member(profile), partner: partner ? { ...member(partner), displayName: profile.partnerAlias || partner.nickname } : null };
}
function layout(platform) {
  try {
    const menu = platform.getMenuButtonBoundingClientRect && platform.getMenuButtonBoundingClientRect();
    if (menu && menu.top > 0 && menu.height > 0) return { navTop: menu.top, navHeight: menu.height };
  } catch (error) { /* Runtime supplies a safe fallback when window information is unavailable. */ }
  return { navTop: 48, navHeight: 32 };
}
const dateTime = timestamp => { const value = new Date(timestamp + 8 * 60 * 60 * 1000); return `${value.getUTCFullYear()}/${String(value.getUTCMonth() + 1).padStart(2, '0')}/${String(value.getUTCDate()).padStart(2, '0')} ${String(value.getUTCHours()).padStart(2, '0')}:${String(value.getUTCMinutes()).padStart(2, '0')}`; };
function feed(records, members) { return records.map(record => ({ ...record, avatarSrc: avatar(members.find(value => value._id === record.ownerId)), timeLabel: dateTime(record.createdAt) })); }
module.exports = { avatar, member, pair, layout, feed, dateTime };
