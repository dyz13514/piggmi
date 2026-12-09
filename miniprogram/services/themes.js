const {designStyle}=require('./design-tokens.js');
const KEY = 'piggymi.appearance.v1';
const definitions = [
  { id:'rose', name:'玫瑰奶雾', note:'柔和的粉与淡紫', colors:{ page:'#fcfafc', surface:'#ffffff', ink:'#36303d', muted:'#7a6f82', mutedStrong:'#756b7e', mutedLight:'#a193aa', line:'#ede7ef', accent:'#a36e89', accentInk:'#77415e', accentFill:'#ead1dd', accentSoft:'#f4e4eb', accentPale:'#f8f1f5', secondarySoft:'#eee8f2', secondaryInk:'#75637f', input:'#f0eaf3', cardStart:'#f3e0e9', cardEnd:'#eee3f1', selected:'#f0e4ee', glass:'rgba(252,250,252,.88)', sheet:'rgba(252,249,252,.97)', iconFilter:'none' } },
  { id:'sea', name:'雾蓝海盐', note:'安静的蓝与云白', colors:{ page:'#f8fafc', surface:'#ffffff', ink:'#303d4b', muted:'#617587', mutedStrong:'#5d7286', mutedLight:'#8c9eae', line:'#e3ebf1', accent:'#6389aa', accentInk:'#3e6384', accentFill:'#ccdfed', accentSoft:'#e0edf5', accentPale:'#eff5f9', secondarySoft:'#e6ecf4', secondaryInk:'#637b98', input:'#edf2f7', cardStart:'#dcebf5', cardEnd:'#e5eaf5', selected:'#e1ecf5', glass:'rgba(248,250,252,.9)', sheet:'rgba(248,250,252,.97)', iconFilter:'hue-rotate(235deg) saturate(.8)' } },
  { id:'sage', name:'鼠尾草', note:'松弛的绿与米白', colors:{ page:'#fafbf7', surface:'#ffffff', ink:'#364238', muted:'#667866', mutedStrong:'#637763', mutedLight:'#94a18f', line:'#e5ebe0', accent:'#6e8d72', accentInk:'#44694e', accentFill:'#d4e3d2', accentSoft:'#e6eee0', accentPale:'#f1f5ed', secondarySoft:'#eceee0', secondaryInk:'#7d8260', input:'#eef2e8', cardStart:'#e0ecda', cardEnd:'#e9eddd', selected:'#e3eddd', glass:'rgba(250,251,247,.9)', sheet:'rgba(250,251,247,.97)', iconFilter:'hue-rotate(165deg) saturate(.65)' } },
  { id:'apricot', name:'杏桃奶油', note:'温暖的杏与燕麦', colors:{ page:'#fdfaf6', surface:'#ffffff', ink:'#483b32', muted:'#856f5d', mutedStrong:'#826d5c', mutedLight:'#ad9987', line:'#efe5d9', accent:'#b1835c', accentInk:'#865c38', accentFill:'#eed9be', accentSoft:'#f7e9d7', accentPale:'#fcf4ea', secondarySoft:'#f0e8dc', secondaryInk:'#937d62', input:'#f5eee4', cardStart:'#f6e3c9', cardEnd:'#f2e6d6', selected:'#f3e5d2', glass:'rgba(253,250,246,.9)', sheet:'rgba(253,250,246,.97)', iconFilter:'hue-rotate(58deg) saturate(.85)' } },
  { id:'iris', name:'暮色鸢尾', note:'清透的紫与雾灰', colors:{ page:'#faf9fd', surface:'#ffffff', ink:'#3d354d', muted:'#7a6b8d', mutedStrong:'#77668c', mutedLight:'#a193b2', line:'#e9e2f1', accent:'#947bb1', accentInk:'#6b4e8e', accentFill:'#dfd1ee', accentSoft:'#ece3f6', accentPale:'#f5f0fa', secondarySoft:'#e7e7f5', secondaryInk:'#77769a', input:'#f0eaf7', cardStart:'#e9dcf6', cardEnd:'#e3e4f5', selected:'#e8dff3', glass:'rgba(250,249,253,.9)', sheet:'rgba(250,249,253,.97)', iconFilter:'hue-rotate(300deg) saturate(.8)' } },
  { id:'graphite', name:'月白石墨', note:'月白与柔和石墨', colors:{ page:'#faf9f7', surface:'#ffffff', ink:'#353536', muted:'#747277', mutedStrong:'#646168', mutedLight:'#9d999f', line:'#e7e4e3', accent:'#77757d', accentInk:'#535158', accentFill:'#dedce0', accentSoft:'#ebe9ec', accentPale:'#f4f2f3', secondarySoft:'#efede9', secondaryInk:'#77716d', input:'#f0edef', cardStart:'#e8e5e6', cardEnd:'#e8e8e5', selected:'#e6e3e7', glass:'rgba(250,249,247,.9)', sheet:'rgba(250,249,247,.97)', iconFilter:'grayscale(1)' } }

];
const themes = definitions.map(theme => ({...theme, swatches:[theme.colors.cardStart, theme.colors.cardEnd, theme.colors.accent]}));
const listeners = new Set();
const token = name => name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
function selectedTheme(platform) {
  try { const saved = platform.getStorageSync && platform.getStorageSync(KEY); return themes.find(theme => theme.id === (saved && saved.id)) || themes[0]; }
  catch (_) { return themes[0]; }
}
function themeData(platform) {
  const theme=selectedTheme(platform);
  const themeStyle=designStyle+Object.entries(theme.colors).map(([name,value])=>`--${token(name)}:${value}`).join(';') + ';';
  const pageStyle=themeStyle+`background-color:${theme.colors.page};color:${theme.colors.ink};`;
  return { themeId:theme.id,themeName:theme.name,themeBackground:theme.colors.page,themeAccent:theme.colors.accent,themeLine:theme.colors.line,themeMuted:theme.colors.muted,themeStyle,pageStyle,themeOptions:themes };
}
function watchTheme(platform, listener) {
  // Native wx facades can differ between component/module contexts.
  // All mounted views in this runtime share the same device appearance.
  listeners.add(listener);
  return ()=>listeners.delete(listener);
}
function saveTheme(platform, id) {
  if(!themes.some(theme=>theme.id===id))throw Error('请选择已有的配色主题。');
  // Persist before broadcasting; a storage failure must leave the current theme intact.
  platform.setStorageSync(KEY,{id});
  const next=themeData(platform);
  for(const listener of listeners)listener(next);
  return next;
}
function syncNativeColors(platform, color) {
  try { if(platform.setBackgroundColor)platform.setBackgroundColor({backgroundColor:color,backgroundColorTop:color,backgroundColorBottom:color,fail() {}}); } catch (_) {}
  try { if(platform.setNavigationBarColor)platform.setNavigationBarColor({frontColor:'#000000',backgroundColor:color,fail() {}}); } catch (_) {}
}
function attachTheme(target, platform, native=false) {
  const apply = next => {
    if(target.data?.themeStyle !== next.themeStyle) target.setData(next);
    if(native)syncNativeColors(platform,next.themeBackground);
  };
  apply(themeData(platform));
  if(!target._stopTheme)target._stopTheme=watchTheme(platform,apply);
}
function detachTheme(target) { if(target._stopTheme){target._stopTheme();target._stopTheme=null;} }
module.exports={KEY,themes,selectedTheme,themeData,watchTheme,saveTheme,attachTheme,detachTheme};
