/*!
 * @name 音流·JOOX 直连
 * @description JOOX 跨曲库匹配，拒绝匿名试听流
 * @version 0.1.0
 * @author long
 * @license AGPL-3.0
 */
(() => {
  'use strict';
  const { EVENT_NAMES, on, send, request, utils } = globalThis.lx;
  const SOURCE_IDS = ['kg', 'kw', 'wy', 'tx', 'mg'];
  const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/125 Mobile Safari/537.36';
  const settings = { cookie: '' };
  const text = value => value == null ? '' : String(value).trim();
  const query = params => Object.keys(params).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]))).join('&');
  const normalize = value => text(value).toLowerCase().replace(/[\s,，、\/|·.。()（）'"“”\-—_]/g, '');
  const get = url => new Promise((resolve, reject) => request(url, {
    method: 'GET', timeout: 7000,
    headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', Origin: 'https://www.joox.com', Referer: 'https://www.joox.com/',
      ...(settings.cookie ? { Cookie: settings.cookie } : {}) },
  }, (error, response) => {
    if (error || !response || response.statusCode < 200 || response.statusCode >= 300) { reject(new Error('JOOX 请求失败')); return; }
    try { resolve(typeof response.body === 'string' ? JSON.parse(response.body) : response.body); }
    catch (_) { reject(new Error('JOOX 响应格式无法识别')); }
  }));
  const cookieValues = () => Object.fromEntries(settings.cookie.split(';').map(item => {
    const index = item.indexOf('=');
    return index < 0 ? [] : [item.slice(0, index).trim(), item.slice(index + 1).trim()];
  }).filter(item => item.length === 2));
  const streamMatches = (url, quality) => {
    let path = url.split('?')[0].toUpperCase();
    if (quality === 'flac') return /F000|\.FLAC$|\/FLAC\//.test(path);
    if (quality === '320k') return /M800/.test(path);
    return /M800|M400|M500|C400/.test(path);
  };
  on(EVENT_NAMES.showConfigView, () => ({
    title: 'JOOX 直连',
    config: [{ key: 'cookie', type: 'password', title: '本人 JOOX Cookie（匿名通常仅试听）', value: settings.cookie,
      description: 'Cookie 仅发送给 JOOX；脚本不使用上游仓库内的固定账号或转发 IP。' }],
    onSave(values) {
      const cookie = text(values.cookie);
      if (/[\r\n]/.test(cookie) || cookie.length > 8192) return { result: false, message: 'Cookie 必须是单行且不超过 8192 字符' };
      settings.cookie = cookie;
      return { result: true, message: 'JOOX Cookie 已保存' };
    },
  }));
  send(EVENT_NAMES.inited, { status: true, sources: Object.fromEntries(SOURCE_IDS.map(id => [id, {
    actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'],
  }])) });
  on(EVENT_NAMES.request, async payload => {
    if (!SOURCE_IDS.includes(payload.source) || payload.action !== 'musicUrl') throw new Error('仅处理音流原生曲目的 JOOX 候选解析');
    const music = payload.info && payload.info.musicInfo || {};
    const quality = text(payload.info.type);
    if (!['128k', '320k', 'flac'].includes(quality)) throw new Error('JOOX 不支持请求的音质');
    if (!text(music.name)) throw new Error('缺少歌曲名，无法搜索 JOOX');
    const result = await get('https://cache.api.joox.com/openjoox/v3/search?' + query({ country: 'sg', lang: 'zh_cn', keyword: music.name }));
    const songs = (result.section_list || []).flatMap(section => section.item_list || [])
      .flatMap(item => item.song || []).map(item => item.song_info).filter(Boolean);
    const singers = text(music.singer).split(/[、,，/|]+/).map(normalize).filter(Boolean);
    const duration = Number(music.interval || 0);
    const song = songs.find(item => normalize(item.name) === normalize(music.name)
      && (!singers.length || singers.some(singer => (item.artist_list || []).some(artist => normalize(artist.name) === singer)))
      && (!duration || !Number(item.play_duration) || Math.abs(Number(item.play_duration) - duration) <= Math.max(5, duration * 0.08)));
    if (!song || !song.id) throw new Error('JOOX 未找到标题、歌手和时长匹配的歌曲');
    const values = cookieValues();
    // long: 匿名 uid/usk 保持为空；固定账号字段可能属于别人，不能作为可分发源的默认身份。
    const signed = [['country', 'sg'], ['lang', 'zh_cn'], ['lyric', 1], ['fs', 1], ['im', 0],
      ['uid', values.wmid || ''], ['usk', values.session_key || ''], ['id', song.id]];
    const secret = utils.crypto.md5('Jo0x@t3Nc3nT' + signed.map(pair => pair[0] + '=' + encodeURIComponent(String(pair[1]))).join('&'));
    const params = Object.fromEntries(signed.slice(0, -1));
    params.secret = secret;
    const detail = await get('https://cache.api.joox.com/openjoox2/v1/track/' + text(song.id).replace(/\//g, '_') + '?' + query(params));
    const actualDuration = Number(detail.play_duration || 0);
    if (detail.node_is_preview || (duration && actualDuration && actualDuration < duration * 0.92)) throw new Error('JOOX 仅返回试听，需本人可播放账号');
    if (detail.is_playable === false || Number(detail.error_code || 0) !== 0) throw new Error('JOOX 当前账号或地区无完整播放权限');
    const urls = (detail.play_url_list || []).map(text).filter(url => /^https?:\/\//i.test(url) && streamMatches(url, quality));
    if (!urls.length) throw new Error('JOOX 未返回对应档位的完整音轨');
    return urls[0];
  });
})();
