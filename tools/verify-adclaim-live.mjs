// 手动验证脚本（真实网络 + 真实酷狗登录态，会真实领取当日广告额度）：
//   KUGOU_COOKIE='token=...;userid=...;KUGOU_API_MID=...;dfid=...' node tools/verify-adclaim-live.mjs
// 用途：确认 0.3.0 在 remain>0 时确实发出 play_report 并把 24 小时写进内部状态与配置页标题。
// 跨日实测：0.3.0 广告额度自动领取（真实账号，今天 remain=1）
import vm from 'node:vm';
import { createHash, randomBytes, createCipheriv, publicEncrypt, constants } from 'node:crypto';
import { readFileSync } from 'node:fs';

const src = readFileSync('/Users/long/Documents/CodexProjects/github/yinliu-sources/kugou-concept.js', 'utf8');
const cookie = (process.env.KUGOU_COOKIE || '').trim();
if (!cookie) throw new Error('需要 KUGOU_COOKIE 环境变量（token=…;userid=…;KUGOU_API_MID=…;dfid=…）');

const requests = []; const handlers = new Map();
const lx = {
  EVENT_NAMES: { request: 'request', inited: 'inited', showConfigView: 'showConfigView' },
  on: (e, f) => handlers.set(e, f), send: () => {},
  request: (url, o, cb) => {
    const rec = { url, method: o.method || 'GET', at: Date.now(), body: o.body };
    requests.push(rec);
    const body = o.form ? new URLSearchParams(o.form).toString() : o.body;
    fetch(url, { method: rec.method, headers: o.headers, body })
      .then(async r => {
        const buf = Buffer.from(await r.arrayBuffer());
        const out = o.binary ? buf : buf.toString();
        rec.status = r.status;
        try { const j = JSON.parse(out.toString()); rec.status1 = j.status; rec.biz = j.error_code; rec.data = j.data; } catch {}
        cb(null, { statusCode: r.status, headers: Object.fromEntries(r.headers), body: out }, out);
      })
      .catch(e => cb(e, null, null));
    return () => {};
  },
  utils: {
    crypto: { randomBytes: s => new Uint8Array(randomBytes(s)), md5: v => createHash('md5').update(v).digest('hex'),
      aesEncrypt: (b, m, k, iv) => { const c = createCipheriv(m, Buffer.from(k), Buffer.from(iv));
        return new Uint8Array(Buffer.concat([c.update(Buffer.from(b)), c.final()])); },
      rsaEncrypt: (b, k) => new Uint8Array(publicEncrypt({ key: k, padding: constants.RSA_NO_PADDING }, Buffer.from(b))) },
    buffer: { from: (v, e) => new Uint8Array(Buffer.from(v, e)),
      bufToString: (b, e) => Buffer.from(b).toString(e === 'base64' ? 'base64' : e === 'hex' ? 'hex' : 'utf8') },
  },
};
const ctx = vm.createContext({ lx, console, setTimeout, clearTimeout });
vm.runInContext('globalThis.lx = lx;', ctx);
vm.runInContext(src, ctx);

const view = await handlers.get('showConfigView')();
const saved = view.onSave({ cookie, mid: '', dfid: '', autoClaim: '开启' });
console.log('保存配置:', JSON.stringify(saved));

const musicInfo = { name: '晴天', singer: '周杰伦', source: 'kg', songmid: 'B3A52A7A958BF0AED0EBFBA2E9A818B7',
  hash: 'B3A52A7A958BF0AED0EBFBA2E9A818B7', albumId: '0', interval: '269' };
const t0 = Date.now();
try {
  const url = await handlers.get('request')({ source: 'kg', action: 'musicUrl', info: { type: '128k', musicInfo } });
  console.log(`取址成功（${Date.now() - t0}ms）:`, url.slice(0, 45) + '…');
} catch (e) { console.log('取址失败:', e.message); }

console.log('\n--- 请求序列 ---');
for (const r of requests) {
  const p = new URL(r.url);
  let extra = '';
  if (r.data && r.data.remain !== undefined) extra = ` remain=${r.data.remain} done=${r.data.done} get_vip_hour=${r.data.get_vip_hour}`;
  if (r.data && r.data.award_vip_hour !== undefined) extra = ` award_vip_hour=${r.data.award_vip_hour} remain_vip_hour=${r.data.remain_vip_hour}`;
  console.log(`${String(r.at - t0).padStart(5)}ms ${r.method.padEnd(4)} ${p.hostname}${p.pathname} → ${r.status}${extra}`);
}
const state = vm.runInContext('JSON.stringify({vip:globalThis.__yinliu_kugou_vip_state__, ad:globalThis.__yinliu_kugou_ad_state__})', ctx);
console.log('\n--- 内部状态 ---');
console.log(state);
const title = (await handlers.get('showConfigView')()).title;
console.log('配置页标题 =', title);
