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
 *
 * 畅听时长：`music.stream.TaskFreeListen.GetTempVIPInfo` 需要 App 原生签名（10006），
 * 但畅听 H5 页把结果直接写进了首屏 SSR 数据；用同一套 Cookie 请求该页面、
 * 解析 `__ssrFirstPageData__.initData.common.remainFreeTime` 即可拿到剩余秒数。
 * @version 0.4.0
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

  on(EVENT_NAMES.showConfigView, async () => {
    // long: 配置页顺带展示畅听状态（只读）。没 Cookie 时不发请求，直接给出原因。
    let freeText;
    try {
      freeText = describeFreeMode(await readFreeModeState());
    } catch (error) {
      freeText = text(error && error.message) || '畅听状态读取失败';
    }
    // long: 任务状态能让使用者知道还有哪些额度可拿；查不到就不显示这一项。
    let freeTaskText = '';
    try {
      const tasks = await Promise.all([31, 36].map(t => readTaskInfo(t).catch(() => null)));
      const lines = tasks.filter(Boolean).filter(t => t.parts.length)
        .map(t => 'type' + t.type + ' 当前第' + t.current + '档 · ' + t.parts.join(' / '));
      freeTaskText = lines.join('；');
    } catch (_) { freeTaskText = ''; }
    return {
      title: 'QQ 音乐直连',
      config: [
        { key: 'cookie', type: 'password', title: 'QQ 音乐 Cookie', value: settings.cookie,
          description: '128k 取址需要网页登录态；仅在你自愿配置时把个人 Cookie 发给 QQ 音乐。' },
        { key: 'freeMode', type: 'text', title: '畅听状态（只读）', value: freeText, readonly: true },
        ...(freeTaskText ? [{ key: 'freeTask', type: 'text', title: '畅听任务（只读）', value: freeTaskText, readonly: true }] : []),
      ],
      async onSave(values) {
        // long: 保存时立刻回读畅听状态，用户不用关掉再开一次配置页才看到。
        const cookie = text(values.cookie);
        if (/[\r\n]/.test(cookie) || cookie.length > 4096) return { result: false, message: 'Cookie 必须是单行且不超过 4096 字符' };
        settings.cookie = cookie;
        let tail = '';
        try {
          tail = '；' + describeFreeMode(await readFreeModeState());
        } catch (_) {
          tail = '；畅听状态暂不可读';
        }
        return { result: true, message: 'QQ 音乐 Cookie 已保存' + tail };
      },
    };
  });

  // long: 畅听 H5 页面把 remainFreeTime 写进 SSR 数据，无需签名即可读取。
  const FREE_PAGE = 'https://i2.y.qq.com/n3/m/freemode/pages/home/index.html?_hidehd=1&_miniplayer=1';

  /**
   * 畅听记账按「账号 + 设备」两个维度，设备标识是 cookie 里的 uid（页面里叫 OpenUDID）。
   * long: 随机编一个 uid 只会查到空账；必须用登录态自带的那个值。
   */
  const cookieValue = key => {
    const match = new RegExp('(?:^|;)\\s*' + key + '=([^;]*)').exec(settings.cookie || '');
    return match ? text(match[1]) : '';
  };

  const readTaskInfo = type => new Promise((resolve, reject) => {
    const uid = cookieValue('uid');
    if (!settings.cookie) { reject(new Error('未配置 Cookie')); return; }
    if (!uid) { reject(new Error('Cookie 缺少 uid，无法查询畅听任务')); return; }
    const uin = cookieValue('uin').replace(/^o/, '') || '0';
    const comm = { ct: 11, cv: 21000008, OpenUDID: uid, uin, format: 'json' };
    const authst = cookieValue('qm_keyst') || cookieValue('qqmusic_key');
    if (authst) comm.authst = authst;
    request(API, {
      method: 'POST', timeout: 15000,
      headers: { 'Content-Type': 'application/json', Referer: 'https://y.qq.com/',
        'User-Agent': UA, Cookie: settings.cookie },
      body: JSON.stringify({ comm, req_1: { module: 'music.stream.AdsFreeListen',
        method: 'GetTaskInfo', param: { req: { type, PhoneInfo: { osType: 2 } } } } }),
    }, (error, response) => {
      if (error || !response || response.statusCode < 200 || response.statusCode >= 300) {
        reject(new Error('畅听任务请求失败')); return;
      }
      try {
        const parsed = typeof response.body === 'string' ? JSON.parse(response.body) : response.body;
        const rsp = ((parsed.req_1 || {}).data || {}).rsp || {};
        const stages = rsp.taskStages || {};
        // long: taskStages[].status 的确切含义未能确认（实测已到账时仍返回 1），
        // 因此只展示原始状态码，不臆测成"未完成/已完成"，避免给出错误结论。
        const parts = Object.keys(stages).map(k => {
          const st = stages[k] || {};
          const reward = Number(st.rewardValue) || 0;
          const status = st.status == null ? '无状态' : '状态' + st.status;
          return '第' + k + '档:' + status + (reward ? ' +' + Math.round(reward / 60) + '分钟' : '');
        });
        resolve({ type, current: rsp.currentStage || 0, parts });
      } catch (_) { reject(new Error('畅听任务解析失败')); }
    });
  });

  const readFreeModeState = () => new Promise((resolve, reject) => {
    if (!settings.cookie) { reject(new Error('未配置 Cookie')); return; }
    request(FREE_PAGE, {
      method: 'GET', timeout: 15000,
      headers: { 'User-Agent': UA, Referer: 'https://y.qq.com/', Cookie: settings.cookie },
    }, (error, response) => {
      if (error || !response || response.statusCode < 200 || response.statusCode >= 300) {
        reject(new Error('畅听页请求失败')); return;
      }
      const html = text(response.body);
      const match = /__ssrFirstPageData__="((?:[^"\\]|\\.)*)"/.exec(html);
      if (!match) { reject(new Error('畅听页未返回状态数据')); return; }
      try {
        // 页面里是 JSON 字符串字面量：解一次得到 JSON 文本，再解析
        const parsed = JSON.parse(JSON.parse('"' + match[1] + '"'));
        const common = (parsed.initData && parsed.initData.common) || {};
        resolve({
          loggedIn: !!common.isFreeModeUser,
          open: !!common.isFreeModeOpen,
          remainSeconds: Number(common.remainFreeTime) || 0,
          dayLimit: Number(common.dayLimit) || 0,
          hasQuality: !!common.isSoundQualityUser,
        });
      } catch (_) { reject(new Error('畅听页状态解析失败')); }
    });
  });

  const describeFreeMode = state => {
    if (!state.loggedIn) return '未登录：畅听按账号记账，请先配置 QQ 音乐网页 Cookie';
    const minutes = Math.floor(state.remainSeconds / 60);
    const seconds = state.remainSeconds % 60;
    const span = state.remainSeconds > 0 ? minutes + ' 分 ' + seconds + ' 秒' : '0 分（已用完，需看广告补充）';
    return '剩余畅听 ' + span + '；每日上限 ' + state.dayLimit + ' 次；' +
      (state.hasQuality ? '含音质权益' : '不含音质权益（320k 仍需会员）');
  };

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
