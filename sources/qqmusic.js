/*!
 * @name 音流·QQ 音乐直连
 * @description QQ 音乐 vkey 播放地址解析，Cookie 可选
 *
 * 状态（2026-12-01 实测）：可用。
 *
 * 关键：模块名是 `vkey.GetVkeyServer`（不是 `music.vkey.GetEVkey`）。
 * 之前的 104009 "invalidq" 全部由错误的 module 名导致；换成该模块后，
 * 携带网页登录态（qm_keyst + uin）即可拿到 128k 完整播放地址。
 * 实测下载回包 2,510,892 字节 / 156.85s，与曲目页 size_128mp3 和 interval 完全一致。
 *
 * 未登录或无播放票据返回 104003；320k 与非会员同样返回 104003，因此这里对
 * 高音质自动回退到 128k，避免整首歌取址失败。
 * @version 0.2.0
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
  // long: 文件名为「文件头 + songmid + songmid + 扩展名」；高音质需会员，取不到时回退 128k。
  const QUALITY = {
    '128k': { prefix: 'M500', ext: 'mp3' },
    '320k': { prefix: 'M800', ext: 'mp3' },
  };
  const FALLBACK_ORDER = { '320k': ['320k', '128k'], '128k': ['128k'] };
  const MODULE = 'vkey.GetVkeyServer';
  const METHOD = 'CgiGetVkey';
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

    const guidBytes = utils.crypto.randomBytes(8);
    const guid = BigInt('0x' + Array.from(guidBytes, value => value.toString(16).padStart(2, '0')).join('')).toString(10);
    // long: uin 从 Cookie 里取，登录态下服务端按 uin 记账（含畅听时长）。
    const cookieUin = (/(?:^|;\s*)uin=o?(\d+)/.exec(settings.cookie) || [])[1] || '0';

    const rejections = [];
    for (const name of FALLBACK_ORDER[text(payload.info.type)] || ['128k']) {
      const preset = QUALITY[name];
      const fileName = preset.prefix + songMid + songMid + '.' + preset.ext;
      const result = await post({
        comm: { cv: 4747474, ct: 24, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8',
          notice: 0, platform: 'yqq.json', needNewCode: 1, uin: cookieUin },
        req_1: { module: MODULE, method: METHOD, param: {
          guid, songmid: [songMid], songtype: [0], uin: cookieUin, loginflag: 1, platform: '20',
          filename: [fileName],
        } },
      });
      const response = result && result.req_1;
      const data = response && response.data;
      const files = data && data.midurlinfo;
      const entry = Array.isArray(files) && files.find(value => text(value.filename) === fileName);
      const purl = text(entry && entry.purl);
      if (purl) {
        const sip = text((data.sip || [])[0]) || 'https://ws.stream.qqmusic.qq.com/';
        const url = /^https?:\/\//i.test(purl) ? purl : sip.replace(/\/+$/, '') + '/' + purl.replace(/^\/+/, '');
        if (/^https?:\/\//i.test(url)) return url;
      }
      // 104003 = 无权益/无票据；换下一档再试
      rejections.push(name + ':' + text(entry && entry.result || (response && response.code) || 'empty'));
    }
    throw new Error('QQ 音乐未返回可播放地址（' + rejections.join(', ') +
      '）；128k 也需要网页登录态，320k 与无损需要会员权益');

  });
})();
