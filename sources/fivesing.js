/*!
 * @name 音流·5sing 直连
 * @description 5sing 歌曲搜索映射与音频地址解析
 * @version 0.1.0
 * @author long
 * @license AGPL-3.0
 */
(() => {
  'use strict';
  const { EVENT_NAMES, on, send, request } = globalThis.lx;
  const SOURCE_IDS = ['kg', 'kw', 'wy', 'tx', 'mg'];
  // long: 两个旧接口尚未提供可用 TLS 入口，保持上游协议；音频本体仍优先使用接口返回的 HTTPS CDN。
  const SEARCH_API = 'http://search.5sing.kugou.com/home/json';
  const URL_API = 'http://mobileapi.5sing.kugou.com/song/getSongUrl';
  const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/125 Mobile Safari/537.36';
  const settings = { cookie: '' };
  const text = value => value == null ? '' : String(value).trim();
  const query = params => Object.keys(params).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]))).join('&');
  const decodeHtml = value => text(value).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
  const normalize = value => decodeHtml(value).toLowerCase().replace(/[\s,，、\/|·.。()（）'"“”\-—_]/g, '');
  const get = url => new Promise((resolve, reject) => request(url, {
    method: 'GET', timeout: 7000,
    headers: { 'User-Agent': UA, Referer: 'https://5sing.kugou.com/', ...(settings.cookie ? { Cookie: settings.cookie } : {}) },
  }, (error, response) => {
    if (error || !response || response.statusCode < 200 || response.statusCode >= 300) { reject(new Error('5sing 请求失败')); return; }
    try { resolve(typeof response.body === 'string' ? JSON.parse(response.body) : response.body); }
    catch (_) { reject(new Error('5sing 响应格式无法识别')); }
  }));
  const matchSong = (items, music) => {
    const title = normalize(music.name);
    const singers = normalize(music.singer).split(/[、,，/|]+/).filter(Boolean);
    const matches = items.filter(item => normalize(item.songName) === title);
    return matches.find(item => {
      const actual = normalize(item.singer);
      return singers.length === 0 || singers.some(singer => actual.includes(singer) || singer.includes(actual));
    });
  };
  on(EVENT_NAMES.showConfigView, () => ({
    title: '5sing 音乐直连',
    config: [{ key: 'cookie', type: 'password', title: '5sing Cookie（可留空）', value: settings.cookie,
      description: 'Cookie 仅发送给 5sing；歌曲版权与接口可用范围由平台决定。' }],
    onSave(values) {
      const cookie = text(values.cookie);
      if (/[\r\n]/.test(cookie) || cookie.length > 4096) return { result: false, message: 'Cookie 必须是单行且不超过 4096 字符' };
      settings.cookie = cookie;
      return { result: true, message: '5sing Cookie 已保存' };
    },
  }));
  send(EVENT_NAMES.inited, { status: true, sources: Object.fromEntries(SOURCE_IDS.map(id => [id, {
    actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'],
  }])) });
  on(EVENT_NAMES.request, async payload => {
    if (!SOURCE_IDS.includes(payload.source) || payload.action !== 'musicUrl') throw new Error('仅处理音流原生曲目的 5sing 候选解析');
    const music = payload.info && payload.info.musicInfo || {};
    const quality = text(payload.info.type);
    if (!['128k', '320k', 'flac'].includes(quality)) throw new Error('5sing 不支持请求的音质');
    if (!text(music.name)) throw new Error('缺少歌曲名，无法搜索 5sing');
    const search = await get(SEARCH_API + '?' + query({ keyword: music.name, sort: '1', page: '1', filter: '0', type: '0' }));
    const item = matchSong(Array.isArray(search.list) ? search.list : [], music);
    if (!item || !item.songId || !item.typeEname) throw new Error('5sing 未找到标题和歌手匹配的歌曲');
    const result = await get(URL_API + '?' + query({ songid: item.songId, songtype: item.typeEname }));
    if (Number(result.code) !== 1000) throw new Error('5sing 当前不允许播放该曲目');
    const data = result.data || {};
    const tier = quality === '128k' ? 'lq' : 'sq';
    const url = text(data[tier + 'url'] || data[tier + 'url_backup']);
    const ext = text(data[tier + 'ext']).toLowerCase().replace(/^\./, '');
    if (!url || !/^https?:\/\//i.test(url)) throw new Error('5sing 未返回请求档位的播放地址');
    if (quality === 'flac' && ext !== 'flac') throw new Error('5sing 未返回 FLAC 音频');
    return url;
  });
})();
