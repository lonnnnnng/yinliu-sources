import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// long: 仅在内存改写宿主候选协议，使用虚构配置和模拟网络；不能把此结果当成Android已改造或真机验收。
const preloadFile = process.argv[2] || '/Users/long/Documents/CodexProjects/yinliu/app/src/main/java/com/lonnnnnng/musicplayer/userapi/UserApiPreload.kt';
const kotlin = readFileSync(preloadFile, 'utf8');
const template = kotlin.match(/return """([\s\S]*?)"""\.trimIndent\(\)/)?.[1];
assert.ok(template, '未找到音流真实preload模板');
const baseline = template.replace('${Json.encodeToString(hostKey)}', () => JSON.stringify('fixture-host'))
  .replace('${Json.encodeToString(scriptInfo)}', () => JSON.stringify({ name: '配置兼容夹具', version: '1', rawScript: '' }));
const replaceOnce = (source, needle, value) => {
  assert.equal(source.split(needle).length, 2, '宿主结构变化，停止候选改写');
  return source.replace(needle, () => value);
};
let candidate = replaceOnce(baseline, 'let configHandler = null;', `let configHandler = null;
          let configContextEnabled = false;
          const savedConfigContext = values => {
            const savedValues = Object.create(null);
            for (const [key, value] of Object.entries(values || {})) {
              if (!['__proto__','constructor','prototype'].includes(key) && key.length <= 128 &&
                  typeof value === 'string' && value.length <= 4096) savedValues[key] = value;
            }
            return Object.freeze({ savedValues: Object.freeze(savedValues) });
          };`);
candidate = replaceOnce(candidate, 'const openConfig = () => new Promise', 'const openConfig = values => new Promise');
candidate = replaceOnce(candidate, 'Promise.resolve().then(() => configHandler()).then(view => {',
  'Promise.resolve().then(() => configContextEnabled ? configHandler(savedConfigContext(values)) : configHandler()).then(view => {');
candidate = replaceOnce(candidate,
  'else if (eventName === EVENT_NAMES.showConfigView) { configHandler = handler; bridge(\'configSupport\', {}); }',
  `else if (eventName === EVENT_NAMES.showConfigView) {
                configHandler = handler;
                configContextEnabled = !!(arguments[2] && arguments[2].yinliuConfigContext === 1);
                bridge('configSupport', {});
              }`);
candidate = replaceOnce(candidate, "if (event === 'configOpen') return openConfig();", "if (event === 'configOpen') return openConfig(data.savedValues);");

