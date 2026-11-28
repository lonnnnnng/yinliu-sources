/*!
 * @name 音流·B站本机转发
 * @description 通过本机转发服务补齐 B站音频 Referer
 * @version 0.1.0
 * @author long
 * @license AGPL-3.0
 */
(() => {
  'use strict';
  const { EVENT_NAMES, on, send, request } = globalThis.lx;
  const SOURCE_IDS = ['kg', 'kw', 'wy', 'tx', 'mg'];
  const settings = { serviceUrl: '', serviceToken: '', cookie: '' };
  const text = value => value == null ? '' : String(value).trim();

  on(EVENT_NAMES.showConfigView, () => ({
    title: 'B站本机转发',
    config: [
      { key: 'serviceUrl', type: 'input', title: '本机服务地址', value: settings.serviceUrl,
        description: '填写电脑局域网地址，例如 http://192.168.1.2:8765。电脑需保持服务运行。' },
      { key: 'serviceToken', type: 'password', title: '本机服务令牌', value: settings.serviceToken,
        description: '填写启动服务时生成的令牌，只向这台电脑发送。' },
      { key: 'cookie', type: 'password', title: '本人 B站 Cookie（可留空）', value: settings.cookie,
        description: '仅发送给本人电脑的转发服务和 B站；公开可播视频无需登录。' },
    ],
    onSave(values) {
      const serviceUrl = text(values.serviceUrl).replace(/\/+$/, '');
      const serviceToken = text(values.serviceToken);
      const cookie = text(values.cookie);
      if (serviceUrl && !/^https?:\/\/[a-z0-9.\-\[\]:]+$/i.test(serviceUrl)) return { result: false, message: '本机服务地址格式无效' };
      if (serviceUrl && serviceToken.length < 24) return { result: false, message: '本机服务令牌至少需要 24 个字符' };
      if (/[\r\n]/.test(cookie) || cookie.length > 8192) return { result: false, message: 'Cookie 必须是单行且不超过 8192 字符' };
      if (/[\r\n]/.test(serviceToken)) return { result: false, message: '服务令牌必须是单行' };
      Object.assign(settings, { serviceUrl, serviceToken, cookie });
      return { result: true, message: '本机转发配置已保存' };
    },
  }));

  send(EVENT_NAMES.inited, { status: true, sources: Object.fromEntries(SOURCE_IDS.map(id => [id, {
    actions: ['musicUrl'], qualitys: ['128k', '320k'],
  }])) });

  on(EVENT_NAMES.request, async payload => {
    if (!SOURCE_IDS.includes(payload.source) || payload.action !== 'musicUrl') throw new Error('仅处理音流原生曲目的 B站候选解析');
    const music = payload.info && payload.info.musicInfo || {};
    const quality = text(payload.info.type);
    if (!['320k', '128k'].includes(quality)) throw new Error('B站不支持请求的音质');
    if (!text(music.name)) throw new Error('缺少歌曲名，无法搜索 B站视频');
    if (!settings.serviceUrl || !settings.serviceToken) throw new Error('请先启动并配置本机 B站转发服务');
    // long: 当前宿主只能把 URL 交给播放器，无法携带 Referer；媒体读取经本机转发后才可通过 CDN 校验。
    return await new Promise((resolve, reject) => request(settings.serviceUrl + '/resolve', {
      method: 'POST', timeout: 14000,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + settings.serviceToken },
      body: JSON.stringify({ name: text(music.name), singer: text(music.singer), interval: text(music.interval), quality, cookie: settings.cookie }),
    }, (error, response) => {
      if (error || !response) { reject(new Error('连接本机 B站转发服务失败')); return; }
      let result;
      try { result = typeof response.body === 'string' ? JSON.parse(response.body) : response.body; }
      catch (_) { reject(new Error('本机 B站转发响应无法识别')); return; }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        reject(new Error(text(result && result.error) || ('本机 B站转发 HTTP ' + response.statusCode))); return;
      }
      const url = text(result && result.url);
      if (!url.startsWith(settings.serviceUrl + '/audio/')) { reject(new Error('本机 B站转发未返回本站音频地址')); return; }
      resolve(url);
    }));
  });
})();
