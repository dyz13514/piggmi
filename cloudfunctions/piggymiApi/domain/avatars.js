// One catalog for the picker, profile validation and built-in image presentation.
const zodiac = [
  ['rat', '小老鼠'], ['ox', '小牛'], ['tiger', '小老虎'], ['rabbit', '小兔'],
  ['dragon', '小龙'], ['snake', '小蛇'], ['horse', '小马'], ['goat', '小羊'],
  ['monkey', '小猴子'], ['rooster', '小公鸡'], ['dog', '小狗'], ['pig', '小猪']
];
const zoo = [
  ['panda', '熊猫'], ['cat', '小猫'], ['lion', '小狮子'], ['capybara', '水豚'],
  ['elephant', '小象'], ['giraffe', '长颈鹿'], ['red-panda', '小熊猫'], ['penguin', '小企鹅']
];
const entries = values => values.map(([id, name]) => ({ id, name, src:`/images/pair/${id}-small.png` }));
const groups = [{ id:'zodiac', name:'十二生肖', items:entries(zodiac) }, { id:'zoo', name:'动物朋友', items:entries(zoo) }];
const avatars = groups.flatMap(group => group.items);
const avatarKinds = avatars.map(item => item.id);
const isAvatarKind = value => avatarKinds.includes(value);
const presetPath = kind => `/images/pair/${isAvatarKind(kind) ? kind : 'pig'}-small.png`;
module.exports = { groups, avatars, avatarKinds, isAvatarKind, presetPath };
