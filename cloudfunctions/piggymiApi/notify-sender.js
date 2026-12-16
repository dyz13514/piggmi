// Choose one transport before reserving a message. Never replay a send on another
// transport after a timeout or an ambiguous SDK error.
function wireMessage({ touser, templateId, page, data, miniprogramState }) {
  return { touser, template_id: templateId, page, data, miniprogram_state: miniprogramState };
}

function rejection(code, phase) {
  const error = new Error(phase);
  error.phase = phase;
  if (Number.isSafeInteger(code) && code !== 0) error.errCode = code;
  return error;
}

async function post(url, body) {
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error('WeChat HTTP error');
  return response.json();
}

// The secret is supplied only by the server runtime. A warm instance shares
// token acquisition among concurrent requests, without persisting credentials.
function directSender(appid, secret, request = post, now = Date.now) {
  const base = 'https://api.weixin.qq.com/cgi-bin/';
  let token, expiresAt = 0, pending;
  async function getToken() {
    if (token && now() < expiresAt) return token;
    if (!pending) {
      pending = request(base + 'stable_token', {
        grant_type: 'client_credential', appid, secret, force_refresh: false
      }).then(result => {
        if (!result || typeof result.access_token !== 'string' || !result.access_token) {
          throw rejection(Number(result?.errcode), 'TOKEN');
        }
        expiresAt = now() + Math.max(0, Number(result.expires_in) - 300) * 1000;
        token = result.access_token;
        return token;
      }).finally(() => { pending = null; });
    }
    return pending;
  }
  return async payload => {
    let access;
    try { access = await getToken(); }
    catch (error) { throw rejection(error.errCode, 'TOKEN'); }
    const result = await request(base + 'message/subscribe/send?access_token=' + encodeURIComponent(access), wireMessage(payload));
    if (token === access && [40001,40014,42001].includes(Number(result?.errcode))) expiresAt = 0;
    return result;
  };
}

let direct;
function senderFor(cloud) {
  if (process.env.PIGGYMI_NOTIFY_TRANSPORT === 'https' && process.env.WX_APPSECRET) {
    if (!direct) direct = directSender('wx939892de89dfca16', process.env.WX_APPSECRET);
    return { channel: 'HTTPS', send: direct };
  }
  // wx-server-sdk 5 uses the gateway JSON path for callOpenAPI. The namespace
  // proxy uses the legacy multipart /admin endpoint that fails in this PG env.
  if (process.env.PIGGYMI_NOTIFY_TRANSPORT !== 'sdk' && process.env.CLOUDBASE_APIKEY && typeof cloud?.callOpenAPI === 'function') {
    return { channel: 'GATEWAY', async send(payload) {
      const response = await cloud.callOpenAPI({
        api: 'subscribeMessage.send', version: 'v2', data: wireMessage(payload)
      });
      return response?.result;
    }};
  }
  const api = cloud?.openapi?.subscribeMessage;
  if (typeof api?.send === 'function') return { channel: 'SDK', send: payload => api.send(payload) };
  return null;
}

function failureKind(error) {
  if (error?.phase === 'TOKEN') return 'TOKEN';
  const message = String(error?.errMsg || error?.message || '');
  if (/wxCloudApiToken|wxCloudbaseAccesstoken/i.test(message)) return 'MISSING_WX_AUTH';
  if (/permission|unauthori[sz]ed|denied|权限|604101/i.test(message)) return 'PERMISSION';
  if (/not supported|not implemented|unsupported|不支持/i.test(message)) return 'UNSUPPORTED';
  if (/timeout|timed out|超时/i.test(message)) return 'TIMEOUT';
  if (/ENOTFOUND|ECONN|fetch failed|network/i.test(message)) return 'NETWORK';
  return 'UNKNOWN';
}
module.exports = { senderFor, directSender, failureKind };
