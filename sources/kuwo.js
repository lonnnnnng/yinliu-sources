/*!
 * @name 音流·酷我音乐直连
 * @description 酷我 mobi.s 播放地址解析 + 畅听时长领取
 * @version 0.3.0
 * @author long
 * @license AGPL-3.0
 *
 * long: 只请求酷我客户端播放接口并按实际格式校验，避免把试听或低码率结果伪装成高音质。
 */
(() => {
  'use strict';

  const { EVENT_NAMES, on, send, request } = globalThis.lx;
  const API = 'https://mobi.kuwo.cn/mobi.s';
  // long: 畅听（看广告换时长）走 openapi 的 h5 变体。实测该变体不要求 kw_sign
  // （原生变体 freemium/* 会返回 miss sign），因此纯 JS 可调用。
  const FREEMODE = 'https://wapi.kuwo.cn/openapi/v1/user/freeMode/h5';
  const UA = 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
  // long: 只声明 web 明文路径实测能拿到的两档。flac 曾在表里，但该路径对
  // br=flac 一律回落 128k mp3（匿名与登录账号实测一致），保留会让用户选了必失败，
  // 因此不再向宿主声明；宿主会按声明的 320k 取最佳可用档。
  const QUALITY = {
    '128k': { br: '128kmp3', minimum: 128000, format: 'mp3' },
    '320k': { br: '320kmp3', minimum: 320000, format: 'mp3' },
  };
  const settings = { cookie: '', uid: '', sid: '' };
  const text = value => value == null ? '' : String(value).trim();
  // long: 畅听接口按 loginUid 记账，uid 必须来自本人登录 Cookie 或配置项。
  const cookieValue = (raw, key) => {
    const match = new RegExp('(?:^|;)\\s*' + key + '=([^;]*)').exec(raw || '');
    return match ? decodeURIComponent(match[1].trim()) : '';
  };
  // long: 畅听状态查询必须带 sid 与 loginUid，缺了服务端只会回 status=0/endTime=0
  // （这也是早前误判"状态读不回"的原因）。
  const accountSid = () => text(cookieValue(settings.cookie, 'sid')) || text(settings.sid);
  const accountUid = () => {
    const fromField = text(settings.uid);
    if (/^\d+$/.test(fromField) && fromField !== '0') return fromField;
    const fromCookie = text(cookieValue(settings.cookie, 'uid')) || text(cookieValue(settings.cookie, 'userid'));
    return /^\d+$/.test(fromCookie) && fromCookie !== '0' ? fromCookie : '';
  };
  const query = params => Object.keys(params).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]))).join('&');

  // long: 文案必须同时说明"领到了"和"对音质无效"——只报时长会让人以为能听高音质。
  const describeFreeMode = state => {
    if (!state) return '尚未读取畅听状态（需本人 uid，最好同时带 Cookie 里的 sid）。';
    const parts = [];
    if (state.active) {
      const left = state.endTime - Date.now();
      const h = Math.floor(left / 3600000), m = Math.floor((left % 3600000) / 60000);
      parts.push('服务端记账：畅听中，截止 ' + clock(state.endTime) + '（剩余 ' + (h ? h + ' 小时 ' : '') + m + ' 分钟）');
    } else {
      parts.push('服务端记账：当前无生效畅听（status=' + state.status + '）');
    }
    if (state.remainCount != null) parts.push('接口剩余可领次数 ' + state.remainCount);
    parts.push('注意：该记账只在本源之外生效，本源取址码率不受它影响');
    return parts.join('。') + '。';
  };
  on(EVENT_NAMES.showConfigView, async () => {
    // long: 只有确实有 uid 才联网，避免打开配置页就发请求；失败不影响打开。
    const state = accountUid() ? await readFreeModeState().catch(() => null) : null;
    return {
    title: '酷我音乐直连',
    config: [
      { key: 'cookie', type: 'password', title: '酷我 Cookie（取址可留空，领时长必填）', value: settings.cookie,
        description: 'Cookie 仅随请求发送给酷我。留空可匿名取址（多数曲目可播，音质受版权限制）；'
          + '「领取畅听时长」需要本人登录 Cookie 中的 uid 与 sid。' },
      { key: 'uid', type: 'input', title: '酷我 uid（可留空）', value: settings.uid,
        description: '留空时自动从 Cookie 的 uid 字段读取。畅听时长按 uid 记账，匿名无法领取。'
          + describeFreeMode(state) },
    ],
    onSave(values) {
      const cookie = text(values.cookie);
      if (/[\r\n]/.test(cookie) || cookie.length > 4096) return { result: false, message: 'Cookie 必须是单行且不超过 4096 字符' };
      settings.cookie = cookie;
      const uid = text(values.uid);
      if (uid && !/^\d+$/.test(uid)) return { result: false, message: '酷我 uid 必须是数字' };
      settings.uid = uid;
      return { result: true, message: '酷我配置已保存' };
    },
    };
  });

  const call = (url, options) => new Promise((resolve, reject) => request(url, {
    method: (options && options.method) || 'GET', timeout: 15000,
    headers: { 'User-Agent': UA, Referer: 'https://www.kuwo.cn/',
      ...(options && options.json ? { 'Content-Type': 'application/json' } : {}),
      ...(settings.cookie ? { Cookie: settings.cookie } : {}) },
    ...(options && options.body ? { body: JSON.stringify(options.body) } : {}),
  }, (error, response) => {
    if (error || !response || response.statusCode < 200 || response.statusCode >= 300) {
      // long: 带上状态码与固定文案便于定位，不回显 URL（可能含歌曲与账号参数）。
      const code = response ? response.statusCode : 0;
      reject(new Error('酷我请求失败' + (code ? '（HTTP ' + code + '）' : (error && error.message ? '（' + String(error.message).slice(0, 40) + '）' : ''))));
      return;
    }
    const raw = response.body;
    if (raw && typeof raw === 'object') { resolve(raw); return; }
    try { resolve(JSON.parse(String(raw))); }
    catch (_) { reject(new Error('酷我响应格式无法识别')); }
  }));
  const get = url => call(url);

  // long: openapi 公共参数。h5 变体不校验 kw_sign，但仍要求 kw_timestamp。
  const openapiQuery = uid => {
    const ts = String(Date.now());
    const sid = accountSid();
    const p = { user: uid || '0', android_id: '', prod: 'kwplayer_ar_12.2.6.0', corp: 'kuwo', newver: '3',
      vipver: '12.2.6.0', source: 'kwplayer_ar', p2p: '1', uid: uid || '0', apiversion: '59',
      version: '12.2.6.0', kw_timestamp: ts };
    // long: 状态查询与记账都按 (uid, sid) 定位；sid 缺失时服务端只回空壳。
    if (uid) p.loginUid = uid;
    if (sid) p.sid = sid;
    return Object.keys(p).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(p[k])).join('&');
  };
  // long: 一次只读查询：拿到服务端记账的畅听状态与剩余次数。
  const readFreeModeState = async () => {
    const uid = accountUid();
    if (!uid) return null;
    const [info, count] = await Promise.all([
      freeMode('info', uid).catch(() => null),
      freeMode('lastCount', uid).catch(() => null),
    ]);
    if (!info && !count) return null;
    const endTime = Number((info || {}).endTime) || 0;
    return {
      status: Number((info || {}).status) || 0,
      endTime,
      singleTime: Number((info || {}).singleTime) || 0,
      remainCount: count && count.num != null ? Number(count.num) : null,
      active: endTime > Date.now(),
    };
  };
  const freeMode = async (name, uid, options) => {
    const url = FREEMODE + '/' + name + '?srcType=cyp&apiv=1&' + openapiQuery(uid);
    const result = await call(url, options);
    if (Number(result.code) !== 200) {
      const code = Number(result.code) || 0;
      if (code === -1002) throw new Error('接口要求 kw_sign（原生签名），当前路径不可用');
      throw new Error('畅听接口返回 ' + code + '：' + text(result.msg || '未知错误'));
    }
    return result.data || {};
  };
  // long: 一次领取 = 上报一个 30 分钟块。实测不校验 adToken（传 default 即可），
  // 服务端按 loginUid 累计 useCount 并顺延 endTime；是否真正解锁音质仍需按账号实测。
  const claimFreeMode = async () => {
    const uid = accountUid();
    if (!uid) return { ok: false, message: '未配置本人 uid：畅听时长按账号记账，请先在 Cookie 或 uid 字段填写' };
    const before = await freeMode('lastCount', uid).catch(() => null);
    const body = { loginUid: Number(uid), status: 1, extraTime: '0', token: 'default', type: 4, rewardArray: [] };
    const data = await freeMode('switches', uid, { method: 'POST', body, json: true });
    const endTime = Number(data.endTime) || 0;
    const useCount = Number(data.useCount) || 0;
    const single = Number(data.singleTime) || 0;
    if (!(endTime > 0)) return { ok: false, message: '服务端未返回有效截止时间' };
    const remainMs = endTime - Date.now();
    const hours = Math.floor(remainMs / 3600000);
    const minutes = Math.floor((remainMs % 3600000) / 60000);
    return { ok: true, useCount, singleTime: single, endTime,
      message: '已领取 ' + single + ' 分钟，今日第 ' + useCount + ' 次；畅听截止 ' + clock(endTime)
        + '（剩余 ' + (hours ? hours + ' 小时 ' : '') + minutes + ' 分钟）'
        + (before && before.num != null ? '；接口剩余次数 ' + before.num : '') };
  };
  // long: 手写 UTC+8 格式化，不依赖 Intl，QuickJS 与 Node 结果一致。
  const clock = ms => {
    const pad = n => String(n).padStart(2, '0');
    const d = new Date(Number(ms) + 8 * 3600000);
    return pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  };

  send(EVENT_NAMES.inited, { status: true, sources: {
    // long: actions 声明 musicUrl 之外不额外暴露；claimRights 仅在宿主显式发起时处理。
    kw: { actions: ['musicUrl'], qualitys: Object.keys(QUALITY) },
  } });

  on(EVENT_NAMES.request, async payload => {
    // long: 显式领取动作仅供外部验证工具调用；音流的 request 事件固定是 musicUrl，
    // 手动领取与播放取址完全解耦，不改变播放路径行为。
    if (payload && payload.source === 'kw' && payload.action === 'claimRights') {
      const result = await claimFreeMode();
      if (!result.ok) throw new Error(result.message);
      return result.message;
    }
    if (payload.source !== 'kw' || payload.action !== 'musicUrl') throw new Error('仅处理音流酷我音乐歌曲');
    const music = payload.info && payload.info.musicInfo || {};
    const rid = text(music.songmid);
    const quality = QUALITY[text(payload.info.type)];
    if (!/^\d+$/.test(rid)) throw new Error('酷我歌曲 rid 无效');
    if (!quality) throw new Error('酷我不支持请求的音质');

    const params = {
      f: 'web', source: 'kwplayercar_ar_6.0.0.9_B_jiakong_vh.apk', from: 'PC',
      type: 'convert_url_with_sign', br: quality.br, rid,
      user: 'C_APK_guanwang_' + Date.now() + '314159',
    };
    const result = await get(API + '?' + query(params));
    const data = result && result.data || {};
    const url = text(data.url);
    const actualFormat = text(data.format).toLowerCase().replace(/^\./, '');
    const reportedBitrate = Number(data.bitrate || 0);
    // long: 酷我此接口通常用 kbps 数值返回码率，统一成 bps 后才能正确拒绝降档音源。
    const bitrate = reportedBitrate > 0 && reportedBitrate < 10000 ? reportedBitrate * 1000 : reportedBitrate;
    if (!url || !/^https?:\/\//i.test(url)) throw new Error('酷我未返回可播放地址');
    if (actualFormat && actualFormat !== quality.format) throw new Error('酷我返回格式与请求音质不符');
    if (bitrate && bitrate < quality.minimum) throw new Error('酷我返回码率低于请求档位');
    return url;
  });
})();
