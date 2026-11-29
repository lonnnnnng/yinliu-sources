import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

// long: 固定业务响应覆盖试听和账号传参；不依赖第三方服务在线，也不使用真实账号。
async function source(file, reply, cookie = '', shared = {}) {
  const handlers = {};
  const lx = {
    EVENT_NAMES: { request: 'request', showConfigView: 'config', inited: 'init' },
    on: (event, handler) => { handlers[event] = handler; }, send() {},
    request: (url, options, callback) => callback(null, { statusCode: 200, body: reply(url, options) }),
    utils: {
      buffer: { from: (value, encoding) => Buffer.from(value, encoding), bufToString: (bytes, encoding) => Buffer.from(bytes).toString(encoding) },
      crypto: {
        md5: value => createHash('md5').update(value).digest('hex'), randomBytes,
        aesEncrypt(value, mode, key, iv) {
          const cipher = createCipheriv(mode, key, mode === 'aes-128-cbc' ? iv : null);
          return Buffer.concat([cipher.update(value), cipher.final()]);
        },
        // long: 设备协议回归只验证 PKCS#1 封装及 CBC 响应，裸 RSA 在此保留明文块，供假接口取得随机 AES 种子。
        rsaEncrypt: block => Buffer.from(block),
      },
    },
  };
  shared.lx = lx;
  shared.setTimeout = setTimeout;
  shared.clearTimeout = clearTimeout;
  runInNewContext(readFileSync(new URL('../app/src/main/assets/scripts/' + file, import.meta.url), 'utf8'), shared);
  // long: 内嵌脚本已换成 sources/ 里的完整生产源，showConfigView 是 async；
  // 旧夹具直接取返回值拿到的是 Promise，必须 await 后再调 onSave。
  const view = await handlers.config();
  const values = Object.fromEntries((view.config || []).map(field => [field.key, field.value]));
  values.cookie = cookie;
  if ('autoClaim' in values) values.autoClaim = '关闭';
  await view.onSave(values);
  return (source, musicInfo, type = '128k') => handlers.request({ source, action: 'musicUrl', info: { type, musicInfo } });
}

const response = item => ({ code: 200, data: [{ url: 'https://fixture.music.126.net/audio', br: 128000, level: 'standard', ...item }] });
await assert.rejects((await source('netease.js', () => response({ freeTrialInfo: { start: 0, end: 30 }, time: 30000 })))('wy', { songmid: '123', interval: 230 }), /试听/);
await assert.rejects((await source('netease.js', () => response({ time: 30000 })))('wy', { songmid: '123', interval: 230 }), /试听/);
assert.equal(await (await source('netease.js', () => response({ freeTrialInfo: null, time: 230000 })))('wy', { songmid: '123', interval: 230 }), 'https://fixture.music.126.net/audio');

