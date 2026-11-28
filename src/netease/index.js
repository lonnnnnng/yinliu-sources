import { createNeteaseClient } from './client.js';

const host = globalThis.lx;
const client = createNeteaseClient(host);
let cookie = '';
const toggleOf = value => ['开启', 'on', 'true', '1'].includes(String(value == null ? '' : value).trim().toLowerCase());
// long: 标题要一眼看出版权状态：登录有效显示剩余时长，未登录/失效直接写状态，
// 避免用户以为"有额度但播不了"是脚本 bug。
const minutesOf = ms => Math.floor((Number(ms) || 0) / 60000);
// long: 一句话描述"能不能用、还剩多少"，保存结果与字段说明都复用它，避免两处口径不一致。
const describeLogin = (login, rights) => {
  if (!login || login.state === 'anonymous') return '当前未登录，VIP 曲只能试听';
  if (login.state === 'expired') return '登录已失效，请重新填写 MUSIC_U';
  if (login.state === 'unknown') return '登录态待确认（网络或密钥异常）';
  const minutes = rights ? minutesOf(rights.rightsRemainingTime) : 0;
  if (!minutes) return '已登录，免费听额度已用尽';
  return '已登录，免费听剩余 ' + Math.floor(minutes / 60) + ' 小时 ' + (minutes % 60) + ' 分钟';
};
const titleState = () => {
  const login = client.loginStatus();
  if ((login.state === 'anonymous' || login.state === 'unknown') && !client.cookieHasUser()) return { kind: 'anonymous' };
  if (login.state === 'anonymous') return { kind: 'anonymous' };
  if (login.state === 'expired') return { kind: 'expired' };
  if (login.state === 'unknown') return { kind: 'unknown', code: login.code };
  const rights = client.rightsStatus();
  if (!rights) return { kind: 'valid-unread' };
  return { kind: 'valid', minutes: minutesOf(rights.rightsRemainingTime) };
};
const titleOf = () => {
  const state = titleState();
  if (state.kind === 'anonymous') return '网易云 XEAPI 直连（未登录）';
  if (state.kind === 'expired') return '网易云 XEAPI 直连（登录已失效，请重新配置）';
  if (state.kind === 'unknown') return '网易云 XEAPI 直连（登录态待确认）';
  if (state.kind === 'valid-unread') return '网易云 XEAPI 直连（已登录，权益未读取）';
  if (!state.minutes) return '网易云 XEAPI 直连（免费听已用尽）';
  const hours = Math.floor(state.minutes / 60), mins = state.minutes % 60;
  return '网易云 XEAPI 直连（免费听剩余 ' + (hours ? hours + ' 小时 ' : '') + mins + ' 分钟）';
};
// long: 配置页只回显最近一次真实查询/领取结果，不猜测、不缓存过期结论，播放失败时源内会再查一次。
const rightsLine = () => {
  const snapshot = client.rightsStatus();
  const claim = client.claimStatus();
  const parts = [];
  parts.push(snapshot
    ? (snapshot.rightsRemainingTime > 0 ? '上次读取：免费听剩余 ' + Math.floor(snapshot.rightsRemainingTime / 60000) + ' 分钟。'
      : '上次读取：免费听已用尽。')
    : '尚未读取免费听权益，播放时会自动复查。');
  if (claim && claim.times > 0) parts.push('上次播放自动领取 ' + claim.minutes + ' 分钟（' + claim.times + ' 次）。');
  else if (claim && claim.error) parts.push('上次自动领取未成功：' + claim.error + '。');
  return parts.join('');
};
host.on(host.EVENT_NAMES.showConfigView, async () => {
  const settings = client.settings();
  // long: 只有"确实有 Cookie"才探测，避免导入/恢复这类空配置场景发起网络请求；
  // 30 秒内不重复探测，防止反复开关配置页打接口。探测失败不影响打开配置。
  // long: 用"宿主回填后的字段值"来探测：openConfig 返回的 config 会被宿主覆盖成已保存的 Cookie，
  // 但脚本这一侧仍只有闭包里的 settings.cookie。因此只要闭包里没有 Cookie，
  // 标题就如实写"未登录"——它描述的就是这个编辑实例的当前状态，不伪造。
  if (client.cookieHasUser()) {
    const seen = client.loginStatus();
    if (!seen || seen.state !== 'valid' || Date.now() - seen.checkedAt > 30000) {
      await client.refreshStatus().catch(() => null);
    }
  }
  return {
    title: titleOf(),
    config: [
      // long: 明确标注必填项与留空后果，避免把"匿名只放免费曲"误解成完整能力。
      { key: 'cookie', type: 'password', title: '【必填】网易云 MUSIC_U', value: cookie,
        description: '取址与自动领取都依赖它。留空的后果：只走匿名 EAPI，VIP 独占曲仅返回试听、' +
          '320k/FLAC 多数拿不到，且不会触发任何广告额度领取。' + rightsLine() },
      { key: 'autoClaim', type: 'input', title: '【登录后生效】播放时自动补领免费听时长（开启/关闭）',
        value: settings.autoClaim ? '开启' : '关闭',
        description: '仅在已填 MUSIC_U 时生效，匿名不触发。遇到只返回试听的曲目时自动调广告领取接口补齐免费听时长后重试取址。' },
      { key: 'claimTimes', type: 'input', title: '【登录后生效】每次播放最多补领次数（0–5）', value: String(settings.claimTimes),
        description: '实测单次领取约 30 分钟；填 0 等同关闭。同一账号 3 秒内不会重复领取，避免连播时反复请求。' },
      { key: 'strictQuality', type: 'input', title: '严格档位校验（开启/关闭）', value: settings.strictQuality ? '开启' : '关闭',
        description: '关闭时：请求 320k 但账号/曲目只给 128k 仍按 128k 播放（能听优先，界面上仍显示 320k）。' +
          '开启时：实际码率低于请求档位就报错，交给其它源兜底（标签准确，但该曲可能无源可放）。' +
          '注意：320k/FLAC 能否拿到取决于账号权益（非会员的 VIP 曲上限为 128k），不是开关能改变的。' },
    ],
    // long: 保存只做本地配置落地，不发网络请求（保持"导入与恢复不联网"的既有承诺）。
    // 真实状态由下一次 showConfigView 探测；对话框实例是 restoreConfiguration=false，
    // 因此标题在"刚保存后立刻重开"时可能仍显示上一次的结论，属宿主行为。
    onSave(values) {
      let settings;
      try {
        client.configure(values.cookie, {
          autoClaim: toggleOf(values.autoClaim == null ? '开启' : values.autoClaim),
          claimTimes: values.claimTimes == null ? 1 : Number(String(values.claimTimes).trim()),
          strictQuality: toggleOf(values.strictQuality == null ? '关闭' : values.strictQuality),
        });
        cookie = String(values.cookie || '').trim();
        settings = client.settings();
      } catch (error) { return { result: false, message: error.message }; }
      // long: 保存本身不发网络请求（保持"导入与恢复不联网"的既有承诺）；
      // 真实状态由下一次打开配置页触发 showConfigView 时探测，标题随即更新。
      return { result: true, message: '网易云配置已保存（自动补领' + (settings.autoClaim ? '开启' : '关闭') +
        '，每次最多 ' + settings.claimTimes + ' 次，档位校验' + (settings.strictQuality ? '严格' : '宽松') +
        '）；已登录时重新打开本页可看到剩余时长' };
    },
  };
});
host.on(host.EVENT_NAMES.request, async payload => {
  if (payload.source !== 'wy' || payload.action !== 'musicUrl') throw new Error('仅处理音流网易云歌曲');
  const info = payload.info || {}, music = info.musicInfo || {};
  if (!['128k', '320k', 'flac'].includes(info.type)) throw new Error('此版本支持 128k / 320k / flac，收到：' + info.type);
  const interval = String(music.interval || '0');
  const seconds = /^\d+:\d{2}$/.test(interval) ? interval.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) : Number(interval);
  return (await client.resolve(String(music.songmid || music.hash || '').trim(), seconds, info.type)).url;
});
// long: 音流优先请求源声明的高档；只声明实测的标准档，防止高档失败遮蔽可播放的 128k。
host.send(host.EVENT_NAMES.inited, { status: true, sources: { wy: { actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] } } });
