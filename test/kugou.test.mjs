import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createCipheriv, createDecipheriv } from 'node:crypto';
import { Buffer } from 'node:buffer';
import vm from 'node:vm';
import { createHost, payload } from './host.mjs';

const md5 = value => createHash('md5').update(value).digest('hex');
const audio = { status: 1, url: ['https://media.kugou.test/audio.mp3'], bitRate: 128000, timeLength: 240000 };

test('旧音流缺失 MixSongID 时按原 hash 回查，再请求同一歌曲且搜索不带 Cookie', async () => {
  const hash = payload().info.musicInfo.hash;
  const host = createHost(request => {
    const url = new URL(request.url);
    if (url.hostname === 'songsearch.kugou.com') {
      assert.equal(request.options.headers.Cookie, undefined);
      assert.equal(url.searchParams.get('keyword'), '晴天 周杰伦');
      return { body: { status: 1, data: { lists: [
        { FileHash: 'a'.repeat(32), MixSongID: '99', SongName: '晴天 (Live)' },
        { FileHash: hash.toUpperCase(), MixSongID: '32100650', AlbumID: '123' },
      ] } } };
    }
    return { body: url.searchParams.get('album_audio_id') === '32100650' ? audio : { status: 2 } };
  });
  const view = await host.openConfig();
  await host.saveConfig(view, { cookie: 'token=private;userid=123;KUGOU_API_MID=456;dfid=realDevice', autoClaim: '关闭' });
  const input = payload('128k', { name: '<em>晴天</em>', singer: '周杰伦< / em>' });
  assert.equal(await host.request(input), audio.url[0]);
  assert.equal(host.requests.length, 3);
  assert.equal(new URL(host.requests[2].url).searchParams.get('hash'), hash);
  assert.equal(input.info.musicInfo.album_audio_id, undefined);
  await host.request(input);
  assert.equal(host.requests.filter(r => new URL(r.url).hostname === 'songsearch.kugou.com').length, 1);
});

test('补查只有同名异 hash 结果时不得替换原曲，继续原有回退', async () => {
  const host = createHost(request => {
    const url = new URL(request.url);
    if (url.hostname === 'songsearch.kugou.com') return { body: { status: 1, data: { lists: [
      { FileHash: 'a'.repeat(32), MixSongID: '99', AlbumID: '123', SongName: '晴天' },
    ] } } };
    return { body: url.hostname === 'm.kugou.com' ? audio : { status: 2 } };
  });
  const view = await host.openConfig();
  await host.saveConfig(view, { cookie: 'token=private;userid=123;KUGOU_API_MID=456;dfid=realDevice', autoClaim: '关闭' });
  assert.equal(await host.request(payload('128k', { name: '晴天', singer: '周杰伦' })), audio.url[0]);
  assert.equal(host.requests.filter(r => new URL(r.url).hostname === 'songsearch.kugou.com').length, 1);
  assert.ok(host.requests.every(r => new URL(r.url).searchParams.get('album_audio_id') !== '99'));
});

test('真实音流 preload 中离线导入；没有 Node/浏览器依赖', () => {
  const host = createHost(() => { throw new Error('Import must not request network'); });
  assert.equal(host.initialized.status, true);
  assert.deepEqual(JSON.parse(JSON.stringify(host.initialized.sources.kg.qualitys)), ['128k']);
  assert.equal(host.requests.length, 0);
  assert.equal(host.configSupported, true);
  assert.equal(vm.runInContext('typeof require + "," + typeof fetch + "," + typeof URL', host.context), 'undefined,undefined,undefined');
  assert.match(host.source, /^\/\*![\s\S]*?\* @author long/m);
});