let checked = false;
const gtk = value => { let h = 5381; for (const c of value) h = (h + (h << 5) + c.charCodeAt(0)) | 0; return h & 0x7fffffff; };
const expectedSign = value => {
  const hash = createHash('sha1').update(value).digest('hex');
  const xor = [89,39,179,150,218,82,58,252,177,52,186,123,120,64,242,133,143,161,121,179];
  const mid = Buffer.from(xor.map((byte,index)=>byte ^ parseInt(hash.slice(index*2,index*2+2),16))).toString('base64').replace(/[\\/+=]/g,'');
  return ('zzc'+[23,14,6,36,16,40,7,19].map(i=>hash[i]||'').join('')+mid+[16,1,32,12,19,27,8,5].map(i=>hash[i]).join('')).toLowerCase();
};
const qq = await source('qqmusic.js', (url, options) => {
  assert.equal(new URL(url).searchParams.get('sign'), expectedSign(options.body));
  const body = JSON.parse(options.body);
  assert.equal(body.comm.uin, '123456');
  assert.equal(body.req_1.param.uin, '123456');
  assert.equal(body.comm.g_tk, gtk('test-skey'));
  assert.equal(body.comm.g_tk_new_20200303, gtk('test-music-key'));
  assert.equal(body.req_1.module, 'music.vkey.GetEVkey');
  assert.ok(body.req_1.param.filename.includes('M500002g8aBt2nGeoX002g8aBt2nGeoX.mp3'));
  assert.ok(body.req_1.param.songmid.every(mid => mid === '004Fshvf4bDhOF'));
  checked = true;
  return { code: 0, req_1: { code: 0, data: { thirdip: ['https://fixture.qqmusic.qq.com/'], midurlinfo: [{ filename: body.req_1.param.filename[0], purl: 'fixture.mp3' }] } } };
}, 'uin=o00123456; qm_keyst=fake; qqmusic_key=test-music-key; skey=test-skey');
assert.equal(await qq('tx', { songmid: '004Fshvf4bDhOF', strMediaMid: '002g8aBt2nGeoX' }), 'https://fixture.qqmusic.qq.com/fixture.mp3');
assert.ok(checked);
await assert.rejects((await source('qqmusic.js',()=>({code:0,req_1:{code:0,data:{midurlinfo:[{result:104003}]}}})))('tx',{songmid:'004Fshvf4bDhOF'}),/歌曲=104003/);
const wx = await source('qqmusic.js',(_,options)=>{
  const body=JSON.parse(options.body); assert.equal(body.comm.uin,'99999');
  return {code:0,req_1:{code:0,data:{midurlinfo:[{filename:body.req_1.param.filename[0],purl:'https://fixture.qqmusic.qq.com/wx.mp3'}]}}};
},'wxopenid=fake; wxuin=99999; uin=123456');
assert.equal(await wx('tx',{songmid:'004Fshvf4bDhOF'}),'https://fixture.qqmusic.qq.com/wx.mp3');
// long: 同一账号重载时必须复用登记设备；HQ/SQ hash 对应不同资源，不能只改 quality 后仍使用普通 hash。
const kgCookie = 'token=fixture-token;userid=123;KUGOU_API_MID=456;KUGOU_API_GUID=fixture-guid';
const kgMusic = { hash: '1'.repeat(32), hq_hash: '2'.repeat(32), sq_hash: '3'.repeat(32), interval: 230 };
const kgShared = {};
let registrations = 0;
const kgReply = raw => {
  const url = new URL(raw);
  if (url.pathname.includes('r_register_dev')) {
    registrations++;
    const block = Buffer.from(url.searchParams.get('p'), 'hex');
    const payload = JSON.parse(block.subarray(block.indexOf(0, 2) + 1));
    const digest = createHash('md5').update(payload.aes).digest('hex');
    const cipher = createCipheriv('aes-128-cbc', Buffer.from(digest.slice(0, 16)), Buffer.from(digest.slice(16)));
    return Buffer.concat([cipher.update(JSON.stringify({ status: 1, data: { dfid: 'fixture-dfid' } })), cipher.final()]);
  }
  assert.equal(url.searchParams.get('dfid'), 'fixture-dfid');
  const quality = url.searchParams.get('quality');
  assert.equal(url.searchParams.get('hash'), quality === '320' ? kgMusic.hq_hash : kgMusic.sq_hash);
  return { status: 1, url: 'https://fixture.kugou.com/audio.' + (quality === 'flac' ? 'flac' : 'mp3'), bitRate: 320000, timeLength: 230000 };
};
assert.match(await (await source('kugou-concept.js', kgReply, kgCookie, kgShared))('kg', kgMusic, '320k'), /mp3$/);
assert.match(await (await source('kugou-concept.js', kgReply, kgCookie, kgShared))('kg', kgMusic, 'flac'), /flac$/);
assert.equal(registrations, 1);
const fallbackVersions = [];
const noDfidReply = raw => {
  const url = new URL(raw);
  if (url.pathname.includes('r_register_dev')) {
    fallbackVersions.push(url.pathname);
    return Buffer.from(JSON.stringify({ status: 1, error_code: 0, data: {} }));
  }
  assert.equal(url.searchParams.get('dfid'), '-');
  return { status: 1, url: 'https://fixture.kugou.com/audio.flac', timeLength: 230000 };
};
assert.match(await (await source('kugou-concept.js', noDfidReply, kgCookie))('kg', kgMusic, 'flac'), /flac$/);
assert.deepEqual(fallbackVersions, ['/risk/v2/r_register_dev', '/risk/v3/r_register_dev']);
await assert.rejects((await source('kugou-concept.js', () => ({ status: 1, bitRate: 128000, url: 'https://fixture.kugou.com/low.mp3' }),
  kgCookie + ';dfid=fixture-dfid'))('kg', kgMusic, '320k'), /未确认返回 320k/);
assert.match(await (await source('kugou-concept.js', kgReply, kgCookie.replace('fixture-token', 'other-token'), kgShared))('kg', kgMusic, 'flac'), /flac$/);
assert.equal(registrations, 2);
console.log('PASS: 网易试听拒绝；QQ签名与账号传参；酷狗HQ/SQ、CBC设备响应、跨重载缓存、登记空数据回退');
