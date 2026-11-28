/*!
 * @name 音流·哔哩哔哩音频直连
 * @description 从公开视频匹配完整时长的 DASH 音轨
 * @version 0.1.0
 * @author long
 * @license AGPL-3.0
 */
(() => {
  'use strict';
  const { EVENT_NAMES, on, send, request } = globalThis.lx;
  const SOURCE_IDS = ['kg', 'kw', 'wy', 'tx', 'mg'];
  const API = 'https://api.bilibili.com';
  const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/125 Mobile Safari/537.36';
  const settings = { cookie: '' };
  let anonymousCookie = '';
  const text = value => value == null ? '' : String(value).trim();
  const query = params => Object.keys(params).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]))).join('&');
  const decodeHtml = value => text(value).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
  const normalize = value => decodeHtml(value).toLowerCase().replace(/[\s,，、\/|·.。()（）'"“”\-—_《》【】\[\]]/g, '');
  const parseDuration = value => {
    const raw = text(value);
    if (/^\d+$/.test(raw)) return Number(raw);
    const parts = raw.split(':').map(Number);
    if (parts.length === 2 && parts.every(Number.isFinite)) return parts[0] * 60 + parts[1];
    if (parts.length === 3 && parts.every(Number.isFinite)) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  };
  const get = url => new Promise((resolve, reject) => request(url, {
    method: 'GET', timeout: 7000,
    headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/',
      ...(anonymousCookie || settings.cookie ? { Cookie: [anonymousCookie, settings.cookie].filter(Boolean).join('; ') } : {}) },
  }, (error, response) => {
    if (error || !response || response.statusCode < 200 || response.statusCode >= 300) {
      const status = response && response.statusCode ? ' HTTP ' + response.statusCode : '';
      reject(new Error('哔哩哔哩接口请求失败' + status)); return;
    }
    try { resolve(typeof response.body === 'string' ? JSON.parse(response.body) : response.body); }
    catch (_) { reject(new Error('哔哩哔哩响应格式无法识别')); }
  }));
  const ensureAnonymousCookie = async () => {
    if (anonymousCookie) return;
    const result = await get(API + '/x/frontend/finger/spi');
    const data = result.data || {};
    if (Number(result.code) !== 0 || !data.b_3 || !data.b_4) throw new Error('哔哩哔哩未提供匿名设备标识');
    // long: 公开搜索需要稳定的匿名设备 Cookie；只保留指纹 ID，不创建或伪造登录态。
    anonymousCookie = 'buvid3=' + text(data.b_3) + '; buvid4=' + text(data.b_4);
  };
  const matchVideo = (items, music) => {
    const title = normalize(music.name);
    const artists = normalize(music.singer).split(/[、,，/|]+/).filter(Boolean);
    const expectedDuration = Number(music.interval || 0);
    const matched = items.map(item => ({
      item,
      cleanTitle: normalize(item.title),
      duration: parseDuration(item.duration),
      author: normalize(item.author),
    })).filter(candidate => {
      if (!candidate.item.bvid || !candidate.cleanTitle.includes(title)) return false;
      if (artists.length && !artists.some(artist => candidate.cleanTitle.includes(artist) || candidate.author.includes(artist))) return false;
      if (expectedDuration && candidate.duration && Math.abs(candidate.duration - expectedDuration) > Math.max(8, expectedDuration * 0.12)) return false;
      return true;
    });
    return matched.sort((a, b) => Math.abs(a.duration - expectedDuration) - Math.abs(b.duration - expectedDuration))[0]?.item;
  };
  on(EVENT_NAMES.showConfigView, () => ({
    title: '哔哩哔哩音频直连',
    config: [{ key: 'cookie', type: 'password', title: 'B站 Cookie（可留空）', value: settings.cookie,
      description: '匿名视频可留空；若视频限制登录，粘贴本人 Cookie，仅发送给 bilibili.com。' }],
    onSave(values) {
      const cookie = text(values.cookie);
      if (/[\r\n]/.test(cookie) || cookie.length > 8192) return { result: false, message: 'Cookie 必须是单行且不超过 8192 字符' };
      settings.cookie = cookie;
      return { result: true, message: 'B站 Cookie 已保存' };
    },
  }));
  send(EVENT_NAMES.inited, { status: true, sources: Object.fromEntries(SOURCE_IDS.map(id => [id, {
    actions: ['musicUrl'], qualitys: ['128k', '320k'],
  }])) });
  on(EVENT_NAMES.request, async payload => {
    if (!SOURCE_IDS.includes(payload.source) || payload.action !== 'musicUrl') throw new Error('仅处理音流原生曲目的 B站候选解析');
    const music = payload.info && payload.info.musicInfo || {};
    const quality = text(payload.info.type);
    const minimumBitrate = quality === '320k' ? 320000 : quality === '128k' ? 128000 : 0;
    if (!minimumBitrate) throw new Error('B站不支持请求的音质');
    if (!text(music.name)) throw new Error('缺少歌曲名，无法搜索 B站视频');
    await ensureAnonymousCookie();
    const keyword = [text(music.name), text(music.singer)].filter(Boolean).join(' ');
    const search = await get(API + '/x/web-interface/search/type?' + query({ search_type: 'video', keyword, page: '1', page_size: '20' }));
    if (Number(search.code) !== 0) throw new Error('B站视频搜索失败');
    const video = matchVideo(search.data && search.data.result || [], music);
    if (!video) throw new Error('B站未找到标题、歌手和时长匹配的视频');
    const view = await get(API + '/x/web-interface/view?' + query({ bvid: video.bvid }));
    if (Number(view.code) !== 0) throw new Error('B站视频详情不可用');
    const pages = view.data && view.data.pages || [];
    const expectedDuration = Number(music.interval || 0);
    const page = pages.slice().sort((a, b) => Math.abs(Number(a.duration || 0) - expectedDuration) - Math.abs(Number(b.duration || 0) - expectedDuration))[0];
    if (!page || !page.cid) throw new Error('B站视频没有可用分 P');
    if (expectedDuration && page.duration && Math.abs(Number(page.duration) - expectedDuration) > Math.max(8, expectedDuration * 0.12)) {
      throw new Error('B站视频时长与原曲不符，已跳过');
    }
    const play = await get(API + '/x/player/playurl?' + query({ fnval: '80', qn: '127', bvid: video.bvid, cid: page.cid }));
    if (Number(play.code) !== 0) throw new Error('B站音频流请求失败');
    const data = play.data || {};
    const duration = Number(data.timelength || 0) / 1000;
    if (expectedDuration && duration && duration < expectedDuration * 0.88) throw new Error('B站返回音频时长不足，已跳过');
    const audio = (data.dash && data.dash.audio || []).map(item => ({
      url: text(item.baseUrl || item.base_url), bitrate: Number(item.bandwidth || 0),
    })).filter(item => item.url && /^https?:\/\//i.test(item.url) && item.bitrate >= minimumBitrate);
    audio.sort((a, b) => b.bitrate - a.bitrate);
    if (!audio.length) throw new Error('B站没有达到请求档位的 DASH 音轨');
    return audio[0].url;
  });
})();
