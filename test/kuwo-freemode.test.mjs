// 酷我畅听（看广告换时长）离线测试：不发真实请求，全部用夹具响应。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes, createCipheriv } from 'node:crypto';
import vm from 'node:vm';

const source = readFileSync(new URL('../sources/kuwo.js', import.meta.url), 'utf8');

// long: 夹具宿主，记录请求并按路径返回预设响应。
function host(replies) {
  const handlers = new Map();
  const calls = [];
  const lx = {
    EVENT_NAMES: { request: 'request', inited: 'inited', showConfigView: 'showConfigView' },
    on: (event, handler) => handlers.set(event, handler),
    send: () => {},
    request: (url, options = {}, callback) => {
      const path = new URL(url).pathname;
      calls.push({ path, method: options.method || 'GET', body: options.body, url });
      const reply = replies[path] ?? replies['*'];
      const body = typeof reply === 'function' ? reply(url, options) : reply;
      queueMicrotask(() => callback(null, { statusCode: 200, headers: {}, body }, body));
      return () => {};
    },
    utils: {
      crypto: {
        randomBytes: size => new Uint8Array(randomBytes(size)),
        md5: value => createHash('md5').update(value).digest('hex'),
        aesEncrypt: (value, mode, key, iv) => {
          const cipher = createCipheriv(mode, Buffer.from(key), Buffer.from(iv));
          return new Uint8Array(Buffer.concat([cipher.update(Buffer.from(value)), cipher.final()]));
        },
      },
      buffer: {
        from: (value, encoding) => new Uint8Array(Buffer.from(value, encoding)),
        bufToString: (bytes, encoding) => Buffer.from(bytes).toString(encoding),
      },
    },
  };
  const context = vm.createContext({ lx, console, setTimeout, clearTimeout, Date, JSON, Number, String, Array, Object, RegExp, Error });
  vm.runInContext('globalThis.lx = lx;', context);
  vm.runInContext(source, context);
  return { handlers, calls };
}

const save = async (view, values) => view.onSave(values);

test('畅听领取：无 uid 时明确拒绝，不发送任何请求', async () => {
  const { handlers, calls } = host({});
  const view = await handlers.get('showConfigView')();
  await save(view, { cookie: '', uid: '' });
  await assert.rejects(handlers.get('request')({ source: 'kw', action: 'claimRights', info: {} }), /未配置本人 uid/);
  assert.equal(calls.length, 0);
});

test('畅听领取：从 Cookie 解析 uid 并上报 switches', async () => {
  const { handlers, calls } = host({
    '/openapi/v1/user/freeMode/h5/lastCount': JSON.stringify({ code: 200, data: { num: 2 } }),
    '/openapi/v1/user/freeMode/h5/switches': JSON.stringify({
      code: 200, data: { singleTime: 30, useCount: 7, endTime: Date.now() + 30 * 60000, status: 1 },
    }),
  });
  const view = await handlers.get('showConfigView')();
  await save(view, { cookie: 'kw_token=abc; uid=123456789', uid: '' });
  const message = await handlers.get('request')({ source: 'kw', action: 'claimRights', info: {} });
  assert.match(message, /已领取 30 分钟/);
  assert.match(message, /今日第 7 次/);
  const post = calls.find(c => c.path.endsWith('/switches'));
  assert.equal(post.method, 'POST');
  const body = JSON.parse(post.body);
  assert.equal(body.loginUid, 123456789);
  assert.equal(body.token, 'default');
  assert.equal(body.status, 1);
  assert.equal(body.type, 4);
});

test('畅听领取：uid 字段优先于 Cookie', async () => {
  const { handlers, calls } = host({
    '/openapi/v1/user/freeMode/h5/lastCount': JSON.stringify({ code: 200, data: { num: 0 } }),
    '/openapi/v1/user/freeMode/h5/switches': JSON.stringify({
      code: 200, data: { singleTime: 30, useCount: 1, endTime: Date.now() + 60000 },
    }),
  });
  const view = await handlers.get('showConfigView')();
  await save(view, { cookie: 'uid=111', uid: '222' });
  await handlers.get('request')({ source: 'kw', action: 'claimRights', info: {} });
  assert.equal(JSON.parse(calls.find(c => c.path.endsWith('/switches')).body).loginUid, 222);
});

test('畅听领取：服务端要求签名时给出明确错误', async () => {
  const { handlers } = host({
    '/openapi/v1/user/freeMode/h5/lastCount': JSON.stringify({ code: 200, data: {} }),
    '/openapi/v1/user/freeMode/h5/switches': JSON.stringify({ code: -1002, msg: 'miss sign or timestamp param' }),
  });
  const view = await handlers.get('showConfigView')();
  await save(view, { cookie: 'uid=123', uid: '' });
  await assert.rejects(handlers.get('request')({ source: 'kw', action: 'claimRights', info: {} }), /kw_sign/);
});

