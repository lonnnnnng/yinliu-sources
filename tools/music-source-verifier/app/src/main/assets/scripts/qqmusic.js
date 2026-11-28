/*!
 * @name 音流·QQ 音乐直连
 * @description QQ 音乐 vkey 播放地址解析，Cookie 可选
 * @version 0.1.1
 * @author long
 * @license AGPL-3.0
 *
 * long: 接口参数和文件码率前缀参考 guohuiyuan/music-lib（AGPL-3.0），响应只接受 vkey 返回的音频地址。
 */
(() => {
  'use strict';

  const { EVENT_NAMES, on, send, request, utils } = globalThis.lx;
  const UA = 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
  const QUALITY = {
    '128k': { prefix: 'M500', ext: 'mp3' },
    '320k': { prefix: 'M800', ext: 'mp3' },
    flac: { prefix: 'F000', ext: 'flac' },
  };
  const settings = { cookie: '' };
  const text = value => value == null ? '' : String(value).trim();

  on(EVENT_NAMES.showConfigView, () => ({
    title: 'QQ 音乐直连',
    config: [{ key: 'cookie', type: 'password', title: 'QQ 音乐 Cookie（可留空）', value: settings.cookie,
      description: '匿名取址可能被 QQ 音乐拒绝；仅在你自愿配置时把个人 Cookie 发给 QQ 音乐。' }],
    onSave(values) {
      const cookie = text(values.cookie);
      if (/[\r\n]/.test(cookie) || cookie.length > 4096) return { result: false, message: 'Cookie 必须是单行且不超过 4096 字符' };
      settings.cookie = cookie;
      return { result: true, message: 'QQ 音乐 Cookie 已保存' };
    },
  }));

  // long: QQ 当前取址要求签名；SHA-1 在脚本内实现，保持音流宿主仅有 MD5/AES helper 时仍可运行。
  const sha1 = value => {
    const input = utils.buffer.from(value), length = input.length;
    const bytes = new Uint8Array(Math.ceil((length + 9) / 64) * 64);
    bytes.set(input); bytes[length] = 128;
    const bits = length * 8;
    for (let index = 0; index < 8; index++) bytes[bytes.length - 1 - index] = Math.floor(bits / (2 ** (index * 8))) & 255;
    let a = 0x67452301, b = 0xefcdab89, c = 0x98badcfe, d = 0x10325476, e = 0xc3d2e1f0;
    const rotate = (word, count) => (word << count) | (word >>> (32 - count));
    for (let offset = 0; offset < bytes.length; offset += 64) {
      const words = new Int32Array(80);
      for (let index = 0; index < 16; index++) {
        const at = offset + index * 4;
        words[index] = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
      }
      for (let index = 16; index < 80; index++) words[index] = rotate(words[index - 3] ^ words[index - 8] ^ words[index - 14] ^ words[index - 16], 1);
      let aa = a, bb = b, cc = c, dd = d, ee = e;
      for (let index = 0; index < 80; index++) {
        const f = index < 20 ? ((bb & cc) | (~bb & dd)) : index < 40 || index >= 60 ? (bb ^ cc ^ dd) : ((bb & cc) | (bb & dd) | (cc & dd));
        const k = index < 20 ? 0x5a827999 : index < 40 ? 0x6ed9eba1 : index < 60 ? 0x8f1bbcdc : 0xca62c1d6;
        const next = (rotate(aa, 5) + f + ee + k + words[index]) | 0;
        ee = dd; dd = cc; cc = rotate(bb, 30); bb = aa; aa = next;
      }
      a = (a + aa) | 0; b = (b + bb) | 0; c = (c + cc) | 0; d = (d + dd) | 0; e = (e + ee) | 0;
    }
    return [a, b, c, d, e].map(word => (word >>> 0).toString(16).padStart(8, '0')).join('');
  };
  const sign = value => {
    const hash = sha1(value);
    const xor = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179];
    const bytes = Uint8Array.from(xor, (byte, index) => byte ^ parseInt(hash.slice(index * 2, index * 2 + 2), 16));
    const first = [23, 14, 6, 36, 16, 40, 7, 19].map(index => hash[index] || '').join('');
    const last = [16, 1, 32, 12, 19, 27, 8, 5].map(index => hash[index]).join('');
    return ('zzc' + first + utils.buffer.bufToString(bytes, 'base64').replace(/[\\/+=]/g, '') + last).toLowerCase();
  };
  const gtk = key => {
    let hash = 5381;
    for (let index = 0; index < key.length; index++) hash = (hash + (hash << 5) + key.charCodeAt(index)) | 0;
    return hash & 0x7fffffff;
  };

  const post = value => new Promise((resolve, reject) => {
    const body = JSON.stringify(value);
    // long: 签名必须对应发送的同一串 JSON；不在签名后再次序列化正文。
    request('https://u.y.qq.com/cgi-bin/musics.fcg?sign=' + encodeURIComponent(sign(body)), {
    method: 'POST', body, timeout: 15000,
    headers: {
      'Content-Type': 'application/json', Referer: 'https://y.qq.com/', Origin: 'https://y.qq.com', 'User-Agent': UA,
      ...(settings.cookie ? { Cookie: settings.cookie } : {}),
    },
  }, (error, response) => {
    if (error || !response || response.statusCode < 200 || response.statusCode >= 300) { reject(new Error('QQ 音乐 vkey 请求失败')); return; }
    const value = response.body;
    try { resolve(typeof value === 'string' ? JSON.parse(value) : value); }
    catch (_) { reject(new Error('QQ 音乐响应格式无法识别')); }
  });
  });

  send(EVENT_NAMES.inited, { status: true, sources: {
    tx: { actions: ['musicUrl'], qualitys: Object.keys(QUALITY) },
  } });

  on(EVENT_NAMES.request, async payload => {
    if (payload.source !== 'tx' || payload.action !== 'musicUrl') throw new Error('仅处理音流 QQ 音乐歌曲');
    const music = payload.info && payload.info.musicInfo || {};
    const songMid = text(music.songmid);
    const quality = QUALITY[text(payload.info.type)];
    if (!/^[a-z0-9]{10,32}$/i.test(songMid)) throw new Error('QQ 音乐 songmid 无效');
    if (!quality) throw new Error('QQ 音乐不支持请求的音质');

    // long: 曲目 MID 与媒体 MID 不一定相同；分别探测上游两种文件名，仅接受对应条目返回的 purl。
    const mediaMid = text(music.strMediaMid || music.media_mid) || songMid;
    if (!/^[a-z0-9]{10,32}$/i.test(mediaMid)) throw new Error('QQ 音乐媒体 MID 无效');
    const filenames = Array.from(new Set([mediaMid, mediaMid + mediaMid, songMid + songMid]))
      .map(mid => quality.prefix + mid + '.' + quality.ext);
    const cookies = Object.fromEntries(settings.cookie.split(';').map(part => {
      const index = part.indexOf('=');
      let value = part.slice(index + 1).trim();
      try { value = decodeURIComponent(value); } catch (_) {}
      return index > 0 ? [part.slice(0, index).trim(), value] : ['', ''];
    }));
    // long: 与官网一样按 wxopenid 选择 wxuin；QQ 与微信账号 ID 不能互相替代，密钥只用于 g_tk 和 Cookie。
    const rawUin = text((cookies.wxopenid ? cookies.wxuin : cookies.uin) || cookies.p_uin).replace(/^o/, '').replace(/^0+(?=\d)/, '');
    const uin = /^\d+$/.test(rawUin) ? rawUin : '0';
    const guidBytes = utils.crypto.randomBytes(4);
    const guid = BigInt('0x' + Array.from(guidBytes, value => value.toString(16).padStart(2, '0')).join('')).toString(10);
    const comm = { cv: 4747474, ct: 24, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', notice: 0,
      platform: 'yqq.json', needNewCode: 1, uin,
      g_tk: gtk(cookies.skey || cookies.qqmusic_key || ''),
      g_tk_new_20200303: gtk(cookies.qqmusic_key || cookies.p_skey || cookies.skey || cookies.p_lskey || cookies.lskey || '') };
    const failures = [];
    for (const [module, method] of [['music.vkey.GetEVkey', 'GetUrl'], ['music.vkey.GetVkey', 'UrlGetVkey']]) {
      const result = await post({ comm, req_1: { module, method, param: {
        guid, songmid: filenames.map(() => songMid), songtype: filenames.map(() => 0), uin,
        loginflag: 1, platform: '20', xcdn: 1, filename: filenames,
      } } });
      const response = result && result.req_1;
      const data = response && response.data || {};
      const files = Array.isArray(data.midurlinfo) ? data.midurlinfo : [];
      const entry = files.find(value => filenames.includes(text(value.filename)) && text(value.purl) && Number(value.result || 0) === 0);
      if (Number(result.code) === 0 && response && Number(response.code) === 0 && entry) {
        const prefixes = (data.thirdip || []).concat(data.sip || []);
        const base = prefixes.find(value => /^https?:\/\//i.test(text(value))) || 'https://ws6.stream.qqmusic.qq.com/';
        const url = /^https?:\/\//i.test(entry.purl) ? entry.purl : base.replace(/\/?$/, '/') + entry.purl.replace(/^\/+/, '');
        if (!/^https?:\/\//i.test(url)) throw new Error('QQ 音乐返回地址无效');
        return url;
      }
      // long: req_1.code=0 不代表曲目允许播放；保留每首歌的数字 result，避免把 104003 隐藏成业务码 0。
      failures.push('请求=' + Number(response && response.code || result.code || 0) + '，歌曲=' +
        Array.from(new Set(files.map(value => Number(value.result || 0)))).join('/'));
    }
    throw new Error('QQ 音乐未返回完整播放地址（' + failures.join('；') + '）；需继续核对平台响应和曲目权限');
  });
})();