test('匿名概念版签名、设备参数和标准音质请求', async () => {
  const host = createHost(() => ({ body: audio }));
  assert.equal(await host.request(payload()), audio.url[0]);
  const request = host.requests[0];
  const url = new URL(request.url);
  assert.equal(url.hostname, 'gateway.kugou.com');
  assert.equal(url.pathname, '/v5/url');
  assert.equal(url.searchParams.get('appid'), '3116');
  assert.equal(url.searchParams.get('clientver'), '11430');
  assert.equal(url.searchParams.get('version'), '11430');
  assert.equal(url.searchParams.get('pid'), '411');
  assert.equal(url.searchParams.get('quality'), '128');
  assert.equal(url.searchParams.get('IsFreePart'), '0');
  assert.equal(url.searchParams.has('token'), false);
  assert.equal(request.options.headers.Cookie, undefined);
  const params = Object.fromEntries(url.searchParams);
  const signature = params.signature;
  delete params.signature;
  const sorted = Object.keys(params).sort().map(key => key + '=' + params[key]).join('');
  assert.equal(signature, md5('LnT6xpN3khm36zse0QzvmgTZ3waWdRSA' + sorted + 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA'));
  assert.equal(params.key, md5(params.hash + '185672dd44712f60bb1736df5a377e82' + '3116' + params.mid + '0'));
  assert.equal(params.album_audio_id, '0');
});

test('登录态失败时尝试 music-lib 签名参数，不把账号字段写入日志', async () => {
  const host = createHost(request => new URL(request.url).searchParams.get('clientver') === '11440'
    ? { body: { ...audio, bitRate: 320000 } }
    : { body: { status: 0, error_code: 20028 } });
  const view = await host.openConfig();
  assert.equal((await host.saveConfig(view, { cookie: 'token=private;userid=123;KUGOU_API_MID=456;dfid=realDevice', mid: '', dfid: '', autoClaim: '关闭' })).result, true);
  assert.equal(await host.request(payload('320k')), audio.url[0]);
  assert.equal(host.requests.length, 2);
  const url = new URL(host.requests[1].url);
  assert.equal(url.searchParams.get('clientver'), '11440');
  assert.equal(url.searchParams.get('version'), '11436');
  const params = Object.fromEntries(url.searchParams);
  const signature = params.signature;
  delete params.signature;
  const sorted = Object.keys(params).sort().map(key => key + '=' + params[key]).join('');
  assert.equal(signature, md5('LnT6xpN3khm36zse0QzvmgTZ3waWdRSA' + sorted + 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA'));
  assert.equal(host.logs.length, 0);
});

test('匿名返回 20028 时登记设备、解密 dfid 并重试，不使用账号或外部服务', async () => {
  const secret = '121212';
  const digest = md5(secret);
  const key = Buffer.from(digest.slice(0, 16));
  const iv = Buffer.from(digest.slice(16));
  const host = createHost(async request => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/r_register_dev')) {
      const body = String(request.options.body);
      const decipher = createDecipheriv('aes-128-cbc', key, iv);
      const input = Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString();
      const device = JSON.parse(input);
      assert.match(device.uuid, /^[0-9a-f-]{36}$/i);
      assert.equal(url.searchParams.has('token'), false);
      assert.equal(url.searchParams.get('appid'), '3116');
      const response = Buffer.from(JSON.stringify({ status: 1, data: { dfid: 'registered-device' } }));
      const cipher = createCipheriv('aes-128-cbc', key, iv);
      const bytes = Buffer.concat([cipher.update(response), cipher.final()]);
      return { bytes, body: '' };
    }
    if (url.hostname === 'gateway.kugou.com') {
      if (url.searchParams.get('dfid') === 'registered-device') return { body: audio };
      return { body: { status: 0, errcode: 20028 } };
    }
    throw new Error('Registration path should resolve before public fallback');
  });
  assert.equal(await host.request(payload()), audio.url[0]);
  assert.equal(host.requests.length, 3);
  assert.equal(new URL(host.requests[1].url).pathname, '/risk/v3/r_register_dev');
  assert.equal(host.requests[1].options.binary, true);
  assert.equal(new URL(host.requests[2].url).searchParams.get('dfid'), 'registered-device');
  assert.equal(host.requests.some(request => request.options.headers.Cookie), false);
  const settings = await host.openConfig();
  assert.equal(settings.config.find(field => field.key === 'dfid').value, '');
  const savedMid = new URL(host.requests[2].url).searchParams.get('mid');
  assert.match(savedMid, /^\d+$/);
  assert.equal((await host.saveConfig(settings, { cookie: '', mid: savedMid, dfid: 'registered-device' })).result, true);
  assert.equal(await host.request(payload()), audio.url[0]);
  assert.equal(new URL(host.requests[3].url).searchParams.get('mid'), savedMid);
  assert.equal(new URL(host.requests[3].url).searchParams.get('dfid'), 'registered-device');
  assert.equal(host.logs.length, 0);
});

test('配置实例独立于播放实例；手动复用设备时必须成对保存 MID 和 dfid', async () => {
  const editor = createHost(() => ({ body: audio }));
  const view = await editor.openConfig();
  assert.equal(view.config.find(field => field.key === 'mid').value, '');
  assert.equal(view.config.find(field => field.key === 'dfid').value, '');
  assert.equal((await editor.saveConfig(view, { cookie: '', mid: '', dfid: 'existingDfid' })).result, false);
  const pair = { cookie: '', mid: '1234567890', dfid: 'existingDfid' };
  assert.equal((await editor.saveConfig(view, pair)).result, true);
  const playback = createHost(() => ({ body: audio }));
  await playback.restoreConfig(pair);
  await playback.request(payload());
  const url = new URL(playback.requests[0].url);
  assert.equal(url.searchParams.get('mid'), pair.mid);
  assert.equal(url.searchParams.get('dfid'), pair.dfid);
});

test('匿名失败回退公开接口；不向公开回退转发 Cookie', async () => {
  const host = createHost(request => ({ body: new URL(request.url).hostname === 'gateway.kugou.com' ? { status: 0, error_code: 20028 } : audio }));
  const view = await host.openConfig();
  const saved = await host.saveConfig(view, { cookie: 'token=private;userid=123;KUGOU_API_MID=456;dfid=realDevice', mid: '', dfid: '', autoClaim: '关闭' });
  assert.equal(saved.result, true);
  assert.equal(await host.request(payload()), audio.url[0]);
  assert.equal(host.requests.length, 3);
  assert.match(host.requests[0].options.headers.Cookie, /token=private/);
  assert.equal(host.requests[2].options.headers.Cookie, undefined);
  assert.equal(new URL(host.requests[2].url).hostname, 'm.kugou.com');
  assert.equal(host.logs.length, 0);
});

test('公开接口失败后采用 Tracker，并验证 Tracker MD5 key', async () => {
  const host = createHost(request => ({ body: new URL(request.url).hostname === 'trackercdn.kugou.com' ? { ...audio, url: [], backup_url: audio.url } : { status: 0 } }));
  assert.equal(await host.request(payload()), audio.url[0]);
  assert.equal(host.requests.length, 3);
  const url = new URL(host.requests[2].url);
  assert.equal(url.searchParams.get('key'), md5(payload().info.musicInfo.hash + 'kgcloudv2'));
});

test('支持字符串 JSON 响应、songmid 与嵌套音质及多种备份地址字段', async () => {
  const host = createHost(() => ({ body: JSON.stringify({ status: 1, data: { flac: { url: [], backup_url: ['https://media.kugou.test/audio.flac'], extName: 'flac' } } }) }));
  assert.equal(await host.request(payload('flac', { hash: null, songmid: payload().info.musicInfo.hash })), 'https://media.kugou.test/audio.flac');
  assert.equal(new URL(host.requests[0].url).searchParams.get('quality'), 'flac');
  const camelCase = createHost(() => ({ body: { status: 1, backupUrl: ['https://media.kugou.test/audio.mp3'], bitRate: 128000 } }));
  assert.equal(await camelCase.request(payload()), 'https://media.kugou.test/audio.mp3');
});

test('拒绝假高音质，且不把 128k 回退地址伪装成 320k', async () => {
  const host = createHost(() => ({ body: audio }));
  await assert.rejects(host.request(payload('320k')), /320k/);
  assert.equal(host.requests.length, 1);
  const host320 = createHost(() => ({ body: { ...audio, bitRate: 320000 } }));
  assert.equal(await host320.request(payload('320k')), audio.url[0]);
  const flac = createHost(() => ({ body: audio }));
  await assert.rejects(flac.request(payload('flac')), /FLAC/);
});

test('拒绝明确试听、截短片段及加密音频', async () => {
  for (const body of [
    { ...audio, is_free_part: 1 },
    { ...audio, timeLength: 30000 },
    { ...audio, url: ['https://media.kugou.test/audio.kgg'] },
    { ...audio, extName: 'kgm' },
    { ...audio, encrypted: true },
  ]) {
    const host = createHost(() => ({ body }));
    await assert.rejects(host.request(payload()), /试听|加密/);
  }
});

test('拒绝错误状态夹带的URL、非法URL与SSA验证码', async () => {
  for (const response of [
    { body: { ...audio, status: 0 } },
    { body: { ...audio, error_code: 20028 } },
    { body: { ...audio, url: ['javascript:alert(1)'] } },
    { headers: { 'SSA-CODE': '123' }, body: audio },
    { statusCode: 403, body: audio },
    { body: '<html>blocked</html>' },
  ]) {
    const host = createHost(() => response);
    await assert.rejects(host.request(payload()), /取址失败/);
  }
});

test('账号配置可以恢复；拒绝半份登录态、换行和无效设备字段', async () => {
  const host = createHost(() => ({ body: audio }));
  await host.restoreConfig({ cookie: 'token=private;userid=123;KUGOU_API_MID=456;dfid=realDevice', mid: '', dfid: '', autoClaim: '关闭' });
  await host.request(payload());
  const url = new URL(host.requests[0].url);
  assert.equal(url.searchParams.get('token'), 'private');
  assert.equal(url.searchParams.get('userid'), '123');
  assert.equal(url.searchParams.get('mid'), '456');
  assert.equal(url.searchParams.get('dfid'), 'realDevice');
  for (const values of [
    { cookie: 'token=only', mid: '', dfid: '' },
    { cookie: 'userid=123', mid: '', dfid: '' },
    { cookie: 'token=x;userid=123\r\nBad: header', mid: '', dfid: '' },
    { cookie: '', mid: 'bad mid', dfid: '' },
  ]) {
    const view = await host.openConfig();
    assert.equal((await host.saveConfig(view, values)).result, false);
  }
});

test('拒绝非酷狗、无hash和未声明的24bit，不请求网络', async () => {
  const host = createHost(() => ({ body: audio }));
  await assert.rejects(host.request({ ...payload(), source: 'tx' }), /仅支持酷狗/);
  await assert.rejects(host.request(payload('128k', { hash: '' })), /hash/);
  await assert.rejects(host.request(payload('flac24bit')), /未声明 24bit/);
  assert.equal(host.requests.length, 0);
});

// ---- 0.2.3 回归：试听判定、设备登记预算、补领重试、userid 归一 ----

const previewAudio = (timeLength, extra = {}) => ({ status: 1,
  url: ['https://media.kugou.test/audio.mp3'], bitRate: 128000, timeLength, ...extra });

// long: 只有能解析出总时长的格式才参与比对；缺失 interval 时无法判断，退化为只信显式标记（见下一个用例）。
for (const [label, interval] of [['纯秒字符串', '269'], ['mm:ss 格式', '4:29'], ['毫秒', '269000']]) {
  test('试听片段在任何 interval 格式下都被拒绝：' + label, async () => {
    const host = createHost(() => ({ body: previewAudio(60000) }));
    const view = await host.openConfig();
    await host.saveConfig(view, { cookie: '', autoClaim: '关闭' });
    await assert.rejects(host.request(payload('128k', { interval })), /试听片段/);
  });
}

test('时长未知时不误判完整音频为试听', async () => {
  const host = createHost(() => ({ body: previewAudio(240000) }));
  const view = await host.openConfig();
  await host.saveConfig(view, { cookie: '', autoClaim: '关闭' });
  assert.equal(await host.request(payload('128k', { interval: undefined })), previewAudio(240000).url[0]);
});

test('显式 is_free_part 标记在任何时长下都拒绝', async () => {
  const host = createHost(() => ({ body: previewAudio(240000, { is_free_part: 1 }) }));
  const view = await host.openConfig();
  await host.saveConfig(view, { cookie: '', autoClaim: '关闭' });
  await assert.rejects(host.request(payload('128k', { interval: '269' })), /试听片段/);
});

test('设备登记的超时是总预算，v2 失败后 v3 不再获得完整时长', async () => {
  const calls = [];
  const host = createHost(request => {
    const url = new URL(request.url);
    if (url.pathname.includes('/r_register_dev')) {
      calls.push({ version: url.pathname.split('/')[3], timeout: request.options.timeout });
      return { statusCode: 200, body: { status: 0, error_code: 1 } };
    }
    return { body: { status: 2, error_code: 20028 } };
  });
  const view = await host.openConfig();
  await host.saveConfig(view, { cookie: 'token=private;userid=123;KUGOU_API_MID=456', autoClaim: '关闭' });
  await assert.rejects(host.request(payload()), /设备登记/);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].timeout <= 2500);
  assert.ok(calls[1].timeout <= calls[0].timeout, 'v3 的预算不能超过 v2');
});

test('userid 只有空白时按匿名处理，不进入已登录态', async () => {
  const host = createHost(() => ({ body: audio }));
  const view = await host.openConfig();
  const result = await host.saveConfig(view, { cookie: 'token=private;userid=   ', autoClaim: '关闭' });
  assert.equal(result.result, false);
});
