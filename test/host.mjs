import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes, createCipheriv, publicEncrypt, constants } from 'node:crypto';

const defaultScriptPath = new URL('../sources/kugou-concept.js', import.meta.url);
const preloadPath = '/Users/long/Documents/CodexProjects/yinliu/app/src/main/java/com/lonnnnnng/musicplayer/userapi/UserApiPreload.kt';

// long: 直接运行音流的真实 preload，避免“宽松的假 lx”掩盖宿主没有 URL/fetch/require 的兼容问题。
export function createHost(respond, {
  deterministic = true,
  actualPreload = true,
  scriptPath = defaultScriptPath,
  now = null,
} = {}) {
  const hostKey = 'local-test-host-key';
  const source = readFileSync(scriptPath, 'utf8');
  const pending = new Map();
  const requests = [];
  const logs = [];
  const timers = new Map();
  const calls = new Map();
  let initialized;
  let configSupported = false;
  let sequence = 0;
  let owner = 0;
  let context;
  const dispatch = (event, data) => vm.runInContext(
    `globalThis.__lx_dispatch__(${JSON.stringify(hostKey)},${JSON.stringify(event)},${JSON.stringify(data)});`, context, { timeout: 2000 });
  const actions = {
    owner: () => owner,
    md5: ({ value }) => createHash('md5').update(value).digest('hex'),
    randomBytes: ({ size }) => [...(deterministic ? Buffer.alloc(size, 0x12) : randomBytes(size))],
    aesEncrypt: ({ bytes, mode, key, iv }) => {
      const cipher = createCipheriv(mode, Buffer.from(key), Buffer.from(iv));
      return [...Buffer.concat([cipher.update(Buffer.from(bytes)), cipher.final()])];
    },
    rsaEncrypt: ({ bytes, key }) => [...publicEncrypt({ key, padding: constants.RSA_NO_PADDING }, Buffer.from(bytes))],
    decode: ({ value, encoding = 'utf8' }) => [...Buffer.from(value, encoding)],
    encode: ({ bytes, encoding = 'utf8' }) => Buffer.from(bytes).toString(encoding),
    init: value => { initialized = value; return null; },
    configSupport: () => { configSupported = true; return null; },
    response: data => {
      const waiter = pending.get(data.id);
      if (waiter) {
        pending.delete(data.id);
        // long: 对齐 Android owner 清理，防止“返回 URL 后才领取”的错误实现只在 Node 假宿主中通过。
        for (const [id, task] of timers) if (task.owner === data.id) { clearTimeout(task.handle); timers.delete(id); }
        for (const [id, task] of calls) if (task.owner === data.id) calls.delete(id);
        queueMicrotask(() => dispatch('discard', { owner: data.id }));
        data.ok ? waiter.resolve(data.value) : waiter.reject(new Error(data.error));
      }
      return null;
    },
    log: value => { logs.push(value); return null; },
    updateAlert: value => { logs.push({ kind: 'updateAlert', ...value }); return null; },
    httpRequest: data => {
      requests.push(data);
      const requestOwner = owner;
      calls.set(data.id, { owner: requestOwner });
      Promise.resolve().then(() => respond(data)).then(response => {
        if (!calls.has(data.id)) return;
        calls.delete(data.id);
        const bodyText = typeof response.body === 'string' ? response.body : JSON.stringify(response.body);
        const body = data.options.binary ? { bodyBase64: Buffer.from(response.bytes || bodyText).toString('base64') } : { bodyText };
        owner = requestOwner;
        dispatch('http', { id: data.id, response: { statusCode: response.statusCode ?? 200, headers: response.headers || {}, ...body } });
      }).catch(() => {
        if (!calls.has(data.id)) return;
        calls.delete(data.id); owner = requestOwner;
        dispatch('http', { id: data.id, error: 'Network error' });
      });
      return null;
    },
    setTimeout: ({ id, delay }) => {
      const timerOwner = owner;
      timers.set(id, { owner: timerOwner, handle: setTimeout(() => { timers.delete(id); owner = timerOwner; dispatch('timer', { id }); }, delay) });
      return null;
    },
    clearTimeout: ({ id }) => { clearTimeout(timers.get(id)?.handle); timers.delete(id); return null; },
    cancelRequest: ({ id }) => { calls.delete(id); return null; },
  };
  context = vm.createContext({
    __lx_native_call__: (action, raw, key) => {
      if (key !== hostKey) return JSON.stringify({ error: 'Wrong host key' });
      try {
        if (!actions[action]) throw new Error('Unsupported host action: ' + action);
        return JSON.stringify({ value: actions[action](JSON.parse(raw)) });
      } catch (error) { return JSON.stringify({ error: error.message }); }
    },
  });
  if (now) {
    // long: 必须在 preload 冻结 Date 前注入时钟，跨北京时间零点的测试才真正改变脚本看到的日期。
    context.__testNow = now;
    vm.runInContext(`{ const NativeDate = Date; const getNow = __testNow;
      globalThis.Date = class extends NativeDate { constructor(...args) { super(...(args.length ? args : [getNow()])); } static now() { return getNow(); } };
      delete globalThis.__testNow; }`, context);
  }
  if (!actualPreload) throw new Error('Only the actual Yinliu preload is supported');
  const kotlin = readFileSync(preloadPath, 'utf8');
  const match = kotlin.match(/return """([\s\S]*?)"""\.trimIndent\(\)/);
  if (!match) throw new Error('Cannot find Yinliu preload template');
  // long: 替换内容必须由回调原样返回，避免脚本内的 $'、$& 被 String.replace 展开成测试模板片段。
  const preload = match[1].replace('${Json.encodeToString(hostKey)}', () => JSON.stringify(hostKey))
    .replace('${Json.encodeToString(scriptInfo)}', () => JSON.stringify({ name: 'test', rawScript: source }));
  vm.runInContext(preload, context, { timeout: 2000 });
  vm.runInContext(source, context, { timeout: 2000 });
  const command = (event, data) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    // long: Android 串行执行每段 evaluate 并排空该段微任务；分开事件循环轮次，防止两个入口的 Promise 错挂 owner。
    setImmediate(() => { owner = id; dispatch(event, { ...data, id }); });
  });
  return {
    source, context, requests, logs,
    get initialized() { return initialized; },
    get configSupported() { return configSupported; },
    request: payload => command('request', { payload }),
    openConfig: () => command('configOpen', {}),
    // long: 配置 UI 会提交表单内每个字段；测试调用只覆盖用户编辑项，其余保留表单值。
    saveConfig: (view, values) => command('configSave', { viewId: view.id,
      values: { ...Object.fromEntries(view.config.map(field => [field.key, field.value])), ...values } }),
    restoreConfig: values => command('configRestore', { values }),
    close: () => { for (const timer of timers.values()) clearTimeout(timer.handle); calls.clear(); },
  };
}

export const payload = (type = '128k', overrides = {}, source = 'kg') => ({
  source, action: 'musicUrl',
  info: { type, musicInfo: { hash: '0123456789abcdef0123456789abcdef', albumId: '123', interval: '240', ...overrides } },
});