const fixture = (preload, source) => {
  let ctx, id = 0;
  const pending = new Map(), timers = new Map(), requests = [], events = [];
  const dispatch = (event, data) => vm.runInContext(
    `__lx_dispatch__('fixture-host',${JSON.stringify(event)},${JSON.stringify(data)})`, ctx, { timeout: 1000 });
  const native = (action, raw) => {
    const data = JSON.parse(raw);
    if (action === 'owner') return 0;
    if (action === 'response') {
      const p = pending.get(data.id); pending.delete(data.id);
      data.ok ? p.resolve(data.value) : p.reject(new Error(data.error));
    } else if (action === 'setTimeout') {
      timers.set(data.id, setTimeout(() => { timers.delete(data.id); dispatch('timer', { id: data.id }); }, data.delay));
    } else if (action === 'clearTimeout') { clearTimeout(timers.get(data.id)); timers.delete(data.id); }
    else if (action === 'md5') return createHash('md5').update(data.value).digest('hex');
    else if (action === 'decode') return [...Buffer.from(data.value, data.encoding)];
    else if (action === 'encode') return Buffer.from(data.bytes).toString(data.encoding);
    else if (action === 'httpRequest') {
      requests.push(data);
      queueMicrotask(() => dispatch('http', { id: data.id, response: { statusCode: 200, headers: {}, bodyText: '{"value":"fixture"}' } }));
    } else if (['init','configSupport','log','updateAlert','cancelRequest'].includes(action)) events.push({ action, data });
    else throw new Error('未模拟的原生操作：' + action);
    return null;
  };
  ctx = vm.createContext({ __lx_native_call__: (action, raw, key) => {
    assert.equal(key, 'fixture-host');
    try { return JSON.stringify({ value: native(action, raw) }); }
    catch (e) { return JSON.stringify({ error: e.message }); }
  } });
  vm.runInContext(preload, ctx, { timeout: 1000 });
  vm.runInContext(source, ctx, { timeout: 1000 });
  return {
    requests, events,
    evaluate: text => vm.runInContext(text, ctx, { timeout: 1000 }),
    command: (event, data = {}) => new Promise((resolve, reject) => {
      const n = ++id;
      const timer = setTimeout(() => { pending.delete(n); reject(new Error('夹具超时')); }, 1500);
      pending.set(n, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: e => { clearTimeout(timer); reject(e); } });
      dispatch(event, { ...data, id: n });
    }),
    close: () => { for (const timer of timers.values()) clearTimeout(timer); }
  };
};
const init = "lx.send(lx.EVENT_NAMES.inited,{status:true,sources:{wy:{actions:['musicUrl'],qualitys:['128k']}}});";
const ordinary = `lx.on(lx.EVENT_NAMES.request,function(payload){
  if(this!==lx)throw new Error('request this变化');
  return new Promise((resolve,reject)=>setTimeout(()=>lx.request('https://fixture.invalid/music',{},(error,response,body)=>{
    if(error)return reject(error);
    resolve('https://fixture.invalid/'+body.value+'/'+lx.utils.crypto.md5(payload.info));
  }),1));
});${init}`;
const legacy = `let saves=0;
lx.on(lx.EVENT_NAMES.showConfigView,function(){
  if(arguments.length!==0)throw new Error('旧回调被追加参数');
  return {title:'legacy',config:[{key:'value',type:'input',value:'default'}],onSave:async value=>{saves++;return {result:value.value!=='invalid',message:value.value}}};
});${init}`;
let checks = 0;
for (const preload of [baseline, candidate]) {
  const h = fixture(preload, ordinary);
  assert.equal(await h.command('request', { payload: { info: 'sample' } }), 'https://fixture.invalid/fixture/5e8ff9bf55ba3508199d22e984129be6');
  assert.equal(h.requests.length, 1); h.close(); checks++;
  const old = fixture(preload, legacy);
  const view = await old.command('configOpen', { savedValues: { value: 'saved' } });
  assert.equal(view.title, 'legacy'); assert.equal(old.evaluate('saves'), 0);
  assert.equal((await old.command('configSave', { viewId: view.id, values: { value: 'invalid' } })).result, false);
  assert.equal((await old.command('configSave', { viewId: view.id, values: { value: 'accepted' } })).result, true);
  await old.command('configRestore', { values: { value: 'restored' } });
  await assert.rejects(old.command('configSave', { viewId: view.id, values: { value: 'stale' } }), /过期/);
  old.close(); checks++;
}

const aware = `let saves=0;
lx.on(lx.EVENT_NAMES.showConfigView,async function(context){
  if(!Object.isFrozen(context)||!Object.isFrozen(context.savedValues))throw new Error('上下文可写');
  const value=context.savedValues.value||'default';
  return {title:value,config:[{key:'value',type:'input',value}],onSave:value=>{saves++;return {result:value.value!=='invalid'}}};
},{yinliuConfigContext:1});${init}`;
const h = fixture(candidate, aware);
assert.equal((await h.command('configOpen')).title, 'default'); checks++;
const saved = { value: 'saved', ignored: 42 };
assert.equal((await h.command('configOpen', { savedValues: saved })).title, 'saved');
assert.deepEqual(saved, { value: 'saved', ignored: 42 }); checks++;
const repair = await h.command('configOpen', { savedValues: { value: 'invalid' } });
assert.equal(repair.title, 'invalid'); assert.equal(h.evaluate('saves'), 0);
assert.equal((await h.command('configSave', { viewId: repair.id, values: { value: 'repaired' } })).result, true); checks++;
await h.command('configRestore', { values: { value: 'restored' } }); checks++;
assert.equal(h.requests.length, 0); h.close();

const sendView = fixture(candidate, `lx.on(lx.EVENT_NAMES.showConfigView,context=>{
  lx.send(lx.EVENT_NAMES.showConfigView,{title:context.savedValues.value,config:[],onSave:()=>({result:true})});
},{yinliuConfigContext:1});${init}`);
assert.equal((await sendView.command('configOpen', { savedValues: { value: 'send-style' } })).title, 'send-style');
sendView.close(); checks++;

console.log(JSON.stringify({ passed: checks, failed: 0, liveNetwork: false, androidModified: false,
  baselineSha256: createHash('sha256').update(kotlin).digest('hex'),
  scope: '真实preload的Node VM候选协议对照；不代表Android接线、QuickJS或全部上游源验收' }, null, 2));
