/*
 * long: 独立验证器的只读免费听探针；协议参考 api-enhanced 23d9e9d，
 * 不调用权益领取、曝光、点击或观看完成接口。凭据和加密会话仅保存在手机闭包中。
 */
(() => {
  'use strict';
  const C = globalThis.CryptoJS;
  const utf8 = value => new TextEncoder().encode(String(value));
  const text = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let pos = 0; for (const p of parts) { out.set(p, pos); pos += p.length; } return out; };
  const random = n => crypto.getRandomValues(new Uint8Array(n));
  const word = bytes => C.lib.WordArray.create(bytes);
  const bytes = w => Uint8Array.from({ length: w.sigBytes }, (_, i) => (w.words[i >>> 2] >>> (24 - (i % 4) * 8)) & 255);
  const b64 = value => word(value).toString(C.enc.Base64);
  const un64 = value => bytes(C.enc.Base64.parse(value));
  const staticKey = bytes(C.enc.Hex.parse('ab1d5a430f6bb04a3f01e81ddd72bd916d5ce591248ac128714806d7f8fb1b84'));
  const signKey = utf8('mUHCwVNWJbunMqAHf5MImuirT6plvs6VSFW62MGHstFQxhBGdEoIhLItH3djc4+FB/OKty3+lL2rGeoFBpVe5g==');
  const hmac = (key, data) => bytes(C.HmacSHA256(word(data), word(key)));
  const encrypt = (key, input) => bytes(C.AES.encrypt(word(input), word(key), { mode: C.mode.ECB, padding: C.pad.Pkcs7 }).ciphertext);
  const decrypt = (key, input) => {
    if (!input.length || input.length % 16) throw new Error('加密响应长度无效');
    const padded = bytes(C.AES.decrypt({ ciphertext: word(input) }, word(key), { mode: C.mode.ECB, padding: C.pad.NoPadding }));
    const pad = padded[padded.length - 1];
    if (pad < 1 || pad > 16 || !padded.slice(-pad).every(x => x === pad)) throw new Error('加密响应填充无效');
    return padded.slice(0, -pad);
  };
  const form = data => new URLSearchParams(data).toString();
  let cookie = '', deviceId = '', keyState = null, platform = { osVersion: '16' };
  const parseCookie = value => Object.fromEntries(value.split(';').map(part => { const i = part.indexOf('='); return i > 0 ? [part.slice(0, i).trim(), part.slice(i + 1).trim()] : ['', '']; }));
  const http = (url, options) => new Promise((resolve, reject) => {
    lx.request(url, { timeout: 10000, ...options }, (error, response, body) => {
      if (error || !response) { reject(new Error('免费听网络请求失败')); return; }
      if (response.statusCode !== 200) { reject(new Error('免费听接口HTTP ' + response.statusCode)); return; }
      resolve(body == null ? response.body : body);
    });
  });
  const json = value => typeof value === 'string' ? JSON.parse(value) : value;
  const register = async () => {
    const nonce = Array.from(random(16), x => x % 10).join('');
    const timestamp = String(Date.now());
    // long: 优先复用登录设备标识；缺失时只生成本验证器本地实例 ID，不伪造手机硬件 ID。
    const result = json(await http('https://interface3.music.163.com/api/bsr/sk/get', {
      method: 'POST', form: { appVersion: '9.5.61', currentKeyVersion: '', deviceId, nonce, os: 'android',
        requestType: 'active', signature: b64(hmac(signKey, utf8(timestamp + nonce))), t1: '', t2: '', timestamp, uid: '' },
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': navigator.userAgent,
        Cookie: 'deviceId=' + encodeURIComponent(deviceId) },
    }));
    if (result?.code !== 200 || !result.data?.encryptedData) throw new Error('XEAPI密钥注册未成功');
    const expected = b64(hmac(signKey, utf8(String(result.data.timestamp) + nonce)));
    if (expected !== result.data.signature) throw new Error('XEAPI密钥响应签名不符');
    const decoded = JSON.parse(text(decrypt(staticKey, un64(result.data.encryptedData))));
    if (!decoded.sk || !decoded.publicKey || !decoded.version) throw new Error('XEAPI密钥响应字段不全');
    keyState = decoded;
    return { registered: true };
  };
  const encode = async (path, data, state) => {
    const dynamicKey = random(16);
    const inner = encrypt(staticKey, utf8(JSON.stringify({ content: form(data), queryString: 'e_r=true' })));
    const mask = random(16), xored = inner.map((v, i) => v ^ mask[i & 15]), rotate = (mask[0] & 15) % inner.length;
    const c = encrypt(dynamicKey, join(mask, xored.slice(rotate), xored.slice(0, rotate)));
    const pair = await crypto.subtle.generateKey('X25519', true, ['deriveBits']);
    const ephemeral = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const peer = await crypto.subtle.importKey('raw', un64(state.publicKey), 'X25519', false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'X25519', public: peer }, pair.privateKey, 256));
    const derived = hmac(hmac(new Uint8Array(32), shared), join(ephemeral, Uint8Array.of(1))).slice(0, 16);
    const iv = random(12), aes = await crypto.subtle.importKey('raw', derived, 'AES-GCM', false, ['encrypt']);
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, utf8(b64(dynamicKey) + '|android|' + state.sk)));
    return { C: b64(c).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), S: b64(join(ephemeral, iv, encrypted)), R: b64(encrypt(staticKey, utf8(state.version + '|'))) };
  };
  const decode = async value => {
    // long: 只解开响应并检测 gzip，原始响应不输出，避免把账号与活动标识带入诊断日志。
    const plain = decrypt(utf8('e82ckenh8dichen8'), new Uint8Array(value));
    const result = plain[0] === 0x1f && plain[1] === 0x8b
      ? new Uint8Array(await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()) : plain;
    return JSON.parse(text(result));
  };
  const xeapi = async (path, data) => {
    if (!parseCookie(cookie).MUSIC_U) throw new Error('请先选择本人网易云登录态');
    if (!keyState) await register();
    const headers = { 'User-Agent': navigator.userAgent, 'X-Client-Enc-State': 'ENCRYPTED', 'x-aeapi': 'true',
      'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8', 'x-deviceid': deviceId, 'x-sdeviceid': deviceId,
      'x-os': 'android', 'x-osver': platform.osVersion, 'x-appver': '9.5.61', 'x-music-u': parseCookie(cookie).MUSIC_U,
      Cookie: cookie };
    return await decode(await http('https://interface3.music.163.com/xeapi/' + path.slice(5), {
      method: 'POST', form: await encode(path, data, keyState), binary: true, headers,
    }));
  };
  const query = async () => {
    const result = await xeapi('/api/ad/homepage/free/tab/extend/v2', { entrance: 'FREE_LISTEN_RN' });
    const fields = [];
    const visit = (value, at = '', depth = 0) => {
      if (!value || typeof value !== 'object' || depth > 7) return;
      for (const [key, child] of Object.entries(value)) {
        if (/cookie|token|userid|device|account|nickname|phone|mobile/i.test(key)) continue;
        const loc = at ? at + '.' + key : key;
        if (child && typeof child === 'object') visit(child, loc, depth + 1);
        else if (/code|status|rightsRemainingTime|rightsEndTime|rightsCoverToday|duration|timeLeft|gainFlag/i.test(key) && ['boolean', 'number'].includes(typeof child)) fields.push({ path: loc, value: child });
      }
    };
    visit(result);
    const entry = {};
    for (const name of ['actionUrl', 'ruleUrl']) {
      const value = result.data && result.data[name];
      if (typeof value !== 'string' || !value) continue;
      try { const url = new URL(value); entry[name] = { protocol: url.protocol, host: url.host, path: url.pathname, queryNames: Array.from(url.searchParams.keys()) }; } catch (_) { entry[name] = { present: true, recognizedUrl: false }; }
    }
    const labels = {};
    for (const name of ['title', 'actionTitle', 'status', 'ruleTitle']) {
      const value = result.data && result.data[name];
      if (typeof value === 'string' && value.length < 120 && !/https?:|token|cookie|userid/i.test(value)) labels[name] = value;
    }
    return { code: Number(result.code || 0), fields, entry, labels, rootKeys: Object.keys(result), dataKeys: result.data && typeof result.data === 'object' ? Object.keys(result.data) : [], receivedAt: Date.now() };
  };
  const playback = async (songId, level = 'standard') => {
    if (!/^\d+$/.test(String(songId)) || !['standard', 'exhigh', 'lossless'].includes(level)) throw new Error('播放对照参数无效');
    const result = await xeapi('/api/song/enhance/player/url/v1', { ids: '[' + songId + ']', level, encodeType: 'flac' });
    const item = Array.isArray(result.data) ? result.data[0] : null;
    return { result, item, summary: { songId: String(songId), code: Number(result.code || 0), itemCode: Number(item?.code || 0),
      hasUrl: typeof item?.url === 'string' && /^https?:/.test(item.url), preview: !!(item && (item.freeTrialInfo != null || item.freeTrial === true || item.freeTrial === 1)),
      timeMs: Number(item?.time || 0), bitrate: Number(item?.br || 0), level: String(item?.level || '').replace(/[^a-z]/gi, '').slice(0, 20) } };
  };
  globalThis.NeteaseFreeListen = Object.freeze({
    configure(value, info = {}) {
      if (value !== cookie) keyState = null;
      cookie = String(value || ''); platform = { ...platform, ...info };
      const parsed = parseCookie(cookie);
      deviceId = parsed.deviceId || parsed.sDeviceId || deviceId || 'musicverify-' + crypto.randomUUID();
      return { logged: !!parsed.MUSIC_U, deviceIdFromCookie: !!(parsed.deviceId || parsed.sDeviceId) };
    },
    query, register,
    async playbackCheck(songId, level) { return (await playback(songId, level)).summary; },
    async resolve(songId, expectedSeconds, level = 'standard') {
      const { item, summary } = await playback(songId, level);
      globalThis.__freeListenPlayback = { ...summary, protocol: 'xeapi' };
      if (!summary.hasUrl || summary.code !== 200 || summary.itemCode !== 200 || summary.preview || summary.timeMs < Number(expectedSeconds) * 850) throw new Error('XEAPI尚未返回完整可播放音轨');
      // long: 独立验证器也不能把高档请求降档记成成功，后续扩测仍需检查真实返回的级别。
      if ((level === 'standard' && summary.bitrate < 96000) || (level === 'exhigh' && summary.bitrate < 300000) ||
          (level === 'lossless' && String(item.type || '').toLowerCase() !== 'flac')) throw new Error('XEAPI返回音质低于请求档位');
      return item.url;
    },
    // long: 仅用于无网络的互操作测试，传入的是生成的测试密钥，不暴露真实注册密钥或登录态。
    codec: Object.freeze({ encode, decode }),
  });
})();
