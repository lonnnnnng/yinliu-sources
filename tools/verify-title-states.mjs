// 手动验证脚本（需要真实网络与真实 MUSIC_U）：
//   MUSIC_U=xxx node tools/verify-title-states.mjs
// 用途：确认配置页标题在 未登录 / 登录有效 / 登录失效 三态下正确区分。
import vm from 'node:vm';
import { createHash, randomBytes, createCipheriv } from 'node:crypto';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../sources/netease.js', import.meta.url), 'utf8');
const handlers = new Map(); const reqs = [];
const lx = {
  EVENT_NAMES: { request: 'request', inited: 'inited', showConfigView: 'showConfigView' },
  on: (e, f) => handlers.set(e, f), send: () => {},
  request: (url, o, cb) => {
    reqs.push(new URL(url).pathname);
    const body = o.form ? new URLSearchParams(o.form).toString() : o.body;
    fetch(url, { method: o.method || 'POST', headers: o.headers, body })
      .then(async r => { const buf = Buffer.from(await r.arrayBuffer());
        const out = o.binary ? buf : buf.toString();
        cb(null, { statusCode: r.status, headers: Object.fromEntries(r.headers), body: out }, out); })
      .catch(e => cb(e, null, null));
    return () => {};
  },
  utils: {
    crypto: { randomBytes: s => new Uint8Array(randomBytes(s)), md5: v => createHash('md5').update(v).digest('hex'),
      aesEncrypt: (b, m, k, iv) => { const c = createCipheriv(m, Buffer.from(k), Buffer.from(iv));
        return new Uint8Array(Buffer.concat([c.update(Buffer.from(b)), c.final()])); } },
    buffer: { from: (v, e) => new Uint8Array(Buffer.from(v, e)),
      bufToString: (b, e) => Buffer.from(b).toString(e === 'base64' ? 'base64' : e === 'hex' ? 'hex' : 'utf8') },
  },
};
const ctx = vm.createContext({ lx, console, setTimeout, clearTimeout });
vm.runInContext('globalThis.lx = lx;', ctx);
vm.runInContext(src, ctx);

// long: 允许只给 MUSIC_U 的值；没有 = 号时补成标准 Cookie 形式。
const raw = (process.env.MUSIC_U || '').trim() || readFileSync('/tmp/wy-cookie.txt', 'utf8').trim();
const real = raw.includes('=') ? raw : 'MUSIC_U=' + raw;
const view = await handlers.get('showConfigView')();
console.log('打开配置页标题      →', view.title);

// 关键：模拟对话框实例（未恢复配置），直接调 onSave 并传入真实 Cookie
const saved = await view.onSave({ cookie: real, autoClaim: '开启', claimTimes: '1', strictQuality: '关闭' });
console.log('保存结果            →', saved.message);

// 保存后立刻开配置页，看标题是否反映真实状态（同一实例已切到新 Cookie）
const view2 = await handlers.get('showConfigView')();
console.log('保存后再打开标题    →', view2.title);

// 失效 token：换一个全新会话模拟重新打开对话框
const ctx2 = vm.createContext({ lx, console, setTimeout, clearTimeout });
vm.runInContext('globalThis.lx = lx;', ctx2);
vm.runInContext(src, ctx2);
const viewB = await handlers.get('showConfigView')();
const saved2 = await viewB.onSave({ cookie: 'MUSIC_U=' + 'deadbeef' + '0'.repeat(120), autoClaim: '开启', claimTimes: '1', strictQuality: '关闭' });
console.log('失效保存结果        →', saved2.message);
const view3 = await handlers.get('showConfigView')();
console.log('失效后标题          →', view3.title);

// 断言：三态标题必须可区分

