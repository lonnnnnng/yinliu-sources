/*!
 * @name 音流·酷狗概念直连
 * @description 发布验证器：酷狗标准音质直连，仅验证已有播放权益
 * @version 0.3.0-verifier-playback
 * @author long
 * @license AGPL-3.0
 *
 * long: 协议参考 guohuiyuan/music-lib（AGPL-3.0）与
 * MakcRe/KuGouMusicApi（MIT）；来源、提交及许可见同目录 THIRD_PARTY.md。
 */
(() => {
  'use strict';

  const { EVENT_NAMES, on, send, request, utils } = globalThis.lx;
  const SIGN_SALT = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';
  const KEY_SALT = '185672dd44712f60bb1736df5a377e82';
  const QUALITY = { '128k': '128', '320k': '320', flac: 'flac' };
  const UA = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi';
  const settings = { cookie: '', mid: '', dfid: '' };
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
  // long: 配置页区分未登录、登录失效及已有取址结果，避免仅凭Cookie存在推断登录有效。
  // 失效判定用「cookie 里有 token+userid，但设备登记/取址返回需要验证」这个真实信号，不猜。
  const loginState = { state: 'unknown', code: 0, checkedAt: 0 };
  const markLogin = (state, code) => {
    if (loginState.state === state && (!code || loginState.code === code)) return;
    loginState.state = state; loginState.code = code || 0; loginState.checkedAt = Date.now();
  };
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

  // long: 标题优先级：未登录 → 登录失效 → 待确认 → 正常。
  // 只看本地状态，不发网络请求，配置页秒开；真实探测由播放取址更新这个状态。
  const kugouTitle = () => {
    const user = account();
    if (!user.token || user.userid === '0') {
      return '酷狗概念直连（未登录）';
    }
    if (loginState.state === 'expired') {
      return '酷狗概念直连（登录已失效，请重新配置）';
    }
    if (loginState.state === 'unknown') {
      return '酷狗概念直连（登录态待确认）';
    }
    return '酷狗概念直连（登录态已验证）';
  };
  // long: Cookie 只在配置界面保存，不写入脚本、日志或第三方服务器；匿名配置同样可以保存。
  on(EVENT_NAMES.showConfigView, () => ({
    // long: 只回显已领取的小时数，不暴露具体 ad_id、token 或服务端下发的任何凭证。
    title: kugouTitle(),
    // long: 每个字段都标清"必填/可选"和"留空的后果"，避免用户以为不填也能拿到全部能力。
    config: [
      { key: 'cookie', type: 'password', title: '【必填】概念版 Cookie：token + userid', value: settings.cookie,
        description: '取址必需。格式 token=…;userid=…;KUGOU_API_MID=…;dfid=…（cookie 里已带设备标识时，下面两项可留空）。' +
          '留空的后果：/v5/url 返回 status=2 拿不到地址，只剩公开兜底（实测对多数 VIP 曲无效），且不会自动领任何额度。' },
      { key: 'mid', type: 'input', title: '【建议填】设备 MID', value: settings.mid,
        description: '与 dfid 成对使用；留空会为本次会话自动生成一个随机设备，重启后重新生成。' +
          '填了已配对的 MID 可复用原设备、避免重复登记，降低被风控标记的概率。' },
      { key: 'dfid', type: 'input', title: '【建议填】设备 dfid', value: settings.dfid,
        description: '必须与上面的 MID 配对。留空时仅在当前运行会话内复用；填 dfid 而 MID 留空会被拒绝保存。' +
          '若 Cookie 中已含 KUGOU_API_MID/dfid，这里可全部留空。' },

    ],
    onSave(values) {
      const next = { cookie: text(values.cookie), mid: text(values.mid), dfid: text(values.dfid) };
      if (/[\r\n]/.test(next.cookie) || next.cookie.length > 4096) {
        return { result: false, message: 'Cookie 必须是单行，长度不超过 4096 字符' };
      }
      const parsed = parseCookie(next.cookie);
      // long: 校验和 account() 必须用同一口径：先 trim，否则 userid=' ' 能通过校验、签名时却退回 '0'，
      // 出现"界面显示已登录、实际按匿名身份请求"的错位。
      const token = text(parsed.token), userid = text(parsed.userid);
      if (Boolean(token) !== Boolean(userid && userid !== '0')) {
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
      // long: 换了 Cookie 或设备后，旧的"有效/失效"结论不再适用，回到待确认等下一次真实取址说话。
      if (next.cookie !== settings.cookie) markLogin('unknown');

      Object.assign(settings, next);
      const user = account();
      const identity = utils.crypto.md5([user.token, user.userid, user.mid, user.guid].join('|'));
      if (deviceCache.identity === identity) registeredDfid = deviceCache.dfid;
      else { deviceCache.identity = identity; deviceCache.dfid = ''; }
      // long: 保存结果直接说明当前登录态，用户不用再猜"填了 Cookie 到底生效没有"。
      const logged = text(parsed.token) && text(parsed.userid) && text(parsed.userid) !== '0';
      return { result: true, message: logged
        ? '已保存：已登录，播放时验证已有账号权益'
        : '已保存：当前为匿名模式，酷狗多数 VIP 曲取不到地址，也不会领任何额度' };
    },
  }));

  const queryString = params => Object.keys(params).sort()
    .map(key => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]))).join('&');

  const signedQuery = (params, body = '') => {
    const sorted = Object.keys(params).sort().map(key => key + '=' + params[key]).join('');
    return queryString({ ...params, signature: utils.crypto.md5(SIGN_SALT + sorted + body + SIGN_SALT) });
  };

  const ROUTE_TIMEOUT_MS = 2500;
  // long: 音流目前传纯秒字符串，但 LX 生态还存在 "4:29" 与毫秒两种写法。
  // 任何格式都不能让 Number() 变 NaN 而静默放行试听，因此统一解析成正秒；无法识别时返回 0 表示时长未知。
  const intervalSeconds = value => {
    if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? (value > 10000 ? value / 1000 : value) : 0;
    const raw = text(value);
    if (!raw) return 0;
    const clock = /^(\d+):([0-5]\d)$/.exec(raw);
    if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
    const numeric = Number(raw);
    if (!Number.isFinite(numeric) || numeric <= 0) return 0;
    // long: 与上游把超万位当毫秒的惯例一致；代价是极少见的两小时以上音频会被低估，退化方向只会更严格而非更宽松。
    return numeric > 10000 ? numeric / 1000 : numeric;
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
        clienttime: String(Math.floor(Date.now() / 1000)), part: '1', platid: '1',
        p: rsaPkcs1(JSON.stringify({ aes: secret, uid: user.token ? user.userid : 0, token: user.token || '' })) };
      if (user.token) { params.token = user.token; params.userid = user.userid; }
      // long: v2 可能返回成功却不含 dfid；继续尝试 Node 上游使用的 v3，不能把空 data 误报成账号被拒绝。
      const versions = user.token ? ['v2', 'v3'] : ['v3'];
      // long: timeout 是"这次登记总共能用多久"，不是每一版都能用满；否则 v2 失败后 v3 会再等一整个 timeout，
      // 调用方按剩余预算传 2500 时最坏会翻倍到 5000，突破外层取址的截止时间。
      const until = Date.now() + timeout;
      let failure;
      for (const version of versions) {
        const remaining = until - Date.now();
        if (remaining <= 0) { failure = failure || new Error('设备登记时间预算结束'); break; }
        try {
          const bytes = await new Promise((resolve, reject) => request('https://userservice.kugou.com/risk/' + version + '/r_register_dev?' + signedQuery(params, body), {
            method: 'POST', binary: true, timeout: remaining, body,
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
  // long: 完整的试听判定需要"曲目总长"参与比较；时长已知才做时长比对，未知时只用显式标记，
  // 不能让 NaN 比较恒为 false 而把片段放行（这是脚本对外承诺"拒绝试听"的唯一实现点）。
  const isPreview = (item, fullSeconds) => {
    if (['is_free_part', 'IsFreePart', 'free_part', 'is_preview', 'preview'].some(key => enabled(item[key]))) return true;
    if (!(fullSeconds > 0)) return false;
    const rawDuration = Number(first(item, ['timeLength', 'timelength', 'duration']));
    const seconds = rawDuration > 10000 ? rawDuration / 1000 : rawDuration;
    return fullSeconds > 75 && seconds > 0 && seconds < fullSeconds * 0.8 && fullSeconds - seconds > 15;
  };

  const playableUrl = (result, quality, musicInfo) => {
    const data = result.data && typeof result.data === 'object' ? result.data : {};
    const items = [data[quality], result[quality], data, result].filter(item => item && typeof item === 'object');
    // long: 曲目总长只解析一次；同一批 items 里重复调用 isPreview(result) 是纯浪费。
    const fullSeconds = intervalSeconds(musicInfo.interval);
    const rootPreview = isPreview(result, fullSeconds) || isPreview(data, fullSeconds);
    let reason = '接口没有返回可播放地址';
    for (const item of items) {
      // long: 拒绝明确的试听和加密资源，避免 ExoPlayer 收到 URL 后才发现只是片段或专用文件。
      if (rootPreview || isPreview(item, fullSeconds)) {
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
    const clienttime = String(Math.floor(Date.now() / 1000));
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

  const resourceCache = new Map();
  const recoverResource = async (musicInfo, originalHash, timeout) => {
    const cached = resourceCache.get(originalHash);
    if (cached) return cached;
    const clean = value => text(value).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    const name = clean(musicInfo.name);
    if (!name) return null;
    // long: 音流旧版会丢失 MixSongID；仅按原 hash 精确回查公开元数据，避免把同名现场版当成原曲。
    const result = await readJson('https://songsearch.kugou.com/song_search_v2?' + queryString({
      keyword: (name + ' ' + clean(musicInfo.singer)).trim().slice(0, 200),
      page: 1, pagesize: 20, platform: 'WebFilter', tag: 'em', filter: 2, iscorrection: 1, privilege_filter: 0,
    }), { 'User-Agent': UA, Referer: 'https://www.kugou.com/' }, timeout);
    const list = result.data && result.data.lists;
    if (!Array.isArray(list)) return null;
    const matches = list.filter(item => item && text(first(item, ['FileHash', 'hash', 'Hash'])).toLowerCase() === originalHash);
    const match = matches.find(item => text(first(item, ['AlbumID', 'album_id'])) === text(musicInfo.albumId)) || matches[0];
    if (!match) return null;
    const id = text(first(match, ['MixSongID', 'ID']));
    if (!/^[1-9]\d*$/.test(id)) return null;
    const recovered = { album_audio_id: id, albumId: text(first(match, ['AlbumID', 'album_id'])) || musicInfo.albumId,
      hq_hash: text(first(match, ['HQFileHash', 'hash320'])), sq_hash: text(first(match, ['SQFileHash', 'hashFlac'])) };
    // long: 缓存只放公开资源标识，限长避免长时间听歌无限积累；账号凭据不进入该缓存。
    if (resourceCache.size >= 40) resourceCache.delete(resourceCache.keys().next().value);
    resourceCache.set(originalHash, recovered);
    return recovered;
  };

  on(EVENT_NAMES.request, async payload => {
    if (!payload || payload.source !== 'kg' || payload.action !== 'musicUrl') throw new Error('本源仅支持酷狗播放取址');
    const info = payload.info || {};
    const musicInfo = { ...(info.musicInfo || {}) };
    const quality = QUALITY[info.type];
    if (!quality) throw new Error('本源支持 128k、320k、flac；未声明 24bit');
    const originalHash = text(musicInfo.hash || musicInfo.songmid).toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(originalHash)) throw new Error('歌曲缺少有效的酷狗 hash，请使用酷狗搜索结果');
    const preferredHashes = quality === '320' ? [musicInfo.hq_hash, musicInfo.hash320] :
      quality === 'flac' ? [musicInfo.sq_hash, musicInfo.hashFlac] : [];
    const hashes = Array.from(new Set(preferredHashes.concat(originalHash).map(value => text(value).toLowerCase())))
      .filter(value => /^[a-f0-9]{32}$/.test(value));
    const deadline = Date.now() + 14000;

    // long: 登记可能成功却不返回 dfid；沿用上游的占位值继续取址，让播放接口判断登录态，不能在本地提前判死。
    let registrationIssue = '';
    if (account().token && account().dfid === '-') {
      try { await registerDevice(2000); }
      catch (error) { registrationIssue = error.message; }
    }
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
    // long: 设备登记失败与取址失败是两件事，加前缀避免最终错误串里分不清主因。
    const failures = registrationIssue ? ['设备登记：' + registrationIssue] : [];
    let registeredThisRequest = false, recoveredThisRequest = false;
    for (let routeIndex = 0; routeIndex < routes.length; routeIndex++) {
      const route = routes[routeIndex];
      const remaining = deadline - Date.now();
      // long: 阈值必须不小于单次请求上限，否则会出现"检查时还剩 600ms、实际请求却占用 2500ms"超预算的情况。
      if (remaining < ROUTE_TIMEOUT_MS) break;
      try {
        const result = await readJson(route.url, route.headers, Math.min(ROUTE_TIMEOUT_MS, remaining));
        // long: 取址成功即证明登录态有效，更新标题状态。
        if (account().token && account().userid !== '0') markLogin('valid');
        const url = playableUrl(result, quality, musicInfo);
        return url;
      } catch (error) {
        failures.push(error.message);
        const userCookie = parseCookie(settings.cookie);
        // long: 已登录却被告知"需要验证/未授权"，说明 token 或设备指纹已失效，标题要提示重新配置。
        if (userCookie.token && text(userCookie.userid) && text(userCookie.userid) !== '0' &&
            (error.needsDevice || /未授权|需要验证/.test(error.message || ''))) {
          markLogin('expired', error.needsDevice ? 20028 : 0);
        }
        if (route.concept && userCookie.token && !recoveredThisRequest &&
            !/^[1-9]\d*$/.test(text(musicInfo.album_audio_id)) && error.message === '接口没有返回可播放地址') {
          recoveredThisRequest = true;
          try {
            if (deadline - Date.now() >= ROUTE_TIMEOUT_MS) {
              const recovered = await recoverResource(musicInfo, originalHash, Math.min(1500, deadline - Date.now() - 500));
              if (recovered) {
                Object.assign(musicInfo, recovered);
                const preferred = quality === '320' ? recovered.hq_hash : quality === 'flac' ? recovered.sq_hash : '';
                const retryHash = /^[a-f0-9]{32}$/i.test(preferred) ? preferred.toLowerCase() : originalHash;
                // long: 先重试完整资源参数，仍失败才回到原有路由；重试继续受同一个播放截止时间约束。
                routes.splice(routeIndex + 1, 0, conceptRequest(retryHash, musicInfo, quality), conceptRequest(retryHash, musicInfo, quality, true));
              }
            }
          } catch (_) { /* long: 公开搜索异常不阻断已有取址回退，也不将原始响应写入日志。 */ }
        }
        if (route.concept && error.needsDevice && !userCookie.token && !registeredThisRequest && !registeredDfid && !settings.dfid && !userCookie.dfid) {
          registeredThisRequest = true;
          try {
            const left = deadline - Date.now();
            if (left < 1000) continue;
            await registerDevice(Math.min(ROUTE_TIMEOUT_MS, left));
            const retry = conceptRequest(originalHash, musicInfo, quality, route.withMusicLibSignature);
            const retryLeft = deadline - Date.now();
            if (retryLeft < 1) continue;
            return playableUrl(await readJson(retry.url, retry.headers, Math.min(ROUTE_TIMEOUT_MS, retryLeft)), quality, musicInfo);
          } catch (registrationError) { failures.push(registrationError.message); }
        }
      }
    }
    const advice = settings.cookie ? '请检查概念版登录态、设备验证及账号权益' : '可尝试标准音质或在本源配置中填写本人概念版登录态';
    throw new Error('酷狗直连取址失败：' + Array.from(new Set(failures)).join('；') + '。' + advice);
  });

  // long: 导入不请求网络、不要求登录，让离线导入和之后恢复配置都可以完成。
  send(EVENT_NAMES.inited, {
    status: true,
    // long: 当前本人账号只验证了标准音质；宿主按能力选档且不会因高档失败自动降级，因此暂不声明未通过的高档。
    sources: { kg: { name: '酷狗概念直连', type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } },
  });
})();
