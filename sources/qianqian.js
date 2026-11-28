/*!
 * @name 音流·千千音乐直连
 * @description 千千公开曲库搜索与音频地址解析，拒绝试听片段
 * @version 0.1.0
 * @author long
 * @license AGPL-3.0
 */
(() => {
  'use strict';
  const { EVENT_NAMES, on, send, request, utils } = globalThis.lx;
  const SOURCE_IDS = ['kg', 'kw', 'wy', 'tx', 'mg'];
  const API = 'https://music.91q.com/v1/search';
  const TRACK_API = 'https://music.91q.com/v1/song/tracklink';
  const APP_ID = '16073360';
  const SECRET = '0b50b02fd0d73a9c4c8c3a781c30845f';
  const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/125 Mobile Safari/537.36';
  const settings = { cookie: '' };
  const text = value => value == null ? '' : String(value).trim();
  const query = params => Object.keys(params).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]))).join('&');
  const normalize = value => text(value).toLowerCase().replace(/[\s,，、\/|·.。()（）'"“”\-—_]/g, '');
  const sign = async params => {
    const values = { ...params, timestamp: String(Math.floor(Date.now() / 1000)) };
    const sorted = Object.keys(values).sort().map(key => key + '=' + values[key]).join('&');
    values.sign = await utils.crypto.md5(sorted + SECRET);
    return values;
  };
  const get = url => new Promise((resolve, reject) => request(url, {
    method: 'GET', timeout: 7000,
    headers: { 'User-Agent': UA, Referer: 'https://music.91q.com/player', ...(settings.cookie ? { Cookie: settings.cookie } : {}) },
  }, (error, response) => {
    if (error || !response || response.statusCode < 200 || response.statusCode >= 300) { reject(new Error('千千音乐请求失败')); return; }
    try { resolve(typeof response.body === 'string' ? JSON.parse(response.body) : response.body); }
    catch (_) { reject(new Error('千千音乐响应格式无法识别')); }
  }));
  const matchTrack = (items, music) => {
    const title = normalize(music.name);
    const singers = normalize(music.singer).split(/[、,，/|]+/).filter(Boolean);
    const expectedDuration = Number(music.interval || 0);
    return items.find(item => {
      if (Number(item.isVip || 0) !== 0 || normalize(item.title) !== title) return false;
      const artists = (item.artist || []).map(artist => normalize(artist.name)).filter(Boolean);
      if (singers.length && !singers.some(singer => artists.some(artist => artist.includes(singer) || singer.includes(artist)))) return false;
      return !expectedDuration || !Number(item.duration) || Math.abs(Number(item.duration) - expectedDuration) <= Math.max(5, expectedDuration * 0.08);
    });
  };
  on(EVENT_NAMES.showConfigView, () => ({
    title: '千千音乐直连',
    config: [{ key: 'cookie', type: 'password', title: '千千 Cookie（可留空）', value: settings.cookie,
      description: 'Cookie 仅随请求发送给千千；登录权益和曲目版权决定可播放范围。' }],
    onSave(values) {
      const cookie = text(values.cookie);
      if (/[\r\n]/.test(cookie) || cookie.length > 4096) return { result: false, message: 'Cookie 必须是单行且不超过 4096 字符' };
      settings.cookie = cookie;
      return { result: true, message: '千千 Cookie 已保存' };
    },
  }));
  send(EVENT_NAMES.inited, { status: true, sources: Object.fromEntries(SOURCE_IDS.map(id => [id, {
    actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'],
  }])) });
  on(EVENT_NAMES.request, async payload => {
    if (!SOURCE_IDS.includes(payload.source) || payload.action !== 'musicUrl') throw new Error('仅处理音流原生曲目的千千候选解析');
    const music = payload.info && payload.info.musicInfo || {};
    const quality = text(payload.info.type);
    const rate = quality === 'flac' ? '3000' : quality === '320k' ? '320' : quality === '128k' ? '128' : '';
    if (!rate) throw new Error('千千音乐不支持请求的音质');
    if (!text(music.name)) throw new Error('缺少歌曲名，无法搜索千千音乐');
    const searchParams = await sign({ word: music.name, type: '1', pageNo: '1', pageSize: '20', appid: APP_ID });
    const search = await get(API + '?' + query(searchParams));
    if (!search.state || Number(search.errno) !== 22000) throw new Error('千千音乐搜索失败');
    const item = matchTrack(search.data && search.data.typeTrack || [], music);
    if (!item || !item.TSID) throw new Error('千千未找到标题、歌手和时长匹配的非 VIP 歌曲');
    const fileInfo = item.rateFileInfo && item.rateFileInfo[rate];
    if (!fileInfo) throw new Error('千千未提供请求档位的完整音轨');
    const linkParams = await sign({ TSID: item.TSID, appid: APP_ID, rate });
    const result = await get(TRACK_API + '?' + query(linkParams));
    if (!result.state || Number(result.errno) !== 22000) throw new Error('千千播放地址请求失败');
    const data = result.data || {};
    const url = text(data.path);
    if (!url || !/^https?:\/\//i.test(url)) throw new Error('千千未返回完整音轨地址');
    const duration = Number(data.duration || 0);
    if (duration && music.interval && duration < Number(music.interval) * 0.92) throw new Error('千千返回的是试听片段，已跳过');
    return url;
  });
})();
