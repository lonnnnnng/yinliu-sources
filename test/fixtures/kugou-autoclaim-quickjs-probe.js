/*!
 * @name 酷狗自动补领离线验收
 * @description 仅用模拟账号及响应测试QuickJS，不请求网络，不领取真实权益
 * @version 0.2.0
 * @author long
 */
(() => {
  'use strict';
  const realLx=globalThis.lx;
  const passed=[];
  const audio='https://fixture.invalid/full.mp3';
  const cookie='token=fixture-secret;userid=123;KUGOU_API_MID=456;dfid=fixture-dfid';
  let clock=Date.parse('2026-11-27T04:00:00Z');
  const probeNow=()=>clock;
  const day=(offset=0)=>new Date(clock+8*3600000+offset*86400000).toISOString().slice(0,10);
  const assert=(condition,name)=>{if(!condition)throw new Error(name);};
  const parseQuery=url=>{
    const result={};for(const pair of (url.split('?')[1]||'').split('&')){const at=pair.indexOf('=');if(at>=0)result[decodeURIComponent(pair.slice(0,at))]=decodeURIComponent(pair.slice(at+1));}return result;
  };
  const loadSource=probeLx=>{
/*!
 * @name 音流·酷狗概念直连
 * @description 酷狗直连取址，支持使用时按需补领概念版 VIP
 * @version 0.2.0
 * @author long
 * @license AGPL-3.0
 *
 * long: 协议参考 guohuiyuan/music-lib（AGPL-3.0）与
 * MakcRe/KuGouMusicApi（MIT）；来源、提交及许可见同目录 THIRD_PARTY.md。
 */
(() => {
  'use strict';

  const { EVENT_NAMES, on, send, request, utils } = probeLx;
  const SIGN_SALT = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';
  const KEY_SALT = '185672dd44712f60bb1736df5a377e82';
  const QUALITY = { '128k': '128', '320k': '320', flac: 'flac' };
  const UA = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi';
  const settings = { cookie: '', mid: '', dfid: '', autoClaim: '开启' };
  const randomHex = size => Array.from(utils.crypto.randomBytes(size), byte => byte.toString(16).padStart(2, '0')).join('');
  const guidBytes = Array.from(utils.crypto.randomBytes(16));
  guidBytes[6] = (guidBytes[6] & 0x0f) | 0x40;
  guidBytes[8] = (guidBytes[8] & 0x3f) | 0x80;
  // long: 与 Node 项目的设备 MID 一样从 UUID 的 MD5 转十进制，不依赖 Node 或浏览器全局对象。
  const guidHex = guidBytes.map(byte => byte.toString(16).padStart(2, '0'));
  const anonymousGuid = [guidHex.slice(0, 4).join(''), guidHex.slice(4, 6).join(''), guidHex.slice(6, 8).join(''), guidHex.slice(8, 10).join(''), guidHex.slice(10).join('')].join('-');
  const anonymousMid = BigInt('0x' + utils.crypto.md5(anonymousGuid)).toString(10);
  let registeredDfid = '';
  let registration = null;
  const text = value => value == null ? '' : String(value).trim();
  // long: 同一宿主会话重载脚本仍复用设备登记；缓存键只存账号与 MID/GUID 的摘要，切换账号时不串用 dfid。
  const deviceCache = globalThis.__yinliu_kugou_device_cache__ || { identity: '', dfid: '' };
  globalThis.__yinliu_kugou_device_cache__ = deviceCache;

  const parseCookie = value => {
    const result = Object.create(null);
    for (const part of value.split(';')) {
      const equals = part.indexOf('=');
      if (equals > 0) result[part.slice(0, equals).trim()] = part.slice(equals + 1).trim();
    }
    return result;
  };

  const account = () => {
    const cookie = parseCookie(settings.cookie);
    return {
      token: text(cookie.token),
      userid: text(cookie.userid) || '0',
      mid: settings.mid || text(cookie.KUGOU_API_MID || cookie.mid) || anonymousMid,
      guid: text(cookie.KUGOU_API_GUID) || anonymousGuid,
      dfid: settings.dfid || text(cookie.dfid) || registeredDfid || '-',
    };
  };

  // long: Cookie 只在配置界面保存，不写入脚本、日志或第三方服务器；匿名配置同样可以保存。
  on(EVENT_NAMES.showConfigView, () => ({
    title: '酷狗概念直连（登录可选）',
    config: [
      { key: 'cookie', type: 'password', title: '概念版 Cookie（可留空）', value: settings.cookie,
        description: '留空先用匿名接口。已有个人登录态时可填 token=…;userid=…;KUGOU_API_MID=…;dfid=…，不需要密码。' },
      { key: 'mid', type: 'input', title: '设备 MID（可留空）', value: settings.mid,
        description: '留空自动生成会话设备。复用已有 dfid 时请填写与其配对的 MID，或放在 Cookie 内。' },
      { key: 'dfid', type: 'input', title: '设备 dfid（可留空）', value: settings.dfid,
        description: '留空时匿名请求可自动登记设备，标识仅在当前运行会话复用；也可手动填本人的 MID / dfid 配对。' },
      { key: 'autoClaim', type: 'input', title: '使用时自动补领 VIP（开启/关闭）', value: settings.autoClaim,
        description: '已登录时生效：未来 7 天不足则每次最多补 3 天；额度不足即停。每会话每日检查一次，重启后按服务器日历去重。' },
    ],
    onSave(values) {
      const toggle = text(values.autoClaim == null ? settings.autoClaim : values.autoClaim).toLowerCase();
      if (!['开启', '关闭', 'on', 'off', 'true', 'false', '1', '0'].includes(toggle)) {
        return { result: false, message: '自动补领请填写“开启”或“关闭”' };
      }
      const next = { cookie: text(values.cookie), mid: text(values.mid), dfid: text(values.dfid),
        autoClaim: ['开启', 'on', 'true', '1'].includes(toggle) ? '开启' : '关闭' };
      if (/[\r\n]/.test(next.cookie) || next.cookie.length > 4096) {
        return { result: false, message: 'Cookie 必须是单行，长度不超过 4096 字符' };
      }
      const parsed = parseCookie(next.cookie);
      if (Boolean(parsed.token) !== Boolean(parsed.userid && parsed.userid !== '0')) {
        return { result: false, message: '登录态需要同时包含 token 和 userid；也可以清空 Cookie 使用匿名模式' };
      }
      for (const value of [next.mid, next.dfid, text(parsed.KUGOU_API_MID || parsed.mid), text(parsed.dfid)]) {
        if (value && !/^[a-z0-9_-]{1,128}$/i.test(value)) {
          return { result: false, message: 'MID / dfid 只能包含字母、数字、下划线和短横线' };
        }
      }
      if ((next.dfid || parsed.dfid) && !(next.mid || parsed.KUGOU_API_MID || parsed.mid)) {
        return { result: false, message: '复用 dfid 时请同时填写与其配对的 MID，以免换设备后验证失败' };
      }
      // long: 配置编辑与播放各有独立实例；改变设备/账号后不能沿用旧实例登记的 dfid。
      if (next.mid !== settings.mid || next.cookie !== settings.cookie || next.dfid !== settings.dfid) registeredDfid = '';
      Object.assign(settings, next);
      const user = account();
      const identity = utils.crypto.md5([user.token, user.userid, user.mid, user.guid].join('|'));
      if (deviceCache.identity === identity) registeredDfid = deviceCache.dfid;
      else { deviceCache.identity = identity; deviceCache.dfid = ''; }
      return { result: true, message: next.cookie ? '已保存；可播范围仍由账号权益和上游接口决定' : '已保存，使用匿名取址' };
    },
  }));

  const queryString = params => Object.keys(params).sort()
    .map(key => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]))).join('&');

  const signedQuery = (params, body = '') => {
    const sorted = Object.keys(params).sort().map(key => key + '=' + params[key]).join('');
    return queryString({ ...params, signature: utils.crypto.md5(SIGN_SALT + sorted + body + SIGN_SALT) });
  };

  const VIP_TARGET_DAYS = 7, VIP_MAX_CLAIMS = 3, VIP_BUDGET_MS = 3000;
  const DAY_MS = 86400000, CHINA_OFFSET_MS = 8 * 3600000;
  // long: QuickJS 不保证提供 Intl；用 UTC 日期加八小时确定中国活动日期，避免手机时区导致错领。
  const chinaDay = now => new Date(now + CHINA_OFFSET_MS).toISOString().slice(0, 10);
  const dayTime = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text(value))) return NaN;
    const stamp = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value ? stamp : NaN;
  };
  const vipIdentity = () => { const user = account(); return utils.crypto.md5(user.userid + '|' + user.token); };

  const supplementVip = async playbackDeadline => {
    const user = account();
    if (settings.autoClaim !== '开启' || !user.token || user.userid === '0') return;
    const now = probeNow(), today = chinaDay(now), identity = vipIdentity();
    let state = globalThis.__yinliu_kugou_vip_state__;
    if (!state || state.identity !== identity || state.day !== today) {
      state = { identity, day: today, nextCheckAt: 0, outcome: 'unchecked', confirmedDays: 0, attempted: [] };
      globalThis.__yinliu_kugou_vip_state__ = state;
    }
    if (now < state.nextCheckAt) return;
    // long: 请求被切歌取消时回调可能被宿主丢弃；先限频，避免下一首并发/重载后重复发出不确定的领取。
    state.nextCheckAt = dayTime(today) + DAY_MS - CHINA_OFFSET_MS;
    state.outcome = 'checking';
    const deadline = Math.min(now + VIP_BUDGET_MS, playbackDeadline - 500);
    const cookie = settings.cookie;
    const current = () => settings.autoClaim === '开启' && vipIdentity() === identity && chinaDay(probeNow()) === today;
    const call = (path, extra = {}, claim = false) => new Promise((resolve, reject) => {
      const remaining = deadline - probeNow();
      if (!current() || remaining < 100) { reject(new Error('补领时间预算结束或账号已改变')); return; }
      const timeout = Math.min(1000, remaining);
      const params = { dfid: user.dfid, mid: user.mid, uuid: '-', appid: '3116', clientver: '11440',
        clienttime: String(Math.floor(probeNow() / 1000)), token: user.token, userid: user.userid, ...extra };
      let settled = false, cancel;
      const finish = (error, result) => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        error ? reject(error) : resolve(result);
      };
      // long: 宿主网络最小超时可能大于剩余预算；脚本自带截止计时并取消请求，保证补领不会拖住取址。
      const timer = setTimeout(() => {
        finish(new Error('补领请求超时'));
        if (typeof cancel === 'function') { try { cancel(); } catch (_) {} }
      }, timeout);
      try {
        cancel = request('https://gateway.kugou.com' + path + '?' + signedQuery(params), {
          method: claim ? 'POST' : 'GET', timeout, ...(claim ? { body: '' } : {}),
          headers: { 'User-Agent': UA, Cookie: cookie, dfid: user.dfid, mid: user.mid, clienttime: params.clienttime,
            'kg-rc': '1', 'kg-thash': '5d816a0', 'kg-rec': '1', 'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
            ...(claim ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        }, (error, response, body) => {
          if (settled) return;
          if (error || !response || response.statusCode !== 200 || !current() ||
              Object.keys(response.headers || {}).some(key => key.toLowerCase() === 'ssa-code')) {
            finish(new Error('补领请求未完成或需要验证')); return;
          }
          let result = body == null ? response.body : body;
          try { if (typeof result === 'string') result = JSON.parse(result); }
          catch (_) { finish(new Error('补领响应不是 JSON')); return; }
          if (!result || typeof result !== 'object' || Array.isArray(result)) { finish(new Error('补领响应结构无效')); return; }
          finish(null, result);
        });
      } catch (_) { finish(new Error('补领网络桥未完成')); }
    });
    const businessOk = result => Number(result.status) === 1 && Number(result.error_code || result.errcode || 0) === 0;
    const calendar = async () => {
      const result = await call('/youth/v1/activity/get_month_vip_record', { latest_limit: 100 });
      if (!businessOk(result) || !Array.isArray(result.data && result.data.list)) throw new Error('领取日历未确认');
      return result.data;
    };
    const received = (record, day) => record.list.some(item => item && item.day === day && Number(item.receive_vip) === 1);
    try {
      let record = await calendar();
      const candidates = Array.from({ length: VIP_TARGET_DAYS }, (_, offset) => new Date(dayTime(today) + offset * DAY_MS).toISOString().slice(0, 10));
      for (let count = 0; count < VIP_MAX_CLAIMS; count++) {
        const missing = candidates.filter(day => !received(record, day));
        if (!missing.length) { state.outcome = 'covered'; return; }
        const future = record.future_duration;
        if (!future || typeof future !== 'object') throw new Error('未来可领取状态未确认');
        const allowance = Number(future.download_duration);
        if (future.download_duration == null || !Number.isFinite(allowance) || allowance < 0) throw new Error('未来可领取额度未确认');
        if (allowance === 0) { state.outcome = 'quota-exhausted'; return; }
        // long: 优先服务端给出的下一日，但只补未来一周的空缺；不会照搬历史试验向远期不断追加。
        const suggested = text(future.download_receive_day);
        if (suggested && !Number.isFinite(dayTime(suggested))) throw new Error('服务端领取日期无效');
        const day = missing.includes(suggested) ? suggested : missing[0];
        const existing = record.list.filter(item => item && item.day === day);
        if (existing.some(item => item.receive_vip == null || Number(item.receive_vip) !== 0)) throw new Error('目标日期状态未确认');
        if (state.attempted.includes(day)) { state.outcome = 'unconfirmed'; return; }
        if (!current() || deadline - probeNow() < 600) { state.outcome = 'budget-ended'; return; }
        state.attempted.push(day);
        const result = await call('/youth/v1/recharge/receive_vip_listen_song', { source_id: 90139, receive_day: day }, true);
        const code = Number(result.error_code || result.errcode || 0);
        if (code === 304000) { state.outcome = 'quota-exhausted'; return; }
        if (!businessOk(result)) { state.outcome = code === 131001 ? 'already-received' : 'rejected'; return; }
        // long: HTTP/业务成功仍不代表到账；确认日历新记录后才累计成功天数，并决定是否补下一日。
        record = await calendar();
        if (!received(record, day)) { state.outcome = 'unconfirmed'; return; }
        state.confirmedDays++;
      }
      state.outcome = 'supplemented';
    } catch (_) {
      // long: 原始响应可能含账号字段，失败只留固定状态；奖励失败与音乐取址结果相互独立。
      state.outcome = 'deferred';
    }
  };

  // long: LX 没有 AES 解密 helper；这里仅为设备登记响应提供 AES-128-CBC，保持单文件且无需升级 App。
  const gf = (a, b) => {
    let result = 0;
    for (let i = 0; i < 8; i++) {
      if (b & 1) result ^= a;
      a = ((a << 1) ^ ((a & 128) ? 0x11b : 0)) & 255;
      b >>= 1;
    }
    return result;
  };
  const sbox = new Uint8Array(256), inverse = new Uint8Array(256);
  for (let value = 0; value < 256; value++) {
    let power = value, inverseValue = value ? 1 : 0, exponent = 254;
    while (exponent) {
      if (exponent & 1) inverseValue = gf(inverseValue, power);
      power = gf(power, power); exponent >>= 1;
    }
    let transformed = inverseValue ^ 0x63;
    for (let shift = 1; shift < 5; shift++) transformed ^= ((inverseValue << shift) | (inverseValue >> (8 - shift))) & 255;
    sbox[value] = transformed; inverse[transformed] = value;
  }
  const decryptCbc = (ciphertext, key, iv) => {
    if (!ciphertext.length || ciphertext.length % 16 || key.length !== 16 || iv.length !== 16) throw new Error('设备响应加密格式不支持');
    const expanded = new Uint8Array(176);
    expanded.set(key);
    let rcon = 1;
    for (let offset = 16; offset < 176; offset += 4) {
      let word = Array.from(expanded.slice(offset - 4, offset));
      if (offset % 16 === 0) {
        word = [sbox[word[1]] ^ rcon, sbox[word[2]], sbox[word[3]], sbox[word[0]]];
        rcon = gf(rcon, 2);
      }
      for (let i = 0; i < 4; i++) expanded[offset + i] = expanded[offset - 16 + i] ^ word[i];
    }
    const output = new Uint8Array(ciphertext.length);
    for (let offset = 0; offset < ciphertext.length; offset += 16) {
      const state = new Uint8Array(ciphertext.slice(offset, offset + 16));
      const addKey = round => { for (let i = 0; i < 16; i++) state[i] ^= expanded[round * 16 + i]; };
      const invRowsAndSub = () => {
        const old = state.slice();
        for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) state[row + 4 * col] = inverse[old[row + 4 * ((col - row + 4) % 4)]];
      };
      addKey(10);
      for (let round = 9; round > 0; round--) {
        invRowsAndSub(); addKey(round);
        for (let col = 0; col < 4; col++) {
          const at = col * 4, a = state.slice(at, at + 4);
          state[at] = gf(a[0], 14) ^ gf(a[1], 11) ^ gf(a[2], 13) ^ gf(a[3], 9);
          state[at + 1] = gf(a[0], 9) ^ gf(a[1], 14) ^ gf(a[2], 11) ^ gf(a[3], 13);
          state[at + 2] = gf(a[0], 13) ^ gf(a[1], 9) ^ gf(a[2], 14) ^ gf(a[3], 11);
          state[at + 3] = gf(a[0], 11) ^ gf(a[1], 13) ^ gf(a[2], 9) ^ gf(a[3], 14);
        }
      }
      invRowsAndSub(); addKey(0);
      const previous = offset ? ciphertext.slice(offset - 16, offset) : iv;
      for (let i = 0; i < 16; i++) output[offset + i] = state[i] ^ previous[i];
    }
    const padding = output[output.length - 1];
    if (padding < 1 || padding > 16 || output.slice(-padding).some(value => value !== padding)) throw new Error('设备响应解密失败');
    return output.slice(0, output.length - padding);
  };

  const LITE_PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\nMIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDECi0Np2UR87scwrvTr72L6oO01rBbbBPriSDFPxr3Z5syug0O24QyQO8bg27+0+4kBzTBTBOZ/WWU0WryL1JSXRTXLgFVxtzIY41Pe7lPOgsfTCn5kZcvKhYKJesKnnJDNr5/abvTGf+rHG3YRwsCHcQ08/q6ifSioBszvb3QiwIDAQAB\n-----END PUBLIC KEY-----';
  const rsaPkcs1 = value => {
    const message = utils.buffer.from(value);
    if (message.length > 117) throw new Error('设备请求参数过长');
    // long: 宿主只提供裸 RSA；先在 JS 按 PKCS#1 v1.5 加非零随机填充，与上游 rsaEncrypt2 一致。
    const block = new Uint8Array(128);
    block[1] = 2;
    const end = 127 - message.length;
    for (let index = 2; index < end; index++) {
      let byte = 0;
      while (!byte) byte = utils.crypto.randomBytes(1)[0];
      block[index] = byte;
    }
    block.set(message, end + 1);
    const encrypted = utils.crypto.rsaEncrypt(block, LITE_PUBLIC_KEY);
    if (encrypted.length !== 128) throw new Error('宿主无法加密设备请求');
    return utils.buffer.bufToString(encrypted, 'hex');
  };

  const registerDevice = timeout => {
    if (registeredDfid) return Promise.resolve();
    if (registration) return registration;
    registration = (async () => {
      const user = account();
      const secret = randomHex(3);
      const digest = utils.crypto.md5(secret);
      const key = utils.buffer.from(digest.slice(0, 16)), iv = utils.buffer.from(digest.slice(16));
      // long: 设备登记复用本次登录的随机 GUID/MID；账号登记带本人 token，避免匿名 dfid 与登录设备不配对。
      const device = {
        availableRamSize: 4983533568, availableRomSize: 48114719, availableSDSize: 48114717,
        basebandVer: '', batteryLevel: 100, batteryStatus: 3, brand: 'Redmi', buildSerial: 'unknown',
        device: 'marble', imei: user.guid, imsi: '', manufacturer: 'Xiaomi', uuid: user.guid,
      };
      for (const sensor of ['accelerometer', 'gravity', 'gyroscope', 'light', 'magnetic', 'orientation', 'pressure', 'step_counter', 'temperature']) {
        device[sensor] = false; device[sensor + 'Value'] = '';
      }
      const body = utils.buffer.bufToString(utils.crypto.aesEncrypt(JSON.stringify(device), 'aes-128-cbc', key, iv), 'base64');
      const params = { dfid: '-', mid: user.mid, uuid: '-', appid: '3116', clientver: '11440',
        clienttime: String(Math.floor(probeNow() / 1000)), part: '1', platid: '1',
        p: rsaPkcs1(JSON.stringify({ aes: secret, uid: user.token ? user.userid : 0, token: user.token || '' })) };
      if (user.token) { params.token = user.token; params.userid = user.userid; }
      // long: v2 可能返回成功却不含 dfid；继续尝试 Node 上游使用的 v3，不能把空 data 误报成账号被拒绝。
      const versions = user.token ? ['v2', 'v3'] : ['v3'];
      let failure;
      for (const version of versions) {
        try {
          const bytes = await new Promise((resolve, reject) => request('https://userservice.kugou.com/risk/' + version + '/r_register_dev?' + signedQuery(params, body), {
            method: 'POST', binary: true, timeout, body,
            headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', mid: user.mid, dfid: '-', clienttime: params.clienttime,
              'kg-rc': '1', 'kg-thash': '5d816a0', 'kg-rec': '1', 'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
              ...(user.token ? { Cookie: settings.cookie } : {}) },
          }, (error, response, data) => {
            if (error || !response || response.statusCode !== 200) { reject(new Error('设备登记未成功')); return; }
            resolve(data == null ? response.body : data);
          }));
          let decoded;
          try {
            const plain = utils.buffer.bufToString(bytes, 'utf8');
            try { decoded = JSON.parse(plain); }
            catch (_) { decoded = JSON.parse(utils.buffer.bufToString(decryptCbc(bytes, key, iv))); }
          } catch (_) { throw new Error('设备登记响应无法解密'); }
          const dfid = text(decoded && decoded.data && decoded.data.dfid);
          if (decoded.status !== 1 || !/^[a-z0-9_-]{1,128}$/i.test(dfid)) {
            const status = Number(decoded.status), code = Number(decoded.error_code || decoded.errcode || 0);
            throw new Error(status === 1 && code === 0 ? '设备登记 ' + version + ' 返回成功但没有 dfid' :
              '设备登记 ' + version + ' 失败（状态 ' + status + '，业务码 ' + code + '）');
          }
          registeredDfid = dfid;
          deviceCache.dfid = dfid;
          return;
        } catch (error) { failure = error; }
      }
      throw failure;
    })().finally(() => { registration = null; });
    return registration;
  };

  const readJson = (url, headers, timeout) => new Promise((resolve, reject) => {
    request(url, { method: 'GET', headers, timeout }, (error, response, body) => {
      // long: 原始错误和响应可能包含登录令牌或签名 URL，只向界面返回固定提示。
      if (error) { reject(new Error('网络请求失败或超时')); return; }
      if (!response || response.statusCode < 200 || response.statusCode >= 300) {
        reject(new Error('接口 HTTP ' + (response ? response.statusCode : '无响应'))); return;
      }
      const verification = Object.keys(response.headers || {}).some(key => key.toLowerCase() === 'ssa-code');
      if (verification) { const problem = new Error('酷狗要求设备或账号验证'); problem.needsDevice = true; reject(problem); return; }
      let result = body == null ? response.body : body;
      if (typeof result === 'string') {
        try { result = JSON.parse(result); } catch (_) { reject(new Error('接口没有返回 JSON')); return; }
      }
      if (!result || typeof result !== 'object' || Array.isArray(result)) {
        reject(new Error('接口响应结构不支持')); return;
      }
      if (result.status === 0 || result.status === '0' ||
          ['error_code', 'errcode'].some(key => result[key] != null && Number(result[key]) !== 0)) {
        const problem = new Error('接口未授权、曲目受限或需要验证');
        problem.needsDevice = Number(result.error_code == null ? result.errcode : result.error_code) === 20028;
        reject(problem); return;
      }
      resolve(result);
    });
  });

  const first = (object, keys) => {
    for (const key of keys) if (object[key] != null && text(object[key])) return object[key];
    return '';
  };
  const enabled = value => value === true || value === 1 || value === '1';
  const isPreview = (item, musicInfo) => {
    if (['is_free_part', 'IsFreePart', 'free_part', 'is_preview', 'preview'].some(key => enabled(item[key]))) return true;
    const fullSeconds = Number(musicInfo.interval);
    const rawDuration = Number(first(item, ['timeLength', 'timelength', 'duration']));
    const seconds = rawDuration > 10000 ? rawDuration / 1000 : rawDuration;
    return fullSeconds > 75 && seconds > 0 && seconds < fullSeconds * 0.8 && fullSeconds - seconds > 15;
  };

  const playableUrl = (result, quality, musicInfo) => {
    const data = result.data && typeof result.data === 'object' ? result.data : {};
    const items = [data[quality], result[quality], data, result].filter(item => item && typeof item === 'object');
    let reason = '接口没有返回可播放地址';
    for (const item of items) {
      // long: 拒绝明确的试听和加密资源，避免 ExoPlayer 收到 URL 后才发现只是片段或专用文件。
      if (isPreview(result, musicInfo) || isPreview(data, musicInfo) || isPreview(item, musicInfo)) {
        reason = '上游仅返回试听片段'; continue;
      }
      if (['is_encrypt', 'encrypted', 'is_encrypted'].some(key => enabled(item[key]))) {
        reason = '上游返回加密音频'; continue;
      }
      const rawUrls = [item.url, item.backup_url, item.backupUrl, item.play_url, item.play_backup_url, item.playBackupUrl];
      for (const raw of rawUrls) {
        for (const value of Array.isArray(raw) ? raw : [raw]) {
          if (typeof value !== 'string') continue;
          const url = value.trim().replace(/\\\//g, '/');
          if (url.length > 2048 || !/^https?:\/\/[^\s/]+(?:\/[^\s]*)?$/i.test(url)) continue;
          const path = url.split(/[?#]/)[0].toLowerCase();
          const format = text(first(item, ['fileType', 'extName', 'extname', 'ext', 'format'])).toLowerCase().replace(/^\./, '');
          if (/\.(?:kgg|kgm|kgma|vpr|qmc\w*)$/i.test(path) || /^(?:kgg|kgm|kgma|vpr|qmc)/.test(format)) {
            reason = '上游返回加密音频'; continue;
          }
          const lossless = format === 'flac' || /\.flac$/.test(path);
          const rawBitrate = Number(first(item, ['bitRate', 'bitrate', 'bit_rate', 'br']));
          const bitrate = rawBitrate > 10000 ? rawBitrate / 1000 : rawBitrate;
          // long: 不把请求参数当成实际音质；高档失败交给宿主换源，不在脚本内偷偷降为 128k。
          if (quality === 'flac' && !lossless) { reason = '返回地址不是 FLAC 无损'; continue; }
          if (quality === '320' && !lossless && !(bitrate >= 300)) { reason = '上游未确认返回 320k 音频'; continue; }
          if (quality === '128' && bitrate > 0 && bitrate < 96 && !lossless) { reason = '上游返回的码率低于标准音质'; continue; }
          return url;
        }
      }
    }
    throw new Error(reason);
  };

  const conceptRequest = (hash, musicInfo, quality, withMusicLibSignature = false) => {
    const user = account();
    const clienttime = String(Math.floor(probeNow() / 1000));
    const albumId = /^\d+$/.test(text(musicInfo.albumId)) ? text(musicInfo.albumId) : '0';
    // long: 仅使用搜索返回的 MixSongID 对应 album_audio_id；普通 audioId 不能代替它。
    const albumAudioId = /^\d+$/.test(text(musicInfo.album_audio_id)) ? text(musicInfo.album_audio_id) : '0';
    const params = {
      dfid: user.dfid, mid: user.mid, uuid: '-', appid: '3116', clientver: withMusicLibSignature ? '11440' : '11430', clienttime,
      album_id: albumId, area_code: '1', hash, ssa_flag: 'is_fromtrack', version: withMusicLibSignature ? '11436' : '11430',
      page_id: '967177915', quality, album_audio_id: albumAudioId, behavior: 'play', pid: '411',
      cmd: '26', pidversion: '3001', IsFreePart: '0', ppage_id: '356753938,823673182,967485191',
      cdnBackup: '1', module: '',
    };
    if (user.token && user.userid !== '0') { params.token = user.token; params.userid = user.userid; }
    if (withMusicLibSignature) params.kcard = '0';
    params.key = utils.crypto.md5(hash + KEY_SALT + '3116' + user.mid + user.userid);
    // long: 两项目实际都会生成 signature；仅客户端版本及附加参数不同，登录态下保留第二条变体。
    const query = signedQuery(params);
    const headers = {
      'User-Agent': UA, 'x-router': 'trackercdn.kugou.com', dfid: user.dfid, mid: user.mid, clienttime,
      'kg-rc': '1', 'kg-thash': '5d816a0', 'kg-rec': '1', 'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
    };
    if (settings.cookie) headers.Cookie = settings.cookie;
    return { url: 'https://gateway.kugou.com/v5/url?' + query, headers, concept: true, withMusicLibSignature };
  };

  on(EVENT_NAMES.request, async payload => {
    if (!payload || payload.source !== 'kg' || payload.action !== 'musicUrl') throw new Error('本源仅支持酷狗播放取址');
    const info = payload.info || {};
    const musicInfo = info.musicInfo || {};
    const quality = QUALITY[info.type];
    if (!quality) throw new Error('本源支持 128k、320k、flac；未声明 24bit');
    const originalHash = text(musicInfo.hash || musicInfo.songmid).toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(originalHash)) throw new Error('歌曲缺少有效的酷狗 hash，请使用酷狗搜索结果');
    const preferredHashes = quality === '320' ? [musicInfo.hq_hash, musicInfo.hash320] :
      quality === 'flac' ? [musicInfo.sq_hash, musicInfo.hashFlac] : [];
    const hashes = Array.from(new Set(preferredHashes.concat(originalHash).map(value => text(value).toLowerCase())))
      .filter(value => /^[a-f0-9]{32}$/.test(value));
    const deadline = probeNow() + 14000;

    // long: 登记可能成功却不返回 dfid；沿用上游的占位值继续取址，让播放接口判断登录态，不能在本地提前判死。
    let registrationIssue = '';
    if (account().token && account().dfid === '-') {
      try { await registerDevice(2000); }
      catch (error) { registrationIssue = error.message; }
    }
    const supplement = async () => {
      if (deadline - probeNow() < 700) return;
      try { await supplementVip(deadline); } catch (_) { /* long: 配置或时钟异常也不能把奖励故障扩散为音乐故障。 */ }
    };
    const routes = [];
    for (const hash of hashes) {
      routes.push(conceptRequest(hash, musicInfo, quality));
      if (account().token && account().userid !== '0') routes.push(conceptRequest(hash, musicInfo, quality, true));
    }
    if (quality === '128') {
      // long: 公开接口不带个人 Cookie，也不发给第三方；仅给标准音质提供匿名兜底。
      routes.push({
        url: 'https://m.kugou.com/app/i/getSongInfo.php?' + queryString({ cmd: 'playInfo', hash: originalHash }),
        headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1', Referer: 'https://m.kugou.com/' },
      }, {
        url: 'https://trackercdn.kugou.com/i/v2/?' + queryString({ cdnBackup: '1', behavior: 'download', pid: '1', cmd: '21', appid: '1001', hash: originalHash, key: utils.crypto.md5(originalHash + 'kgcloudv2') }),
        headers: { 'User-Agent': UA },
      });
    }
    const failures = registrationIssue ? [registrationIssue] : [];
    let registeredThisRequest = false;
    for (const route of routes) {
      const remaining = deadline - probeNow();
      if (remaining < 500) break;
      try {
        const result = await readJson(route.url, route.headers, Math.min(2500, remaining));
        const url = playableUrl(result, quality, musicInfo);
        // long: 先确保歌曲取址成功，再使用剩余预算补领；返回前完成以适配宿主 owner 清理，不能挤掉播放回退。
        await supplement();
        return url;
      } catch (error) {
        failures.push(error.message);
        const userCookie = parseCookie(settings.cookie);
        if (route.concept && error.needsDevice && !userCookie.token && !registeredThisRequest && !registeredDfid && !settings.dfid && !userCookie.dfid) {
          registeredThisRequest = true;
          try {
            if (deadline - probeNow() < 1000) continue;
            await registerDevice(Math.min(2500, deadline - probeNow()));
            const retry = conceptRequest(originalHash, musicInfo, quality, route.withMusicLibSignature);
            if (deadline - probeNow() < 500) continue;
            return playableUrl(await readJson(retry.url, retry.headers, Math.min(2500, deadline - probeNow())), quality, musicInfo);
          } catch (registrationError) { failures.push(registrationError.message); }
        }
      }
    }
    // long: 权益刚过期可能导致所有取址失败；余量充足时补领并重试一次，只把已经核验的新增权益用于本轮恢复。
    const previouslyConfirmed = globalThis.__yinliu_kugou_vip_state__?.confirmedDays || 0;
    await supplement();
    const state = globalThis.__yinliu_kugou_vip_state__;
    if (state && state.identity === vipIdentity() && state.confirmedDays > previouslyConfirmed && deadline - probeNow() >= 500) {
      try {
        const route = conceptRequest(hashes[0], musicInfo, quality);
        return playableUrl(await readJson(route.url, route.headers, Math.min(2500, deadline - probeNow())), quality, musicInfo);
      } catch (error) { failures.push(error.message); }
    }
    const advice = settings.cookie ? '请检查概念版登录态、设备验证及账号权益' : '可尝试标准音质或在本源配置中填写本人概念版登录态';
    throw new Error('酷狗直连取址失败：' + Array.from(new Set(failures)).join('；') + '。' + advice);
  });

  // long: 导入不请求网络、不要求登录，让离线导入和之后恢复配置都可以完成。
  send(EVENT_NAMES.inited, {
    status: true,
    sources: { kg: { name: '酷狗概念直连', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] } },
  });
})();

  };
  async function scenario(name,{covered=0,quota=31,code=0,unconfirmed=false,hang=false,off=false,invalid=false,crossDay=false}={}) {
    delete globalThis.__yinliu_kugou_device_cache__;
    delete globalThis.__yinliu_kugou_vip_state__;
    clock=crossDay?Date.parse('2026-12-31T15:59:00Z'):Date.parse('2026-11-27T04:00:00Z');
    const days=new Set(Array.from({length:covered},(_,i)=>day(i))),handlers={},calls=[];
    const mock={EVENT_NAMES:realLx.EVENT_NAMES,utils:realLx.utils,on:(event,fn)=>{handlers[event]=fn;return Promise.resolve();},send:()=>Promise.resolve(),
      request:(url,options,callback)=>{
        const path=url.split('?')[0].replace('https://gateway.kugou.com','');calls.push({path,method:options.method});
        let body;
        if(path==='/youth/v1/activity/get_month_vip_record'){
          body=invalid?{status:0,error_code:20028}:{status:1,error_code:0,data:{list:[...days].map(value=>({day:value,receive_vip:1})),
            future_duration:{download_duration:quota,download_receive_day:Array.from({length:32},(_,i)=>day(i)).find(value=>!days.has(value))}}};
        }else if(path==='/youth/v1/recharge/receive_vip_listen_song'){
          if(hang)return ()=>{};
          if(!code&&!unconfirmed)days.add(parseQuery(url).receive_day);
          body={status:code?0:1,error_code:code};
        }else if(path==='/v5/url')body={status:1,url:audio,bitRate:128000,timeLength:240};
        else throw new Error('意外请求路由');
        callback(null,{statusCode:200,headers:{},body},body);return ()=>{};
      }};
    loadSource(mock);
    const view=handlers[realLx.EVENT_NAMES.showConfigView]();
    assert(view.onSave({cookie,autoClaim:off?'关闭':'开启'}).result,'配置失败');
    assert(calls.length===0,'导入或恢复配置不应请求网络');
    const request=()=>handlers[realLx.EVENT_NAMES.request]({source:'kg',action:'musicUrl',info:{type:'128k',musicInfo:{hash:'1'.repeat(32),interval:240}}});
    assert(await request()===audio,'补领影响了播放结果');
    const claims=()=>calls.filter(c=>c.method==='POST').length;
    const state=()=>globalThis.__yinliu_kugou_vip_state__;
    if(off){assert(claims()===0&&!state(),'关闭时仍补领');}
    else if(crossDay){assert(claims()===0,'已有七天仍领取');clock=Date.parse('2026-12-31T16:01:00Z');await request();assert(claims()===1&&days.has('2027-01-07'),'跨年日期错误');}
    else if(covered>=7){assert(claims()===0&&state().outcome==='covered','七天覆盖检查失败');}
    else if(quota===0){assert(claims()===0&&state().outcome==='quota-exhausted','零额度仍领取');}
    else if(invalid){assert(claims()===0&&state().outcome==='deferred','错误日历仍领取');}
    else if(code){assert(claims()===1&&state().confirmedDays===0,'业务失败伪报到账');}
    else if(unconfirmed){assert(claims()===1&&state().outcome==='unconfirmed','没有到账仍继续领取');}
    else if(hang){assert(claims()===1&&state().outcome==='deferred','超时影响播放');await request();assert(claims()===1,'超时重复领取');}
    else {assert(claims()===3&&state().confirmedDays===3,'未按上限补三天');await request();assert(claims()===3,'会话内重复领取');}
    passed.push(name);
  }
  (async()=>{
    await scenario('缺额补三天与去重');
    await scenario('七天覆盖跳过',{covered:7});
    await scenario('关闭补领',{off:true});
    await scenario('零额度停止',{quota:0});
    await scenario('304000停止',{code:304000});
    await scenario('131001不计到账',{code:131001});
    await scenario('日历无新增停止',{unconfirmed:true});
    await scenario('错误日历继续播放',{invalid:true});
    await scenario('北京时间跨年',{covered:7,crossDay:true});
    await scenario('网络超时继续播放',{hang:true});
    await realLx.on(realLx.EVENT_NAMES.request,()=>{throw new Error('本源仅离线验收，请选择正式酷狗源播放');});
    await realLx.send(realLx.EVENT_NAMES.inited,{status:true,sources:{kg:{name:'补领离线验收通过',type:'music',actions:['musicUrl'],qualitys:['128k']}}});
    await realLx.send(realLx.EVENT_NAMES.updateAlert,{log:'QuickJS 自动补领离线验收：'+passed.length+'/10 通过。全部使用模拟账号和响应，没有发送真实网络请求。\n'+passed.join('；')});
  })().catch(error=>realLx.send(realLx.EVENT_NAMES.inited,{status:false,errorMessage:'离线验收失败：'+error.message}));
})();
