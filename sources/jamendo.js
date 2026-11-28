/*!
 * @name 音流·Jamendo 直连
 * @description Jamendo 开放曲库搜索与音频地址解析
 * @version 0.1.0
 * @author long
 * @license AGPL-3.0
 */
(() => {
  'use strict';
  const { EVENT_NAMES, on, send, request } = globalThis.lx;
  const SOURCE_IDS = ['kg', 'kw', 'wy', 'tx', 'mg'];
  const API = 'https://www.jamendo.com/api/search';
  const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/125 Mobile Safari/537.36';
  const text = value => value == null ? '' : String(value).trim();
  const query = params => Object.keys(params).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]))).join('&');
  const normalize = value => text(value).toLowerCase().replace(/[\s,，、\/|·.。()（）'"“”\-—_]/g, '');
  const rotate = (value, bits) => (value << bits) | (value >>> (32 - bits));

  const sha1 = input => {
    const bytes = [];
    // long: Jamendo 的签名输入只有 ASCII 路径和随机数，因此逐字符编码可与标准 UTF-8 SHA-1 保持一致。
    for (let i = 0; i < input.length; i++) bytes.push(input.charCodeAt(i) & 255);
    const bitLength = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    for (let i = 7; i >= 0; i--) bytes.push(i < 4 ? (bitLength >>> (i * 8)) & 255 : 0);
    let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
    for (let offset = 0; offset < bytes.length; offset += 64) {
      const words = new Array(80);
      for (let i = 0; i < 16; i++) {
        const p = offset + i * 4;
        words[i] = ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) | 0;
      }
      for (let i = 16; i < 80; i++) words[i] = rotate(words[i - 3] ^ words[i - 8] ^ words[i - 14] ^ words[i - 16], 1);
      let a = h0, b = h1, c = h2, d = h3, e = h4;
      for (let i = 0; i < 80; i++) {
        let f, k;
        if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
        else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
        else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
        else { f = b ^ c ^ d; k = 0xca62c1d6; }
        const temp = (rotate(a, 5) + f + e + k + words[i]) | 0;
        e = d; d = c; c = rotate(b, 30); b = a; a = temp;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
    }
    return [h0, h1, h2, h3, h4].map(value => (value >>> 0).toString(16).padStart(8, '0')).join('');
  };
  const jamCall = path => {
    const random = String(Math.random());
    return '$' + sha1(path + random) + '*' + random + '~';
  };
  const get = (url, path = '/api/search') => new Promise((resolve, reject) => request(url, {
    method: 'GET', timeout: 7000,
    headers: { 'User-Agent': UA, Referer: 'https://www.jamendo.com/', 'x-jam-call': jamCall(path),
      'x-jam-version': '4gvfvv', 'x-requested-with': 'XMLHttpRequest' },
  }, (error, response) => {
    if (error || !response || response.statusCode < 200 || response.statusCode >= 300) { reject(new Error('Jamendo 请求失败')); return; }
    try { resolve(typeof response.body === 'string' ? JSON.parse(response.body) : response.body); }
    catch (_) { reject(new Error('Jamendo 响应格式无法识别')); }
  }));
  const matchTrack = (items, music) => {
    const title = normalize(music.name);
    const singers = normalize(music.singer).split(/[、,，/|]+/).filter(Boolean);
    const expectedDuration = Number(music.interval || 0);
    return items.find(item => {
      if (normalize(item.name) !== title) return false;
      const artist = normalize(item.artist && item.artist.name);
      if (singers.length && !singers.some(singer => artist.includes(singer) || singer.includes(artist))) return false;
      return !expectedDuration || !Number(item.duration) || Math.abs(Number(item.duration) - expectedDuration) <= Math.max(5, expectedDuration * 0.08);
    });
  };
  send(EVENT_NAMES.inited, { status: true, sources: Object.fromEntries(SOURCE_IDS.map(id => [id, {
    actions: ['musicUrl'], qualitys: ['128k'],
  }])) });
  on(EVENT_NAMES.request, async payload => {
    if (!SOURCE_IDS.includes(payload.source) || payload.action !== 'musicUrl') throw new Error('仅处理音流原生曲目的 Jamendo 候选解析');
    const music = payload.info && payload.info.musicInfo || {};
    const quality = text(payload.info.type);
    if (quality !== '128k') throw new Error('Jamendo 不支持请求的音质');
    if (!text(music.name)) throw new Error('缺少歌曲名，无法搜索 Jamendo');
    const result = await get(API + '?' + query({ query: music.name, type: 'track', limit: '20', identities: 'www' }));
    const items = Array.isArray(result) ? result : result && result.results || [];
    const track = matchTrack(items, music);
    if (!track || !track.id) throw new Error('Jamendo 未找到标题、歌手和时长匹配的歌曲');
    let downloads = track.download || {};
    let streams = track.stream || {};
    const pick = () => downloads.mp32 || downloads.mp3 || streams.mp32;
    if (!pick()) {
      // long: 搜索响应省略高品质地址，详情查询后仍按原档位选择，不能把 mp31 低码率流冒充 320k。
      const details = await get('https://www.jamendo.com/api/tracks?' + query({ id: track.id, identities: 'www' }), '/api/tracks');
      const detail = Array.isArray(details) ? details.find(item => String(item.id) === String(track.id)) : null;
      downloads = detail && detail.download || downloads;
      streams = detail && detail.stream || streams;
    }
    const url = text(pick());
    if (!url || !/^https?:\/\//i.test(url)) throw new Error('Jamendo 未提供至少 128k 的完整下载档');
    const duration = Number(track.duration || 0);
    if (duration && music.interval && duration < Number(music.interval) * 0.92) throw new Error('Jamendo 返回时长不足，已跳过');
    return url;
  });
})();
