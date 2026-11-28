import { createCodec } from './codec.js';

const ORIGIN = 'https://interface3.music.163.com';
const PLAYER_PATH = '/api/song/enhance/player/url/v1';
const RIGHTS_PATH = '/api/ad/homepage/free/tab/extend/v2';
const USER_AGENT = 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36';
// long: 发布验证器只查询已有权益与播放地址，网络失败由有限超时收口。
const OPERATION_BUDGET_MS = 40000;
// long: 音流按源声明档位请求。网易按账号/曲目权益回档，请求高档不等于拿到高档：
// 非会员账号下 VIP 曲最高 128k；免费/无版权限制曲即使请求 standard 也可能给 FLAC。
// 实测（20 首样本）standard 有 3 首直接返回 FLAC，exhigh 有 6 首 320k + 3 首 FLAC。
const QUALITY_LEVEL = { '128k': 'standard', '320k': 'exhigh', flac: 'lossless', flac24bit: 'hires' };
const QUALITY_MIN_BR = { '128k': 128000, '320k': 320000, flac: 320000, flac24bit: 320000 };
const trim = value => value == null ? '' : String(value).trim();
const parseCookie = cookie => {
  const values = Object.create(null);
  for (const part of cookie.split(';')) {
    const at = part.indexOf('=');
    if (at > 0) values[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return values;
};
export function createNeteaseClient(lx) {
  const codec = createCodec(lx.utils);
  let cookie = '', session = null, generation = 0, localDevice = '', lastRights = null;
  let lastLogin = { state: 'unknown', code: 0, checkedAt: 0 };
  const state = { strictQuality: false };
  const configure = (value, options = {}) => {
    const next = trim(typeof value === 'string' ? value : options.cookie);
    if (/[\r\n\x00-\x1f\x7f]/.test(next) || next.length > 4096) throw new Error('Cookie 必须是单行且不超过 4096 字符');
    if (next !== cookie) { cookie = next; session = null; generation++; localDevice = ''; }
    if (options.strictQuality !== undefined) state.strictQuality = options.strictQuality === true || options.strictQuality === '开启';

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
        if (preview(item)) throw new Error('网易云仅返回试听，请检查账号和曲目权益');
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
    queryRights: readRights,
    // long: 同步读取最近一次真实查询结果，供配置页展示；没有数据时明确返回 null。
    rightsStatus: () => lastRights,
    // long: 配置页打开时同步读取，避免等网络；refreshStatus 由调用方显式触发时才发请求。
    loginStatus: () => lastLogin,
    // long: 只判断 Cookie 里有没有 MUSIC_U，不发请求；标题在无网络时也能正确显示"未登录"。
    cookieHasUser: () => !!parseCookie(cookie).MUSIC_U,
    // long: 传 cookie 时先切到该 Cookie 再探测，供 onSave 立即拿到真实状态；不传则用当前配置。
    refreshStatus: async overrideCookie => {
      const login = await probeStatus(typeof overrideCookie === 'string' ? overrideCookie : undefined);
      return { login, rights: lastRights };
    },
    settings: () => ({ strictQuality: state.strictQuality }),
  };
}