test('畅听领取：endTime 缺失时不报成功', async () => {
  const { handlers } = host({
    '/openapi/v1/user/freeMode/h5/lastCount': JSON.stringify({ code: 200, data: {} }),
    '/openapi/v1/user/freeMode/h5/switches': JSON.stringify({ code: 200, data: { useCount: 1 } }),
  });
  const view = await handlers.get('showConfigView')();
  await save(view, { cookie: 'uid=123', uid: '' });
  await assert.rejects(handlers.get('request')({ source: 'kw', action: 'claimRights', info: {} }), /未返回有效截止时间/);
});

test('uid 非数字时保存被拒绝', async () => {
  const { handlers } = host({});
  const view = await handlers.get('showConfigView')();
  const result = await view.onSave({ cookie: '', uid: 'abc' });
  assert.equal(result.result, false);
  assert.match(result.message, /必须是数字/);
});

test('取址路径不受领取逻辑影响', async () => {
  const { handlers, calls } = host({
    '/mobi.s': JSON.stringify({
      code: 200, data: { url: 'https://kw.example/a.mp3', bitrate: 320, format: 'mp3' },
    }),
  });
  const view = await handlers.get('showConfigView')();
  await save(view, { cookie: '', uid: '' });
  const url = await handlers.get('request')({
    source: 'kw', action: 'musicUrl', info: { type: '320k', musicInfo: { songmid: '474678847' } },
  });
  assert.equal(url, 'https://kw.example/a.mp3');
  assert.equal(calls.filter(c => c.path.includes('freeMode')).length, 0);
  assert.equal(calls.length, 1);
});

// long: 声明来自 Object.keys(QUALITY)，直接对源码文本断言最稳，不依赖夹具捕获 inited。
test('只声明 128k/320k：flac 不在能力表内', () => {
  const text = source;
  assert.ok(!/flac: \{ br: 'flac'/.test(text), 'QUALITY 不应再包含 flac 条目');
  assert.match(text, /'320k': \{ br: '320kmp3'/);
  assert.match(text, /'128k': \{ br: '128kmp3'/);
});

test('请求 flac 时明确报不支持，而不是静默降档', async () => {
  const { handlers, calls } = host({});
  const view = await handlers.get('showConfigView')();
  await save(view, { cookie: '', uid: '' });
  await assert.rejects(
    handlers.get('request')({ source: 'kw', action: 'musicUrl', info: { type: 'flac', musicInfo: { songmid: '474678847' } } }),
    /不支持请求的音质/,
  );
  assert.equal(calls.length, 0, '不支持的档位不应发出任何请求');
});

test('配置页展示服务端记账的畅听状态，并标明对本源无效', async () => {
  const future = Date.now() + 90 * 60000;
  const { handlers, calls } = host({
    '/openapi/v1/user/freeMode/h5/info': JSON.stringify({ code: 200, data: { status: 1, endTime: future, singleTime: 30 } }),
    '/openapi/v1/user/freeMode/h5/lastCount': JSON.stringify({ code: 200, data: { num: 40 } }),
  });
  const before = calls.length;
  // 先把 uid 存进去（onSave 不联网）
  const view0 = await handlers.get('showConfigView')();
  await view0.onSave({ cookie: 'uid=483618716; sid=2200484051_0', uid: '' });
  const view = await handlers.get('showConfigView')();
  const desc = view.config.find(f => f.key === 'uid').description;
  assert.match(desc, /服务端记账：畅听中/);
  assert.match(desc, /剩余可领次数 40/);
  assert.match(desc, /本源取址码率不受它影响/);
  // 状态查询应带 sid 与 loginUid，否则服务端只回空壳
  const info = calls.slice(before).find(c => c.path.endsWith('/info'));
  assert.ok(info, '应发出 info 请求');
  assert.match(info.url, /[?&]sid=2200484051_0/);
  assert.match(info.url, /[?&]loginUid=483618716/);
});

test('配置页：没有 uid 时不联网，并如实说明未读取', async () => {
  const { handlers, calls } = host({});
  const view = await handlers.get('showConfigView')();
  assert.equal(calls.length, 0, '无 uid 不应发出任何请求');
  const desc = view.config.find(f => f.key === 'uid').description;
  assert.match(desc, /尚未读取畅听状态/);
});

test('配置页：状态接口失败时不影响打开', async () => {
  const { handlers } = host({
    '/openapi/v1/user/freeMode/h5/info': JSON.stringify({ code: -1002, msg: 'miss sign' }),
    '/openapi/v1/user/freeMode/h5/lastCount': JSON.stringify({ code: 200, data: { num: 5 } }),
  });
  const v0 = await handlers.get('showConfigView')();
  await v0.onSave({ cookie: 'uid=123', uid: '' });
  const view = await handlers.get('showConfigView')();
  assert.equal(view.config.length, 2);
});
