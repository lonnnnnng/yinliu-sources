/*!
 * @name 音流·咪咕音乐直连
 * @description 咪咕普通完整音轨解析，跳过试听和加密格式
 * @version 0.1.0
 * @author long
 * @license AGPL-3.0
 *
 * long: 咪咕 Z3D/I3D 需要播放器外解密，本源只返回 Media3 能直接播放的 HTTP 音频流。
 */
(() => {
  'use strict';

  const { EVENT_NAMES, on, send, request } = globalThis.lx;
  const SEARCH_API = 'https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/search_all.do';
  const API = 'https://c.musicapp.migu.cn/MIGUM2.0/v2.1/content/listen-url';
  const UA = 'Android_migu/7.41.13 okhttp/3.12.13';
  const SEARCH_SWITCH = JSON.stringify({ song: 1, album: 0, singer: 0, tagSong: 0, mvSong: 0, songlist: 0, bestShow: 0 });
  // long: 匿名实测只确认 PQ 返回完整音轨；先声明可用档位，避免宿主默认 320k 持续请求无地址的 HQ。
  const QUALITY = { '128k': 'PQ' };
  const settings = { cookie: '' };
  const text = value => value == null ? '' : String(value).trim();
  const query = params => Object.keys(params).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]))).join('&');

  on(EVENT_NAMES.showConfigView, () => ({
    title: '咪咕音乐直连',
    config: [{ key: 'cookie', type: 'password', title: '咪咕 Cookie（可留空）', value: settings.cookie,
      description: '仅发送给咪咕接口；完整曲目和音质仍受版权与账号权益限制。' }],
    onSave(values) {
      const cookie = text(values.cookie);
      if (/[\r\n]/.test(cookie) || cookie.length > 4096) return { result: false, message: 'Cookie 必须是单行且不超过 4096 字符' };
      settings.cookie = cookie;
      return { result: true, message: '咪咕 Cookie 已保存' };
    },
  }));

  const get = url => new Promise((resolve, reject) => request(url, {
    method: 'GET', timeout: 15000,
    headers: { 'User-Agent': UA, channel: '0146832', version: '7.41.13', Referer: 'https://music.migu.cn/',
      ...(settings.cookie ? { Cookie: settings.cookie } : {}) },
  }, (error, response) => {
    if (error || !response || response.statusCode < 200 || response.statusCode >= 300) { reject(new Error('咪咕播放地址请求失败')); return; }
    try { resolve(typeof response.body === 'string' ? JSON.parse(response.body) : response.body); }
    catch (_) { reject(new Error('咪咕响应格式无法识别')); }
  }));

  const normalizeUrl = value => {
    let url = text(value);
    if (url.startsWith('//')) url = 'https:' + url;
    if (url.startsWith('ftp://218.200.160.122:21/')) url = 'https://freetyst.nf.migu.cn/' + url.slice('ftp://218.200.160.122:21/'.length);
    return url;
  };

  const findSongIds = async music => {
    const explicitContentId = text(music.contentId);
    const songmid = text(music.songmid);
    const copyrightId = text(music.copyrightId);
    if (explicitContentId) return { contentId: explicitContentId.split('|')[0], copyrightId, songId: '' };

    const params = {
      isCopyright: '1', isCorrect: '1', text: text(music.name), pageNo: '1', pageSize: '20', searchSwitch: SEARCH_SWITCH,
    };
    if (!params.text) throw new Error('咪咕歌曲缺少标题，无法查询 contentId');
    const result = await get(SEARCH_API + '?' + query(params));
    if (result.code && String(result.code) !== '000000') throw new Error('咪咕歌曲 ID 查询失败');
    const candidates = result.songResultData && result.songResultData.result || [];
    const knownIds = [copyrightId, songmid].filter(Boolean);
    let match = candidates.find(item => knownIds.some(id => [item.copyrightId, item.contentId, item.songId, item.id].some(value => text(value) === id)));
    if (!match && knownIds.length === 0) {
      const normalize = value => text(value).toLowerCase().replace(/[\s,，、\/|·.。()（）'"“”\-—_]/g, '');
      const expectedName = normalize(music.name);
      const expectedSingers = normalize(music.singer).split(/[、,，/|]+/).filter(Boolean);
      const titleMatches = candidates.filter(item => normalize(item.songName || item.name) === expectedName);
      match = titleMatches.find(item => {
        const rawSingers = item.singer || item.singerName || (item.singerList || item.singers || item.artists || [])
          .map(singer => typeof singer === 'string' ? singer : singer && singer.name || '').join('/');
        const actualSingers = normalize(rawSingers).split(/[、,，/|]+/).filter(Boolean);
        return expectedSingers.length === 0 || expectedSingers.every(singer => actualSingers.some(actual => actual.includes(singer) || singer.includes(actual)));
      });
    }
    if (!match) throw new Error('咪咕搜索结果未匹配到原曲，已跳过');

    const contentId = text(match.contentId);
    if (!contentId) throw new Error('咪咕搜索结果缺少 contentId');
    return { contentId, copyrightId: copyrightId || text(match.copyrightId), songId: text(match.songId || match.id),
      resourceType: text(match.resourceType), albumId: text(match.albumId) };
  };

  send(EVENT_NAMES.inited, { status: true, sources: {
    mg: { actions: ['musicUrl'], qualitys: Object.keys(QUALITY) },
  } });

  on(EVENT_NAMES.request, async payload => {
    if (payload.source !== 'mg' || payload.action !== 'musicUrl') throw new Error('仅处理音流咪咕音乐歌曲');
    const music = payload.info && payload.info.musicInfo || {};
    const rawId = text(music.songmid);
    const parts = rawId.split('|');
    const toneFlag = QUALITY[text(payload.info.type)];
    if (!toneFlag) throw new Error('咪咕不支持请求的音质');
    // long: 音流当前只把版权 ID 和 songmid 传给播放脚本；按原 ID 回查，避免把 copyrightId 当 contentId 请求。
    const ids = await findSongIds(music);
    const contentId = ids.contentId;
    const resourceType = ids.resourceType || text(parts[1]) || '2';
    if (!contentId) throw new Error('咪咕歌曲 contentId 无效');

    const params = { netType: '01', resourceType, contentId, toneFlag };
    if (ids.copyrightId) params.copyrightId = ids.copyrightId;
    if (ids.songId) params.songId = ids.songId;
    if (music.albumId || ids.albumId) params.albumId = text(music.albumId || ids.albumId);
    const result = await get(API + '?' + query(params));
    if (result.code && String(result.code) !== '000000') throw new Error('咪咕当前不允许播放该曲目');
    const data = result.data || {};
    const url = normalizeUrl(data.url);
    const actualFormat = text(data.formatType || toneFlag).toUpperCase();
    if (!url || !/^https?:\/\//i.test(url)) throw new Error('咪咕未返回可播放地址');
    if (actualFormat === 'LQ' || actualFormat === 'Z3D' || actualFormat === 'I3D' || actualFormat === '3D60') {
      throw new Error('咪咕返回试听或加密音频，已跳过');
    }
    if (actualFormat !== toneFlag) throw new Error('咪咕返回格式与请求音质不符');
    let pathname = url.split('?')[0].toLowerCase();
    try { pathname = decodeURIComponent(pathname); } catch (_) {}
    if (pathname.includes('/wav_3d/') && !pathname.includes('/wav_3d_60s/')) throw new Error('咪咕返回的音频需要额外解密');
    const duration = Number(data.songItem && (data.songItem.duration || data.songItem.timeLength) || 0);
    const expectedDuration = Number(music.interval || 0);
    if (duration && expectedDuration && duration < expectedDuration * 0.85) throw new Error('咪咕返回的是试听片段，已跳过');
    return url;
  });
})();
