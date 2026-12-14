const {attachTheme,detachTheme}=require('./themes.js');
const {pauseDock}=require('./navigation.js');
const { preferences, watchPreferences } = require('./feedback.js');
const { readingClient } = require('./read-cache.js');
const { attachUpdates, detachUpdates, flushUpdates } = require('./page-updates.js');
const SCOPE_ERRORS = ['AUTH_REQUIRED','UNAUTHORIZED','PROFILE_REQUIRED','SPACE_REQUIRED'];
function runtime(page) {
  const app=page.getApplication();
  if(app.globalData.startupError) throw Error(app.globalData.startupError);
  if(!app.globalData.client || !app.globalData.session) throw Error('初始化未完成，请重新打开小程序。');
  return app.globalData;
}
function ticketFor(page) {
  const state=runtime(page);page._visible=true;page._epoch=(page._epoch||0)+1;
  return {state,userId:state.session.currentUserId(),sessionVersion:state.session.version ? state.session.version() : 0,epoch:page._epoch};
}
function current(page,ticket) {return page._visible && page._epoch===ticket.epoch && ticket.state.session.currentUserId()===ticket.userId && (ticket.state.session.version ? ticket.state.session.version() : 0)===ticket.sessionVersion;}
function resultData(result) {if(!result.ok) throw Object.assign(Error(result.error.message),{code:result.error.code});return result.data;}
function clearScope(page) {
  const defaults={avatarPending:false,profile:null,space:null,members:[],headerUser:null,partner:null,items:[],nextCursor:null,record:null,canManage:false,canEdit:false,featured:null,countdownItems:[],countdownCursor:null,countdownIndex:0,countdownSheet:false,received:[],unread:0,sentKind:'',interactionMessage:'',interactionError:'',widgetError:'',dayItems:[],dayCursor:null,cells:[],summaries:[],expandedId:'',title:'',text:'',note:'',location:null,locationName:'',locationAddress:'',photos:[],mood:'',activity:'',coverMediaId:'',nicknameInput:'',genderInput:'',gender:'',aliasInput:'',alias:'',partnerName:'',section:'',invite:null,preview:null,previewToken:''};
  page.setData(Object.fromEntries(Object.entries(defaults).filter(([key])=>Object.prototype.hasOwnProperty.call(page.data,key))));
  page._countdownViewKey=null;page._loadedScope=null;page._listFilter=null;page._filterViews=null;page.draftKey=null;
  if(page.onScopeCleared) page.onScopeCleared();
}
function openLogin(page) {
  hide(page); clearScope(page);
  page.setData({error:'',refreshError:''});
  const platform=page.getPlatform ? page.getPlatform() : (typeof wx!=='undefined' ? wx : {});
  const navigate=platform.reLaunch || platform.redirectTo;
  if(navigate) navigate.call(platform,{url:'/pages/welcome/index',fail:()=>page.setData({error:'登录页面未打开，请重新打开小程序。'})});
}
function showGuest(page) {
  detachUpdates(page);
  clearScope(page);
  page.setData({guest:true,loading:false,refreshing:false,busy:false,error:'',refreshError:''});
  return true;
}
function scopeKey(profile,space) {
  return JSON.stringify([profile._id,space ? space._id : null,profile.pairSpaceId || null,space ? space.memberIds : [],space ? space.relationId || null : null]);
}
async function scopeCheck(state, ticket) {
  const previous = state._scopeCheck;
  if (previous && previous.userId === ticket.userId && previous.version === ticket.sessionVersion) {
    return previous.promise;
  }
  const check = { userId: ticket.userId, version: ticket.sessionVersion };
  state._scopeCheck = check;
  const reader = readingClient(state.client, true);
  check.promise = (async () => {
    const profile = resultData(await reader.call('profile.get'));
    const space = resultData(await reader.call('space.get'));
    if (state._scopeCheck === check) state.needsScopeCheck = false;
    return { profile, space };
  })().finally(() => {
    if (state._scopeCheck === check) state._scopeCheck = null;
  });
  return check.promise;
}
function cachedOverview(state, userId) {
  if (!userId || state.needsScopeCheck || !state.client.peek) return null;
  const profile = state.client.peek('profile.get');
  if (!profile?.ok || profile.data?._id !== userId) return null;
  const space = state.client.peek('space.get');
  return space?.ok ? { profile: profile.data, space: space.data } : null;
}
async function loadOverview(page,options={}) {
  attachTheme(page,page.getPlatform ? page.getPlatform() : (typeof wx!=='undefined' ? wx : {}),true);
  let ticket,hadContent=false;
  const force=!!(options.force || page._forceRefresh);page._forceRefresh=false;
  try {
    ticket=ticketFor(page);
    if (!page._stopMotionPreference) page._stopMotionPreference = watchPreferences(value => page.setData({motionClass:value.motion ? '' : 'motion-off'}));
    if(ticket.state.session.isSignedIn && !ticket.state.session.isSignedIn()) {
      if(page.allowGuest)return showGuest(page);
      openLogin(page);return;
    }
    const state=ticket.state;
    let overview = force ? null : cachedOverview(state, ticket.userId);
    const oldUser=page.data.profile && page.data.profile._id;
    if(oldUser && oldUser!==ticket.userId) clearScope(page);
    hadContent=!!page.data.profile;if(!hadContent)page.setData({profile:null,space:null,members:[]});
    page.setData({guest:false,motionClass:preferences(page.getPlatform ? page.getPlatform() : (typeof wx!=='undefined' ? wx : {})).motion ? '' : 'motion-off',loading:!hadContent && !overview,refreshing:hadContent,busy:false,error:'',refreshError:''});
    if(!overview && ticket.state.ensureReady) {await ticket.state.ensureReady();if(!page._visible || page._epoch!==ticket.epoch) return;ticket.userId=ticket.state.session.currentUserId();}
    if (ticket.state.needsScopeCheck) overview = await scopeCheck(ticket.state, ticket);
    if (!current(page,ticket)) return;
    const reader=readingClient(ticket.state.client,force);
    const profile=overview ? overview.profile : resultData(await reader.call('profile.get'));if(!current(page,ticket)) return;
    attachUpdates(page,runtime(page),()=>loadOverview(page));
    const space=overview ? overview.space : resultData(await reader.call('space.get'));if(!current(page,ticket)) return;
    const scope=scopeKey(profile,space);
    if(page._loadedScope && page._loadedScope!==scope) {clearScope(page);hadContent=false;page.setData({loading:true,refreshing:false});}
    page.setData({profile,space,members:space ? space.members : []});page._loadedScope=scope;
    ticket.force=force;ticket.state={...ticket.state,client:reader};
    if(page.onOverviewLoaded) await page.onOverviewLoaded(profile,space,ticket);
    if(current(page,ticket)) {
      page.setData({loading:false,refreshing:false,listLoading:false});
      flushUpdates(page);
      return true;
    }
  } catch(error) {
    if(error.code==='AUTH_REQUIRED' && ticket && page._visible && page._epoch===ticket.epoch) {
      if(page.allowGuest)return showGuest(page);
      openLogin(page);return;
    }
    if(ticket && !current(page,ticket)) return;
    if(SCOPE_ERRORS.includes(error.code)) {clearScope(page);hadContent=false;}
    else if(error.code==='FORBIDDEN' && page.data.record) {page.setData({record:null,canManage:false});hadContent=false;}
    page.setData({[hadContent ? 'refreshError' : 'error']:error.message,loading:false,refreshing:false,listLoading:false});
  }
}
async function runAction(page,operation,onSuccess) {
  if(page.data.busy || page.data.loading) return;
  let ticket;
  try {
    page.setData({busy:true,refreshing:false,error:'',refreshError:''});ticket=ticketFor(page);
    if(ticket.state.session.isSignedIn && !ticket.state.session.isSignedIn()) {openLogin(page);return;}
    if(ticket.state.ensureReady) {await ticket.state.ensureReady();if(!page._visible || page._epoch!==ticket.epoch)return;ticket.userId=ticket.state.session.currentUserId();}
    const data=resultData(await operation(ticket.state.client,ticket));
    if(current(page,ticket) && onSuccess) await onSuccess(data);
  } catch(error) {
    if(error.code==='AUTH_REQUIRED' && ticket && page._visible && page._epoch===ticket.epoch) {openLogin(page);return;}
    if(!ticket || current(page,ticket)) {if(SCOPE_ERRORS.includes(error.code))clearScope(page);page.setData({error:error.message});}
  }
  finally {if(!ticket || current(page,ticket)){page.setData({busy:false});flushUpdates(page);}}
}
function hide(page) {detachTheme(page);pauseDock(page);page._pullRefreshTask=null;page._forceRefresh=false;page._visible=false;page._epoch=(page._epoch||0)+1;detachUpdates(page);if(page._interactionStop)page._interactionStop();if(page._stopMotionPreference){page._stopMotionPreference();page._stopMotionPreference=null;}page.setData({busy:false,loading:false,refreshing:false,pullRefreshing:false});}
async function refresh(page) {
  if(page._pullRefreshTask)return page._pullRefreshTask;
  const platform=page.getPlatform ? page.getPlatform() : (typeof wx!=='undefined' ? wx : null);
  const stop=()=>{if(platform && platform.stopPullDownRefresh)platform.stopPullDownRefresh();};
  const toast=(title,icon='none')=>{if(platform && platform.showToast)platform.showToast({title,icon,duration:1500});};
  const children=()=>page.getRefreshChildren ? page.getRefreshChildren() : [];
  const blocked=page.data.busy || page._picking || children().some(child=>child.data.busy || child.data.sharingBusy || child._picking);
  const reading=page.data.loading || page.data.refreshing || children().some(child=>child.data.loading || child.data.weatherLoading);
  if(blocked || reading) {
    page.setData({pullRefreshing:false});stop();toast(blocked ? '正在处理，请稍候' : '正在读取，请稍候');return false;
  }
  page.setData({pullRefreshing:true});
  const task=Promise.resolve().then(async()=>{
    let active=()=>page._visible;
    try {
      if(page._pullRefreshTask!==task)return false;
      const state=page.getApplication().globalData;
      page._forceRefresh=true;
      if(state.reconnectUpdates)state.reconnectUpdates();
      const loading=page.onShow(),epoch=page._epoch,version=state.session.version ? state.session.version() : 0;
      active=()=>page._visible && page._epoch===epoch && (!state.session.version || state.session.version()===version);
      const loaded=await loading;
      if(!active())return false;
      if(loaded!==true) {toast('刷新未完成，请重试');return false;}
      // Full-screen overlays have their own refresher; visible cards join the
      // page refresh so its completion message includes their data as well.
      if(platform && platform.nextTick)await new Promise(resolve=>platform.nextTick(resolve));
      if(!active())return false;
      const results=await Promise.allSettled(children().map(child=>child.onRefresh()));
      if(!active())return false;
      if(results.some(result=>result.status==='rejected' || result.value===false))throw Error('部分内容未刷新，请重试。');
      toast('已刷新','success');return true;
    } catch(error) {
      if(active()) {page.setData({refreshError:error.message || '刷新未完成，请重试。'});toast('刷新未完成，请重试');}
      return false;
    } finally {
      if(page._pullRefreshTask===task) {
        page._forceRefresh=false;page._pullRefreshTask=null;
        if(page._visible) {page.setData({pullRefreshing:false});stop();}
        flushUpdates(page);
      }
    }
  });
  page._pullRefreshTask=task;
  return task;
}
module.exports={loadOverview,runAction,hide,current,resultData,clearScope,refresh};
