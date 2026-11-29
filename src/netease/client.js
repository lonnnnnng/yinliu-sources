import { createCodec } from './codec.js';

const ORIGIN = 'https://interface3.music.163.com';
const DUN_ORIGIN = 'https://ac.dun.163yun.com/v3/b?pn=YD00000558929251';
const PLAYER_PATH = '/api/song/enhance/player/url/v1';
const RIGHTS_PATH = '/api/ad/homepage/free/tab/extend/v2';
const AD_PATH = '/api/ad/get';
const GAIN_PATH = '/api/ad/listening/rights/gain';
const AD_POSITION = '["400002_0"]';
const USER_AGENT = 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36';
// long: 领取广告权益要连续走 注册/广告/领取/取址 四步，预算比纯取址放宽；超时由每次请求 10 秒上限叠加控制。
const OPERATION_BUDGET_MS = 40000;
// long: 音流按源声明档位请求。网易按账号/曲目权益回档，请求高档不等于拿到高档：
// 非会员账号下 VIP 曲最高 128k；免费/无版权限制曲即使请求 standard 也可能给 FLAC。
// 实测（20 首样本）standard 有 3 首直接返回 FLAC，exhigh 有 6 首 320k + 3 首 FLAC。
const QUALITY_LEVEL = { '128k': 'standard', '320k': 'exhigh', flac: 'lossless', flac24bit: 'hires' };
const QUALITY_MIN_BR = { '128k': 128000, '320k': 320000, flac: 320000, flac24bit: 320000 };
const MAX_CLAIM_TIMES = 5;
const CLAIM_COOLDOWN_MS = 3000;
const trim = value => value == null ? '' : String(value).trim();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const parseCookie = cookie => {
  const values = Object.create(null);
  for (const part of cookie.split(';')) {
    const at = part.indexOf('=');
    if (at > 0) values[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return values;
};
const maybeJson = value => {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string' || !value.trim()) return {};
  try { return JSON.parse(value) || {}; } catch (_) { return {}; }
};

export function createNeteaseClient(lx) {
  const codec = createCodec(lx.utils);
  let cookie = '', session = null, generation = 0, localDevice = '', lastRights = null, lastClaim = null;
  let lastLogin = { state: 'unknown', code: 0, checkedAt: 0 };
  let claimAt = 0;
  const state = { autoClaim: true, claimTimes: 1, strictQuality: false };
  const configure = (value, options = {}) => {
    const next = trim(typeof value === 'string' ? value : options.cookie);
    if (/[\r\n\x00-\x1f\x7f]/.test(next) || next.length > 4096) throw new Error('Cookie 必须是单行且不超过 4096 字符');
    if (next !== cookie) { cookie = next; session = null; generation++; localDevice = ''; }
    if (options.autoClaim !== undefined) state.autoClaim = options.autoClaim !== false && options.autoClaim !== '关闭';
    if (options.strictQuality !== undefined) state.strictQuality = options.strictQuality === true || options.strictQuality === '开启';
    if (options.claimTimes !== undefined) {
      const times = Number(options.claimTimes);
      if (!Number.isInteger(times) || times < 0 || times > MAX_CLAIM_TIMES) {
        throw new Error('自动补领次数需为 0–' + MAX_CLAIM_TIMES + ' 的整数');
      }
      state.claimTimes = times;
    }
  };
  const context = () => {
    const parsed = parseCookie(cookie);
    if (!localDevice) localDevice = 'yinliu-' + lx.utils.buffer.bufToString(codec.random(16), 'hex');
    const device = parsed.deviceId || parsed.sDeviceId || localDevice;
    // long: 请求快照绑定一次账号配置，切换账号后旧响应不能作为新账号的成功结果。
    return { cookie, parsed, device, generation, deadline: Date.now() + OPERATION_BUDGET_MS };
  };
  const current = ctx => { if (ctx.generation !== generation) throw new Error('网易云账号已切换，请重新播放'); };
  const http = (ctx, target, options) => new Promise((resolve, reject) => {
    current(ctx);
    const timeout = Math.min(10000, ctx.deadline - Date.now());
    if (timeout <= 0) { reject(new Error('网易云请求超时')); return; }
    let cancel, settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    // long: 与宿主超时共同限时，取消后忽略迟到回调；任何异常都不附带 Cookie、正文或媒体 URL。
    const timer = setTimeout(() => { finish(new Error('网易云请求超时')); if (cancel) cancel(); }, timeout);
    const url = /^https?:\/\//i.test(target) ? target : ORIGIN + target;
    try {
      cancel = lx.request(url, { method: 'POST', timeout, ...options }, (error, response, body) => {
        if (error || !response) { finish(new Error('网易云网络请求失败')); return; }
        try { current(ctx); } catch (error) { finish(error); return; }
        if (response.statusCode !== 200) { finish(new Error('网易云接口 HTTP ' + Number(response.statusCode))); return; }
        finish(null, body == null ? response.body : body);
      });
    } catch (_) { finish(new Error('网易云请求无法发起')); }
  });
  const json = body => {
    if (body && typeof body === 'object' && !ArrayBuffer.isView(body)) return body;
    try { return JSON.parse(String(body)); } catch (_) { throw new Error('网易云响应格式无法识别'); }
  };
  const register = async ctx => {
    const nonce = Array.from(codec.random(16), byte => byte % 10).join(''), timestamp = String(Date.now());
    const result = json(await http(ctx, '/api/bsr/sk/get', {
      form: { appVersion: '9.5.61', currentKeyVersion: '', deviceId: ctx.device, nonce, os: 'android', requestType: 'active',
        signature: codec.signature(timestamp, nonce), t1: '', t2: '', timestamp, uid: '' },
      // long: 密钥登记只携带设备 Cookie，账号登录态仅发送给播放/权益接口。
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT,
        Cookie: 'deviceId=' + encodeURIComponent(ctx.device) },
    }));
    const key = codec.decodeRegistration(result, nonce);
    current(ctx);
    session = { key, expires: Date.now() + 30 * 60000, generation: ctx.generation };
    return key;
  };
  const xeapi = async (ctx, path, data, extraHeaders = {}) => {
    if (!ctx.parsed.MUSIC_U) throw new Error('请配置本人网易云 MUSIC_U 登录态');
    const key = session && session.generation === ctx.generation && session.expires > Date.now() ? session.key : await register(ctx);
    let result;
    try {
      result = codec.decode(await http(ctx, '/xeapi/' + path.slice(5), {
        binary: true, form: codec.encode(data, key),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8', 'User-Agent': USER_AGENT,
          'X-Client-Enc-State': 'ENCRYPTED', 'x-aeapi': 'true', 'x-deviceid': ctx.device, 'x-sdeviceid': ctx.device,
          'x-os': 'android', 'x-osver': '16', 'x-appver': '9.5.61', 'x-music-u': ctx.parsed.MUSIC_U, Cookie: ctx.cookie,
          ...extraHeaders },
      }));
    } catch (error) { if (generation === ctx.generation) session = null; throw error; }
    // long: 业务或密钥异常留给下一次用户播放重新登记，不自动回退到可能只返回试听的 EAPI。
    if (Number(result.code) !== 200) { session = null; throw new Error('网易云 XEAPI 未授权本次请求，请检查登录态与权益'); }
    return result;
  };
  const anonymous = async (ctx, songId, level) => {
    const body = JSON.stringify({ ids: [Number(songId)], level, encodeType: 'flac',
      header: JSON.stringify({ os: 'pc', appver: '', osver: '', deviceId: 'yinliu-js', requestId: 'yinliu-js' }) });
    const digest = lx.utils.crypto.md5('nobody' + PLAYER_PATH + 'use' + body + 'md5forencrypt');
    const encrypted = lx.utils.crypto.aesEncrypt(PLAYER_PATH + '-36cd479b6b5-' + body + '-36cd479b6b5-' + digest,
      'aes-128-ecb', 'e82ckenh8dichen8', '');
    return json(await http(ctx, '/eapi/song/enhance/player/url/v1', {
      form: { params: lx.utils.buffer.bufToString(encrypted, 'hex') },
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://music.163.com/', 'User-Agent': USER_AGENT },
    }));
  };
  // long: 到期时间手写 UTC+8 格式化，不依赖 Intl；QuickJS 与 Node 结果一致。
  const pad = n => String(n).padStart(2, '0');
  const clockTime = value => {
    if (!(value > 0)) return '未知';
    const date = new Date(Number(value) + 8 * 3600000);
    return date.getUTCFullYear() + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate()) +
      ' ' + pad(date.getUTCHours()) + ':' + pad(date.getUTCMinutes());
  };
  // long: 权益查询必须独立于登录探测：播放路径只需要"还剩多少分钟"，
  // 让它依赖 profile 探测会把一个额外接口的失败扩散成播放失败。
  const readRights = async () => {
    const result = await xeapi(context(), RIGHTS_PATH, { entrance: 'FREE_LISTEN_RN' });
    const data = result.data || {};
    // long: 只返回验收必需的权益字段，不输出服务端附带的账号、活动 token 或完整入口 URL。
    lastRights = { code: Number(result.code), status: ['INIT', 'UNLOCK', 'LOCK'].includes(data.status) ? data.status : 'UNKNOWN',
      rightsRemainingTime: Math.max(0, Number(data.rightsRemainingTime) || 0),
      rightsEndTime: Math.max(0, Number(data.rightsEndTime) || 0), receivedAt: Date.now() };
    return lastRights;
  };
  const VIP_PATH = '/api/music-vip-membership/client/vip/info';
  // long: 配置页的"检测"动作：一次性把登录态、会员身份、免费听余额都读出来给人看。
  // 与 probeStatus 分开，因为这里要发 3 个请求且只在用户显式触发时执行，不能进播放路径。
  const probeAccount = async overrideCookie => {
    if (typeof overrideCookie === 'string') {
      const next = trim(overrideCookie);
      if (next !== cookie) { cookie = next; session = null; generation++; localDevice = ''; }
    }
    const ctx = context();
    const lines = [];
    if (!ctx.parsed.MUSIC_U) {
      return { ok: false, lines: ['未配置 MUSIC_U，当前为匿名模式：VIP 曲只能试听'] };
    }
    // 1) 登录态
    try {
      const r = await xeapi(ctx, PROFILE_PATH, {});
      const profile = (r.data && r.data.profile) || r.profile || null;
      const uid = Number((profile && profile.userId) || 0);
      if (!(uid > 0)) return { ok: false, lines: ['登录已失效：账号接口未返回 userId，请重新配置 MUSIC_U'] };
      lines.push('账号：' + trim(profile.nickname || '(无昵称)') + '（UID ' + uid + '）');
    } catch (error) {
      const code = Number((error && error.code) || 0);
      return { ok: false, lines: [code === 301 ? '登录已失效（301 未登录），请重新配置 MUSIC_U'
        : '登录态未能确认（code=' + code + '），可能是网络或密钥异常，请重试'] };
    }
    // 2) 会员身份
    try {
      const r = await xeapi(ctx, VIP_PATH, {});
      const d = r.data || {};
      const assoc = d.associator || {};
      const expire = Number(assoc.expireTime) || 0;
      const level = Number(d.redVipLevel) || 0;
      const now = Date.now();
      if (expire > now) {
        lines.push('会员：黑胶 VIP V' + level + '，到期 ' + clockTime(expire) + '（有效）');
      } else if (expire > 0) {
        lines.push('会员：已过期（' + clockTime(expire) + ' 到期，等级 V' + level + ' 为历史值）');
      } else {
        lines.push('会员：非会员');
      }
    } catch (_) { lines.push('会员：读取失败'); }
    // 3) 免费听余额
    try {
      const rights = await readRights();
      const minutes = Math.floor(rights.rightsRemainingTime / 60000);
      lines.push(minutes > 0
        ? '免费听：剩余 ' + Math.floor(minutes / 60) + ' 小时 ' + (minutes % 60) + ' 分钟（到期 ' + clockTime(rights.rightsEndTime) + '）'
        : '免费听：已用尽');
    } catch (_) { lines.push('免费听：读取失败'); }
    // 4) 实测档位上限：请求无损，按实际返回码率说明"能听到什么"
    // long: 这一步是检测功能的核心差异点——免费听只决定"能否完整播放"，
    // 会员身份才决定"给多高码率"，两者常被混为一谈。
    try {
      const r = await xeapi(ctx, PLAYER_PATH, { ids: '[16593584]', level: 'lossless', encodeType: 'flac' });
      const item = (r.data || [])[0] || {};
      const br = Number(item.br) || 0;
      const secs = Math.round((Number(item.time) || 0) / 1000);
      const tier = br >= 900000 ? 'FLAC 无损' : br >= 320000 ? '320k' : br >= 128000 ? '128k' : '未知';
      lines.push('实测《National Anthem》请求无损 → 实际 ' + tier + '（' + Math.round(br / 1000) + 'kbps，' +
        secs + ' 秒' + (secs >= 200 ? '，完整曲' : '，疑似试听') + '）');
    } catch (_) { lines.push('档位实测：请求失败'); }
    lines.push('结论：免费听额度只决定能否播放完整曲，不提升码率；高码率需要有效黑胶会员');
    return { ok: true, lines };
  };
  // long: 配置页要显示"未登录 / 登录失效 / 正常"，需要一个真实探测点。
  // 实测：权益接口对失效 token 仍返回 code=200 + 空 data，无法区分；账号详情接口才有 userProfile 可判定。
  // 两者都用 XEAPI，不额外引入 weapi 加密，也不消耗任何权益。
  const PROFILE_PATH = '/api/nuser/account/get';
  const probeStatus = async overrideCookie => {
    // long: 配置对话框是 restoreConfiguration=false 的独立实例，保存当下 settings.cookie 还是旧的；
    // onSave 传入 values.cookie 才能探测"用户刚填的这个"，否则标题永远显示保存前的状态。
    if (typeof overrideCookie === 'string') {
      const next = trim(overrideCookie);
      if (next !== cookie) { cookie = next; session = null; generation++; localDevice = ''; }
    }
    const ctx = context();
    if (!ctx.parsed.MUSIC_U) {
      lastLogin = { state: 'anonymous', code: 0, checkedAt: Date.now() };
      return lastLogin;
    }
    try {
      const profileResult = await xeapi(ctx, PROFILE_PATH, {});
      const profile = (profileResult.data && profileResult.data.profile) || profileResult.profile || null;
      const uid = Number((profile && profile.userId) || 0);
      lastLogin = uid > 0
        ? { state: 'valid', uid, nickname: trim((profile && profile.nickname) || ''), checkedAt: Date.now() }
        : { state: 'expired', code: Number(profileResult.code) || 0, checkedAt: Date.now() };
    } catch (error) {
      // long: 301 是明确的未登录；其它异常（网络/密钥）标"待确认"，避免把临时故障误报成登录失效。
      const code = Number((error && error.code) || 0);
      lastLogin = { state: code === 301 ? 'expired' : 'unknown', code, checkedAt: Date.now() };
    }
    // long: 只有确认登录有效才查权益，避免失效账号反复制造无意义的失败请求。
    if (lastLogin.state === 'valid') {
      await readRights().catch(() => null);
    }
    return lastLogin;
  };
  // long: 易盾 v3 反作弊 token 是广告接口的必需头；取不到时仍试一次，由服务端决定是否放行。
  const antiCheatToken = async ctx => {
    try {
      const body = await http(ctx, DUN_ORIGIN, { method: 'GET', headers: { 'User-Agent': USER_AGENT } });
      const text = typeof body === 'string' ? body : lx.utils.buffer.bufToString(new Uint8Array(body), 'utf8');
      const match = text.match(/null\(\[(\d+),\d+,"([^"]+)"\]\)/);
      return match && match[1] === '200' ? match[2] : '';
    } catch (_) { return ''; }
  };
  // long: 领取一次广告免费听时长。协议字段取自客户端 AdvertisingRights 请求体，未拿到的可选字段一律不传。
  const claimOnce = async ctx => {
    const token = await antiCheatToken(ctx);
    const headers = token ? { 'X-antiCheatToken': token } : {};
    const ad = Object.values((await xeapi(ctx, AD_PATH, { type_ids: AD_POSITION }, headers)).ads || {})[0];
    if (!ad) return { flag: false, minutes: 0, message: '广告位暂无可用权益' };
    const contextInfo = maybeJson(ad.extJson).contextInfo || {};
    if (!contextInfo.req_id) return { flag: false, minutes: 0, message: '广告缺少请求标识' };
    const rights = maybeJson(ad.generalRightsInfo);
    const stamp = Date.now();
    const method = Number(rights.rightsGainMethod) || 2;
    const params = {
      reqUid: contextInfo.req_id,
      exposureTime: stamp,
      clickTime: stamp,
      playContinuously: false,
      creativeType: Number(ad.creativeType) || 36,
      rightsGainMethod: method,
      generalRightsInfo: typeof ad.generalRightsInfo === 'string' ? ad.generalRightsInfo : JSON.stringify(rights),
      contextInfo: JSON.stringify(contextInfo),
    };
    for (const key of ['extraRightsType', 'source', 'rightsGainType', 'rightsGainDuration', 'extraRightsGainMethod',
      'extraRightsGainDuration', 'nextRightsGainDuration']) {
      if (rights[key] !== undefined && rights[key] !== null && rights[key] !== '') params[key] = rights[key];
    }
    if (method === 3 || method === 6) params.sniffTime = stamp;
    const result = await xeapi(ctx, GAIN_PATH, { reqParam: JSON.stringify(params) }, headers);
    const data = result.data || {};
    return { flag: data.gainFlag === true, minutes: Math.max(0, Number(data.gainRightsDuration) || 0),
      unit: data.rightsDurationUnit || '', message: data.showContent || '', upper: data.rightsUpperLimit === true };
  };
  // 返回本次自动补领的累计结果，供配置页回显；失败不抛出，交给调用方决定是否继续报试听。
  const claimFreeListen = async ctx => {
    if (!state.autoClaim) return { skipped: 'disabled', minutes: 0 };
    if (state.claimTimes <= 0) return { skipped: 'times', minutes: 0 };
    if (Date.now() - claimAt < CLAIM_COOLDOWN_MS) return { skipped: 'cooldown', minutes: 0 };
    claimAt = Date.now();
    let minutes = 0, times = 0, error = '';
    for (let i = 0; i < state.claimTimes; i++) {
      let outcome;
      try { outcome = await claimOnce(ctx); }
      catch (err) { error = err && err.message ? err.message : '广告权益领取失败'; break; }
      if (!outcome.flag) { error = outcome.message || '广告权益未发放'; break; }
      minutes += outcome.minutes; times++;
      if (outcome.upper) { error = '已达本活动上限'; break; }
    }
    lastClaim = { times, minutes, error, at: Date.now() };
    return { times, minutes, error };
  };
  // long: 文案同时说明“为什么不能放”（试听/时长不足）和“下一步做什么”，并带上本轮自动领取结果。
  const describeRights = (snapshot, claim) => {
    const base = snapshot
      ? '网易云只返回试听或时长不完整（免费听剩余 ' + Math.floor(snapshot.rightsRemainingTime / 60000) + ' 分钟，到期 ' +
        clockTime(snapshot.rightsEndTime) + '）'
      : '网易云只返回试听或时长不完整';
    if (claim && claim.minutes > 0) return base + '：已自动领取 ' + claim.minutes + ' 分钟，仍不足以播放该曲，请稍后重试或改用其他源';
    if (claim && claim.error) return base + '：自动领取失败（' + claim.error + '），可在网易云 App 内看完广告后重新播放';
    return base + '：完成一次广告领取后重新播放即可';
  };
  return {
    configure,
    async resolve(songId, expectedSeconds = 0, requested = '128k') {
      if (!/^[1-9]\d*$/.test(String(songId)) || !Number.isSafeInteger(Number(songId))) throw new Error('网易云歌曲 ID 无效');
      const level = QUALITY_LEVEL[requested] || 'standard';
      const minBr = QUALITY_MIN_BR[requested] || 128000;
      const ctx = context();
      const logged = !!ctx.parsed.MUSIC_U;
      const preview = item => item.freeTrialInfo != null || item.freeTrial === true || item.freeTrial === 1 ||
        !(Number(item.time) > 0) || (expectedSeconds > 0 && Number(item.time) < expectedSeconds * 850);
      const pick = async () => {
        const result = logged
          ? await xeapi(ctx, PLAYER_PATH, { ids: '[' + songId + ']', level, encodeType: 'flac' })
          : await anonymous(ctx, songId, level);
        current(ctx);
        const value = Array.isArray(result.data) ? result.data[0] : null;
        const address = trim(value && value.url);
        if (Number(result.code) !== 200 || !value || (value.code != null && Number(value.code) !== 200) ||
            !/^https?:\/\//i.test(address) || (value.id != null && String(value.id) !== String(songId))) throw new Error('网易云没有返回该曲可播放地址');
        return value;
      };
      let item = await pick();
      // long: 试听结果先读实时权益：刚领到的分钟数常需紧接着重取一次才返回完整地址，避免把已到账当成没领到。
      if (logged && preview(item)) {
        let rights = await readRights().catch(() => null);
        if (rights && rights.rightsRemainingTime > 0) item = await pick();
        let claim = null;
        if (preview(item) && logged) {
          claim = await claimFreeListen(ctx);
          if (claim.times) {
            // long: 领取成功后短暂让出事件循环，服务端权益入账有毫秒级延迟时也能拿到完整地址。
            await pause(300);
            item = await pick();
            rights = await readRights().catch(() => rights);
          }
        }
        if (preview(item)) throw new Error(describeRights(rights, claim));
      }
      if (!logged && preview(item)) throw new Error('网易云返回试听或时长不完整，请配置本人登录态和免费听权益');
      const url = trim(item.url);
      const bitrate = Number(item.br);
      if (!(bitrate >= 128000)) throw new Error('网易云返回音质低于 128k，无法播放');
      // long: 想听 320k 但账号/曲目权益只给 128k 时，默认仍返回可播地址（音流高档失败不会自动降档），
      // 但把实际码率写进 summary，配置页与日志可核对；开启严格校验则改为报错让音流换源。
      if (bitrate < minBr) {
        if (state.strictQuality) {
          throw new Error('网易云只返回 ' + Math.round(bitrate / 1000) + 'k，低于请求的 ' + requested +
            '（该曲目或账号不含此档位权益）');
        }
        return { url, degraded: true, summary: { songId: String(songId), protocol: logged ? 'xeapi' : 'eapi',
          requested, actualBitrate: bitrate, timeMs: Number(item.time), bitrate, preview: false, degraded: true } };
      }
      return { url, summary: { songId: String(songId), protocol: logged ? 'xeapi' : 'eapi',
        requested, actualBitrate: bitrate, timeMs: Number(item.time), bitrate, preview: false } };
    },
    claimFreeListen: () => claimFreeListen(context()),
    // long: 供验证器手动触发的显式领取；忽略冷却与次数配置，一次只领一次。
    // 音流的 request 事件只发 musicUrl，永远不会走到这里，因此不影响自动领取逻辑。
    manualClaim: async () => {
      const ctx = context();
      if (!ctx.parsed.MUSIC_U) return { ok: false, message: '未配置 MUSIC_U，无法领取' };
      const outcome = await claimOnce(ctx);
      if (!outcome.flag) return { ok: false, message: outcome.message || '广告权益未发放' };
      return { ok: true, minutes: outcome.minutes, upper: outcome.upper === true,
        message: '已领取 ' + outcome.minutes + ' 分钟' + (outcome.upper ? '（已达今日上限）' : '') };
    },
    // 手动查询当前余额，供领取后回显。
    manualRights: async () => {
      try { return await readRights(); } catch (error) { return null; }
    },
    queryRights: readRights,
    // long: 同步读取最近一次真实查询结果，供配置页展示；没有数据时明确返回 null。
    rightsStatus: () => lastRights,
    claimStatus: () => lastClaim,
    // long: 配置页打开时同步读取，避免等网络；refreshStatus 由调用方显式触发时才发请求。
    loginStatus: () => lastLogin,
    // long: 配置页"检测"动作的入口；只有用户显式触发才会调用，播放路径不依赖它。
    probeAccount,
    // long: 只判断 Cookie 里有没有 MUSIC_U，不发请求；标题在无网络时也能正确显示"未登录"。
    cookieHasUser: () => !!parseCookie(cookie).MUSIC_U,
    // long: 传 cookie 时先切到该 Cookie 再探测，供 onSave 立即拿到真实状态；不传则用当前配置。
    refreshStatus: async overrideCookie => {
      const login = await probeStatus(typeof overrideCookie === 'string' ? overrideCookie : undefined);
      return { login, rights: lastRights };
    },
    settings: () => ({ autoClaim: state.autoClaim, claimTimes: state.claimTimes, strictQuality: state.strictQuality }),
  };
}
