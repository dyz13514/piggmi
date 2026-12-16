const cloud = require('wx-server-sdk');
const { createHandler } = require('./handler.js');
const { runTimer } = require('./notify-timer.js');
const env = 'piggymi-d3g7ycx1a7f9defd7';
cloud.init({ env });
exports.main = async event => {
  // 定时触发器（config.json）每天早晨运行通知提醒；没有微信身份，与普通动作分开处理。
  const source=cloud.getWXContext().SOURCE;
  if (event && (event.Type === 'Timer' || event.TriggerName)) {
    if(source!=='wx_trigger' || event.Type!=='Timer' || event.TriggerName!=='notifyDaily')return {ok:false,error:{code:'UNAUTHORIZED',message:'无效的定时任务来源。'}};
    try { return await runTimer({ cloud, db: cloud.database() }); }
    catch (error) {
      console.error('piggymiApi notify timer failed', error.code || error.errCode || error.name || 'Error');
      return { ok: false, error: 'TIMER_FAILED' };
    }
  }
  return createHandler({ cloud, db: cloud.database(), env, appId: 'wx939892de89dfca16' })(event);
};
