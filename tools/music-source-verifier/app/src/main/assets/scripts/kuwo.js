/*!
 * @name 音流·酷我音乐直连
 * @description 酷我 mobi.s 播放地址解析
 * @version 0.1.0
 * @author long
 * @license AGPL-3.0
 *
 * long: 只请求酷我客户端播放接口并按实际格式校验，避免把试听或低码率结果伪装成高音质。
 */
(() => {
  'use strict';

  const { EVENT_NAMES, on, send, request } = globalThis.lx;
  const API = 'https://mobi.kuwo.cn/mobi.s';
  const UA = 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
  const QUALITY = {
    '128k': { br: '128kmp3', minimum: 128000, format: 'mp3' },
    '320k': { br: '320kmp3', minimum: 320000, format: 'mp3' },
    flac: { br: 'flac', minimum: 320000, format: 'flac' },
  };
  const settings = { cookie: '' };
  const text = value => value == null ? '' : String(value).trim();
  const query = params => Object.keys(params).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]))).join('&');

  on(EVENT_NAMES.showConfigView, () => ({
    title: '酷我音乐直连',
    config: [{ key: 'cookie', type: 'password', title: '酷我 Cookie（可留空）', value: settings.cookie,
      description: 'Cookie 仅随请求发送给酷我；匿名可用范围由曲目版权和酷我接口决定。' }],
    onSave(values) {
      const cookie = text(values.cookie);
      if (/[\r\n]/.test(cookie) || cookie.length > 4096) return { result: false, message: 'Cookie 必须是单行且不超过 4096 字符' };
      settings.cookie = cookie;
      return { result: true, message: '酷我 Cookie 已保存' };
    },
  }));

  const get = url => new Promise((resolve, reject) => request(url, {
    method: 'GET', timeout: 15000,
    headers: { 'User-Agent': UA, Referer: 'https://www.kuwo.cn/', ...(settings.cookie ? { Cookie: settings.cookie } : {}) },
  }, (error, response) => {
    if (error || !response || response.statusCode < 200 || response.statusCode >= 300) { reject(new Error('酷我播放地址请求失败')); return; }
    try { resolve(typeof response.body === 'string' ? JSON.parse(response.body) : response.body); }
    catch (_) { reject(new Error('酷我响应格式无法识别')); }
  }));

  send(EVENT_NAMES.inited, { status: true, sources: {
    kw: { actions: ['musicUrl'], qualitys: Object.keys(QUALITY) },
  } });

  on(EVENT_NAMES.request, async payload => {
    if (payload.source !== 'kw' || payload.action !== 'musicUrl') throw new Error('仅处理音流酷我音乐歌曲');
    const music = payload.info && payload.info.musicInfo || {};
    const rid = text(music.songmid);
    const quality = QUALITY[text(payload.info.type)];
    if (!/^\d+$/.test(rid)) throw new Error('酷我歌曲 rid 无效');
    if (!quality) throw new Error('酷我不支持请求的音质');

    const params = {
      f: 'web', source: 'kwplayercar_ar_6.0.0.9_B_jiakong_vh.apk', from: 'PC',
      type: 'convert_url_with_sign', br: quality.br, rid,
      user: 'C_APK_guanwang_' + Date.now() + '314159',
    };
    const result = await get(API + '?' + query(params));
    const data = result && result.data || {};
    const url = text(data.url);
    const actualFormat = text(data.format).toLowerCase().replace(/^\./, '');
    const reportedBitrate = Number(data.bitrate || 0);
    // long: 酷我此接口通常用 kbps 数值返回码率，统一成 bps 后才能正确拒绝降档音源。
    const bitrate = reportedBitrate > 0 && reportedBitrate < 10000 ? reportedBitrate * 1000 : reportedBitrate;
    if (!url || !/^https?:\/\//i.test(url)) throw new Error('酷我未返回可播放地址');
    if (actualFormat && actualFormat !== quality.format) throw new Error('酷我返回格式与请求音质不符');
    if (bitrate && bitrate < quality.minimum) throw new Error('酷我返回码率低于请求档位');
    return url;
  });
})();
