import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';
import { createHost, payload } from './host.mjs';
import { referenceServer, responseBytes, song, encrypt } from './netease-reference.mjs';

const sourcePath = fileURLToPath(new URL('../sources/netease.js', import.meta.url));
const payloadWY = () => payload('128k', { songmid: '16593584', interval: 230 }, 'wy');
const fixtureCookie = 'MUSIC_U=fixture-account; deviceId=fixture-device';
const built = await build({ absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  stdin: { contents: "import {createCodec} from './src/netease/codec.js'; import {createNeteaseClient} from './src/netease/client.js'; globalThis.testCodec=createCodec(lx.utils);globalThis.testClient=createNeteaseClient(lx);", resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'browser', target: 'es2020', format: 'iife', write: false });
const testBundle = new URL('./fixtures/netease-codec-test.js', import.meta.url);
mkdirSync(new URL('./fixtures/', import.meta.url), { recursive: true });
writeFileSync(testBundle, built.outputFiles[0].contents);

test('XEAPI C/S/R 与 OpenSSL 独立互通，真实 preload 无浏览器全局', () => {
  const host = createHost(() => { throw new Error('禁止联网'); }, { scriptPath: testBundle });
  assert.equal(vm.runInContext('[typeof crypto,typeof TextEncoder,typeof TextDecoder,typeof URL,typeof fetch].join()', host.context), 'undefined,undefined,undefined,undefined,undefined');
  const server = referenceServer(), data = { ids: '[16593584]', level: 'standard', extra: "中文 🎧 +'()~" };
  const wire = host.context.testCodec.encode(data, server.state);
  assert.deepEqual(JSON.parse(JSON.stringify(wire)), server.encode(data));
  assert.deepEqual(server.decode(wire), { content: new URLSearchParams(data).toString(), queryString: 'e_r=true' });
});

test('普通/gzip 响应、解压边界、损坏 CRC 和 PKCS7 校验', () => {
  const host = createHost(() => {}, { scriptPath: testBundle });
  const codec = host.context.testCodec, max = 1024 * 1024;
  for (const gzip of [false, true]) assert.deepEqual(JSON.parse(JSON.stringify(codec.decode(responseBytes(song(), gzip)))), song());
  for (const size of [max - 1, max, max + 1, max * 4]) {
    const json = Buffer.from('"' + 'a'.repeat(size - 2) + '"');
    if (size <= max) assert.equal(codec.decode(responseBytes(json)).length, size - 2);
    else assert.throws(() => codec.decode(responseBytes(json)), /上限/);
  }
  const corrupt = gzipSync(Buffer.from('{"code":200}')); corrupt[corrupt.length - 8] ^= 1;
  assert.throws(() => codec.decode(encrypt(Buffer.from('e82ckenh8dichen8'), corrupt)), /完整性/);
  const forged = gzipSync(Buffer.from('"' + 'a'.repeat(max + 2000) + '"')); forged.writeUInt32LE(20, forged.length - 4);
  assert.throws(() => codec.decode(encrypt(Buffer.from('e82ckenh8dichen8'), forged)), /上限|解压|完整性/);
  assert.throws(() => codec.decode(Uint8Array.of(1)), /长度/);
  const broken = responseBytes(song()); broken[broken.length - 1] ^= 1;
  assert.throws(() => codec.decode(broken), /解密/);
});

test('登录态用 XEAPI，导入和恢复不联网，会话复用且清空账号后匿名请求不带 Cookie', async () => {
  const server = referenceServer();
  const host = createHost(request => {
    if (request.url.endsWith('/api/bsr/sk/get')) {
      assert.equal(request.options.headers.Cookie, 'deviceId=fixture-device');
      return { body: server.register(request.options.form) };
    }
    if (request.url.includes('/xeapi/')) {
      assert.equal(request.options.binary, true);
      assert.equal(request.options.headers['x-music-u'], 'fixture-account');
      assert.equal(server.decode(request.options.form).content, 'ids=%5B16593584%5D&level=standard&encodeType=flac');
      return { bytes: responseBytes(song()) };
    }
    assert.equal(request.options.headers.Cookie, undefined);
    return { body: song() };
  }, { scriptPath: sourcePath });
  assert.equal(host.requests.length, 0);
  await host.restoreConfig({ cookie: fixtureCookie });
  assert.equal(host.requests.length, 0);
  assert.equal(await host.request(payloadWY()), song().data[0].url);
  await host.request(payloadWY());
  assert.equal(host.requests.filter(r => r.url.endsWith('/api/bsr/sk/get')).length, 1);
  const view = await host.openConfig(); await host.saveConfig(view, { cookie: '' });
  assert.equal(await host.request(payloadWY()), song().data[0].url);
  assert.equal(host.logs.length, 0);
});

for (const [name, extra, message] of [
  ['低码率', { br: 64000 }, /音质/], ['歌曲错误', { id: 42 }, /该曲/], ['业务拒绝', { code: 403 }, /该曲/],
]) test('XEAPI 拒绝' + name + '，不回退匿名接口', async () => {
  const server = referenceServer();
  const host = createHost(r => r.url.endsWith('/api/bsr/sk/get') ? { body: server.register(r.options.form) } : { bytes: responseBytes(song(extra)) }, { scriptPath: sourcePath });
  await host.restoreConfig({ cookie: fixtureCookie });
  await assert.rejects(host.request(payloadWY()), message);
  assert.equal(host.requests.length, 2);
});

// long: 试听类响应先读一次真实权益；额度为 0 时还会尝试自动领取一次广告权益，广告位为空则如实报错。
const rightsReply = data => ({ code: 200, data });
const adEmpty = () => ({ code: 200, ads: {} });
const tokenReply = () => 'null([200,0,"fixture-anti-cheat-token"])';
for (const [name, extra] of [['试听标记', { freeTrialInfo: { start: 0, end: 30 } }], ['短音轨', { time: 30000 }], ['未知时长', { time: 0 }]]) {
  test('XEAPI 试听或时长不足时报告真实免费听权益：' + name, async () => {
    const server = referenceServer();
    const host = createHost(r => {
      if (r.url.endsWith('/api/bsr/sk/get')) return { body: server.register(r.options.form) };
      if (r.url.includes('ac.dun.163yun.com')) return { body: tokenReply() };
      if (r.url.endsWith('/xeapi/ad/homepage/free/tab/extend/v2')) {
        return { bytes: responseBytes(rightsReply({ status: 'UNLOCK', rightsRemainingTime: 0, rightsEndTime: 1 })) };
      }
      if (r.url.endsWith('/xeapi/ad/get')) return { bytes: responseBytes(adEmpty()) };
      return { bytes: responseBytes(song(extra)) };
    }, { scriptPath: sourcePath });
    await host.restoreConfig({ cookie: fixtureCookie });
    await assert.rejects(host.request(payloadWY()), /试听或时长不完整（免费听剩余 0 分钟/);
    // 注册 + 播放 + 权益 + 反作弊 token + 广告位（无可用广告，不再重取）
    assert.equal(host.requests.length, 5);
    assert.equal(host.requests.at(-1).url.endsWith('/xeapi/ad/get'), true);
  });
}

test('试听时读到已到账的免费听权益，自动重取一次完整地址', async () => {
  const server = referenceServer(); let plays = 0;
  const host = createHost(r => {
    if (r.url.endsWith('/api/bsr/sk/get')) return { body: server.register(r.options.form) };
    if (r.url.endsWith('/xeapi/ad/homepage/free/tab/extend/v2')) {
      return { bytes: responseBytes(rightsReply({ status: 'UNLOCK', rightsRemainingTime: 900000, rightsEndTime: 2 })) };
    }
    plays += 1;
    return { bytes: responseBytes(plays === 1 ? song({ freeTrialInfo: { start: 0, end: 30 } }) : song()) };
  }, { scriptPath: sourcePath });
  await host.restoreConfig({ cookie: fixtureCookie });
  assert.equal(await host.request(payloadWY()), song().data[0].url);
  assert.equal(plays, 2);
  assert.equal(host.requests.length, 4);
});

test('注册签名不符不发送账号播放请求；下一次播放可重新登记', async () => {
  const server = referenceServer(); let bad = true;
  const host = createHost(r => {
    if (r.url.endsWith('/api/bsr/sk/get')) { const body = server.register(r.options.form); if (bad) body.data.signature = 'bad'; return { body }; }
    return { bytes: responseBytes(song()) };
  }, { scriptPath: sourcePath });
  await host.restoreConfig({ cookie: fixtureCookie });
  await assert.rejects(host.request(payloadWY()), /签名/);
  assert.equal(host.requests.length, 1); bad = false;
  assert.equal(await host.request(payloadWY()), song().data[0].url);
});

test('只读权益查询只返回白名单字段', async () => {
  const server = referenceServer();
  const host = createHost(r => r.url.endsWith('/api/bsr/sk/get') ? { body: server.register(r.options.form) } : {
    bytes: responseBytes({ code: 200, data: { status: 'UNLOCK', rightsRemainingTime: 1000, rightsEndTime: 123,
      token: 'must-not-export', actionUrl: 'must-not-export' } }) }, { scriptPath: testBundle });
  host.context.testClient.configure(fixtureCookie);
  const result = await host.context.testClient.queryRights();
  assert.equal(result.rightsRemainingTime, 1000);
  assert.equal(JSON.stringify(result).includes('must-not-export'), false);
  assert.equal(host.context.testClient.rightsStatus().rightsRemainingTime, 1000);
  assert.equal(host.requests[1].url.endsWith('/xeapi/ad/homepage/free/tab/extend/v2'), true);
});

test('播放期间切换账号，旧响应不返回且新账号重新登记', async () => {
  const server = referenceServer(); let release, started;
  const entered = new Promise(resolve => { started = resolve; });
  let delay = true;
  const host = createHost(r => {
    if (r.url.endsWith('/api/bsr/sk/get')) return { body: server.register(r.options.form) };
    // long: 配置页探测会打账号详情；只有播放请求需要被挂起，否则测试会等探测超时。
    if (delay && r.url.includes('/song/enhance/player/url')) {
      started(); return new Promise(resolve => { release = () => resolve({ bytes: responseBytes(song()) }); });
    }
    assert.equal(r.options.headers['x-music-u'], 'second-account');
    return { bytes: responseBytes(song()) };
  }, { scriptPath: sourcePath });
  await host.restoreConfig({ cookie: fixtureCookie });
  const pending = host.request(payloadWY());
  await entered;
  await host.restoreConfig({ cookie: fixtureCookie.replace('fixture-account', 'second-account') });
  const rejected = assert.rejects(pending, /账号已切换/); release(); await rejected;
  delay = false; assert.equal(await host.request(payloadWY()), song().data[0].url);
  assert.equal(host.requests.filter(r => r.url.endsWith('/api/bsr/sk/get')).length, 2);
});

test('密钥过期后重新登记，不无限复用旧会话', async () => {
  const server = referenceServer(); let now = 1700000000000;
  const host = createHost(r => r.url.endsWith('/api/bsr/sk/get') ? { body: server.register(r.options.form) } : { bytes: responseBytes(song()) },
    { scriptPath: sourcePath, now: () => now });
  await host.restoreConfig({ cookie: fixtureCookie });
  await host.request(payloadWY()); now += 31 * 60000; await host.request(payloadWY());
  assert.equal(host.requests.filter(r => r.url.endsWith('/api/bsr/sk/get')).length, 2);
});

test('登记超时取消请求，迟到回调不发播放请求', async () => {
  let late;
  const host = createHost(() => new Promise(resolve => { late = resolve; }), { scriptPath: sourcePath });
  try {
    await host.restoreConfig({ cookie: fixtureCookie });
    await assert.rejects(host.request(payloadWY()), /超时/);
    assert.equal(host.requests.length, 1);
    late({ body: referenceServer().register(host.requests[0].options.form) });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(host.requests.length, 1);
  } finally { host.close(); }
});

// ---- 播放时自动补领免费听时长（0.3.0）----

const adReply = () => ({ code: 200, ads: { '400002_0': {
  creativeType: 2,
  extJson: JSON.stringify({ contextInfo: { req_id: 'fixture-req-id' } }),
  generalRightsInfo: JSON.stringify({ rightsGainMethod: 4, rightsGainDuration: 0 }),
} } });
const gainReply = over => ({ code: 200, data: { gainFlag: true, gainRightsDuration: 30, rightsDurationUnit: '分钟',
  showContent: '恭喜获得30分VIP歌曲畅听权益', rightsUpperLimit: false, ...over } });

function adHost(server, { gain = gainReply(), rightsAfter = 1800000 } = {}) {
  let plays = 0, gained = false;
  const host = createHost(r => {
    if (r.url.endsWith('/api/bsr/sk/get')) return { body: server.register(r.options.form) };
    if (r.url.includes('ac.dun.163yun.com')) return { body: 'null([200,0,"fixture-anti-cheat-token"])' };
    // long: 配置页打开时会探测账号详情；夹具要单独应答，不能落到播放分支污染 plays 计数。
    if (r.url.endsWith('/xeapi/nuser/account/get')) {
      return { bytes: responseBytes({ code: 200, data: { profile: { userId: 123, nickname: 'fixture' } } }) };
    }
    if (r.url.endsWith('/xeapi/ad/homepage/free/tab/extend/v2')) {
      // long: 以"是否已领取"为状态，而不是"第几次读"：配置页探测也会读一次权益，
      // 按读取次数分配会让探测把首次的 0 额度用掉，后续断言全部错位。
      const remaining = gained ? rightsAfter : 0;
      return { bytes: responseBytes({ code: 200, data: { status: 'UNLOCK', rightsRemainingTime: remaining, rightsEndTime: 3 } }) };
    }
    if (r.url.endsWith('/xeapi/ad/get')) return { bytes: responseBytes(adReply()) };
    if (r.url.endsWith('/xeapi/ad/listening/rights/gain')) {
      const reply = gain;
      // long: gainFlag 为真才算到账，后续读取才有额度。
      if (reply && reply.data && reply.data.gainFlag) gained = true;
      return { bytes: responseBytes(reply) };
    }
    plays += 1;
    return { bytes: responseBytes(plays === 1 ? song({ freeTrialInfo: { start: 0, end: 30 } }) : song()) };
  }, { scriptPath: sourcePath });
  return host;
}

test('试听时自动领取广告时长并重取完整地址', async () => {
  const server = referenceServer();
  const host = adHost(server);
  await host.restoreConfig({ cookie: fixtureCookie });
  assert.equal(await host.request(payloadWY()), song().data[0].url);
  const gain = host.requests.find(r => r.url.endsWith('/xeapi/ad/listening/rights/gain'));
  assert.ok(gain, '应调用领取接口');
  assert.equal(gain.options.headers['X-antiCheatToken'], 'fixture-anti-cheat-token');
  const formContent = new URLSearchParams(server.decode(gain.options.form).content);
  const params = JSON.parse(formContent.get('reqParam'));
  assert.equal(params.reqUid, 'fixture-req-id');
  assert.equal(params.rightsGainMethod, 4);
  assert.equal(host.requests.filter(r => r.url.endsWith('/xeapi/song/enhance/player/url/v1')).length, 2);
});

test('关闭自动补领时不再请求广告接口', async () => {
  const server = referenceServer();
  const host = adHost(server);
  await host.restoreConfig({ cookie: fixtureCookie });
  const view = await host.openConfig();
  await host.saveConfig(view, { autoClaim: '关闭' });
  await assert.rejects(host.request(payloadWY()), /试听或时长不完整/);
  assert.equal(host.requests.some(r => r.url.endsWith('/xeapi/ad/get')), false);
});

test('补领次数填 0 等同关闭', async () => {
  const server = referenceServer();
  const host = adHost(server);
  await host.restoreConfig({ cookie: fixtureCookie });
  const view = await host.openConfig();
  await host.saveConfig(view, { claimTimes: '0' });
  await assert.rejects(host.request(payloadWY()), /试听或时长不完整/);
  assert.equal(host.requests.some(r => r.url.endsWith('/xeapi/ad/get') || r.url.endsWith('/xeapi/ad/listening/rights/gain')), false);
});

test('广告权益未发放时如实报错且不崩', async () => {
  const server = referenceServer();
  const host = adHost(server, { gain: gainReply({ gainFlag: false, gainRightsDuration: 0, showContent: '今日已达上限' }) });
  await host.restoreConfig({ cookie: fixtureCookie });
  await assert.rejects(host.request(payloadWY()), /自动领取失败（今日已达上限）/);
});

test('匿名播放不触发领取（未配置登录态）', async () => {
  const server = referenceServer();
  const host = createHost(r => {
    if (r.url.endsWith('/api/bsr/sk/get')) return { body: server.register(r.options.form) };
    return { body: song({ freeTrialInfo: { start: 0, end: 30 } }) };
  }, { scriptPath: sourcePath });
  await host.restoreConfig({ cookie: '' });
  await assert.rejects(host.request(payloadWY()), /请配置本人登录态/);
  assert.equal(host.requests.some(r => r.url.includes('/xeapi/ad/')), false);
});

test('捕获上限标记后停止继续领取', async () => {
  const server = referenceServer();
  const host = adHost(server, { gain: gainReply({ rightsUpperLimit: true }) });
  await host.restoreConfig({ cookie: fixtureCookie });
  const view = await host.openConfig();
  await host.saveConfig(view, { claimTimes: '3' });
  await host.request(payloadWY());
  assert.equal(host.requests.filter(r => r.url.endsWith('/xeapi/ad/listening/rights/gain')).length, 1);
});

// ---- 音质档位：128k / 320k、降级与严格校验（0.4.0）----

const payloadWY320 = () => payload('320k', { songmid: '16593584', interval: 230 }, 'wy');
const songQuality = (br, over = {}) => song({ br, ...over });

test('声明 128k / 320k / flac 三个能力', async () => {
  const server = referenceServer();
  const host = createHost(r => r.url.endsWith('/api/bsr/sk/get') ? { body: server.register(r.options.form) } : { bytes: responseBytes(song()) },
    { scriptPath: sourcePath });
  assert.deepEqual([...host.initialized.sources.wy.qualitys], ['128k', '320k', 'flac']);
});

test('320k 请求拿到 320k 地址', async () => {
  const server = referenceServer();
  const host = createHost(r => r.url.endsWith('/api/bsr/sk/get') ? { body: server.register(r.options.form) }
    : { bytes: responseBytes(songQuality(320000)) }, { scriptPath: sourcePath });
  await host.restoreConfig({ cookie: fixtureCookie });
  assert.equal(await host.request(payloadWY320()), song().data[0].url + '');
  const play = host.requests.find(r => r.url.endsWith('/xeapi/song/enhance/player/url/v1'));
  assert.equal(server.decode(play.options.form).content.includes('level=exhigh'), true);
});

test('请求 320k 只返回 128k 时默认降级放行', async () => {
  const server = referenceServer();
  const host = createHost(r => r.url.endsWith('/api/bsr/sk/get') ? { body: server.register(r.options.form) }
    : { bytes: responseBytes(songQuality(128000)) }, { scriptPath: sourcePath });
  await host.restoreConfig({ cookie: fixtureCookie });
  assert.ok(await host.request(payloadWY320()));
});

test('开启严格档位校验后，320k 降级为 128k 会报错', async () => {
  const server = referenceServer();
  const host = createHost(r => r.url.endsWith('/api/bsr/sk/get') ? { body: server.register(r.options.form) }
    : { bytes: responseBytes(songQuality(128000)) }, { scriptPath: sourcePath });
  await host.restoreConfig({ cookie: fixtureCookie });
  const view = await host.openConfig();
  await host.saveConfig(view, { strictQuality: '开启' });
  await assert.rejects(host.request(payloadWY320()), /低于请求的 320k/);
});

test('128k 请求不受严格校验影响', async () => {
  const server = referenceServer();
  const host = createHost(r => r.url.endsWith('/api/bsr/sk/get') ? { body: server.register(r.options.form) }
    : { bytes: responseBytes(songQuality(128000)) }, { scriptPath: sourcePath });
  await host.restoreConfig({ cookie: fixtureCookie });
  const view = await host.openConfig();
  await host.saveConfig(view, { strictQuality: '开启' });
  assert.ok(await host.request(payloadWY()));
});

test('低于 128k 一律拒绝，不当作成功', async () => {
  const server = referenceServer();
  const host = createHost(r => r.url.endsWith('/api/bsr/sk/get') ? { body: server.register(r.options.form) }
    : { bytes: responseBytes(songQuality(64000)) }, { scriptPath: sourcePath });
  await host.restoreConfig({ cookie: fixtureCookie });
  await assert.rejects(host.request(payloadWY()), /低于 128k/);
});
