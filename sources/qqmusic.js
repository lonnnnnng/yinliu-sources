/*!
 * @name 音流·QQ 音乐直连
 * @description QQ 音乐 vkey 播放地址解析，Cookie 可选
 *
 * 状态（2026-11-30 实测）：当前不可用。UrlGetVkey 一律返回 104009 "invalidq"，
 * 与登录态、网关、网络环境均无关；app 侧 CgiGetDownUrl 需要真实 app musickey，
 * 网页登录的 qm_keyst 不被接受（10006）。保留文件仅作协议参考，选中会取址失败。
 * @version 0.1.0
 * @author long
 * @license AGPL-3.0
 *
 * long: 接口参数和文件码率前缀参考 guohuiyuan/music-lib（AGPL-3.0），响应只接受 vkey 返回的音频地址。
 */
(() => {
  'use strict';

  const { EVENT_NAMES, on, send, request, utils } = globalThis.lx;
  const API = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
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

  const post = body => new Promise((resolve, reject) => request(API, {
    method: 'POST', body: JSON.stringify(body), timeout: 15000,
    headers: {
      'Content-Type': 'application/json', Referer: 'https://y.qq.com/', 'User-Agent': UA,
      ...(settings.cookie ? { Cookie: settings.cookie } : {}),
    },
  }, (error, response) => {
    if (error || !response || response.statusCode < 200 || response.statusCode >= 300) { reject(new Error('QQ 音乐 vkey 请求失败')); return; }
    const value = response.body;
    try { resolve(typeof value === 'string' ? JSON.parse(value) : value); }
    catch (_) { reject(new Error('QQ 音乐响应格式无法识别')); }
  }));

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

    const fileName = quality.prefix + songMid + songMid + '.' + quality.ext;
    const guidBytes = utils.crypto.randomBytes(8);
    const guid = BigInt('0x' + Array.from(guidBytes, value => value.toString(16).padStart(2, '0')).join('')).toString(10);
    const result = await post({
      comm: { cv: 4747474, ct: 24, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', notice: 0,
        platform: 'yqq.json', needNewCode: 1, uin: 0 },
      req_1: { module: 'music.vkey.GetVkey', method: 'UrlGetVkey', param: {
        guid, songmid: [songMid], songtype: [0], uin: '0', loginflag: 1, platform: '20', filename: [fileName],
      } },
    });
    const response = result && result.req_1;
    const files = response && response.data && response.data.midurlinfo;
    const entry = Array.isArray(files) && files.find(value => text(value.filename) === fileName && text(value.purl));
    if (!response || Number(response.code) !== 0 || !entry) throw new Error('QQ 音乐未返回该账号可播放的 vkey');
    const url = /^https?:\/\//i.test(entry.purl) ? entry.purl : 'https://ws.stream.qqmusic.qq.com/' + entry.purl.replace(/^\/+/, '');
    if (!/^https?:\/\//i.test(url)) throw new Error('QQ 音乐返回地址无效');
    return url;
  });
})();
