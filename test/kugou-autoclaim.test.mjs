import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { createHost, payload } from './host.mjs';

const RECORD = '/youth/v1/activity/get_month_vip_record';
const CLAIM = '/youth/v1/recharge/receive_vip_listen_song';
// long: 0.3.0 起补领先探广告额度；夹具默认返回 remain=0，让日历补领的既有断言保持原意。
const AD_STATUS = '/youth/v2/ad/play_status';
const AD_REPORT = '/youth/v2/ad/play_report';
const baseNow = Date.parse('2026-11-27T04:00:00Z');
const cookie = 'token=fixture-secret;userid=123;KUGOU_API_MID=456;KUGOU_API_GUID=fixture-guid;dfid=fixture-dfid';
const audio = { status: 1, url: 'https://media.kugou.test/full.mp3', bitRate: 128000, timeLength: 240 };
const dayAt = (now, offset = 0) => new Date(now + 8 * 3600000 + offset * 86400000).toISOString().slice(0, 10);
const stateOf = host => JSON.parse(vm.runInContext('JSON.stringify(globalThis.__yinliu_kugou_vip_state__||null)', host.context));
const requestsAt = (host, path) => host.requests.filter(r => new URL(r.url).pathname === path);

// long: 日历独立于脚本实例，模拟服务端已到账状态，确保重新创建 QuickJS 会话后仍通过日历去重。
function service({ covered = 0, now = () => baseNow, allowance = 31, claimReply, recordReply, onCall,
  adStatusReply, adReportReply } = {}) {
  const days = new Set(Array.from({ length: covered }, (_, i) => dayAt(now(), i)));
  const accountDays = new Map([['123', days]]);
  const respond = async r => {
    const url = new URL(r.url), path = url.pathname;
    if (onCall) await onCall(r, url);
    const id = url.searchParams.get('userid');
    if (!accountDays.has(id)) accountDays.set(id, new Set());
    const active = accountDays.get(id);
    if (path === RECORD) {
      if (recordReply) return recordReply(r, url);
      const firstMissing = Array.from({ length: 32 }, (_, i) => dayAt(now(), i)).find(day => !active.has(day));
      return { body: { status: 1, error_code: 0, data: {
        list: [...active].map(day => ({ day, receive_vip: 1, vip_type: 'tvip' })),
        future_duration: { download_duration: allowance, duration: 31, download_receive_day: firstMissing },
      } } };
    }
    if (path === CLAIM) {
      if (claimReply) return claimReply(r, url, active);
      active.add(url.searchParams.get('receive_day'));
      return { body: { status: 1, error_code: 0 } };
    }
    if (path === AD_STATUS) {
      if (adStatusReply) return adStatusReply(r, url);
      return { body: { status: 1, error_code: 0, data: { remain: 0, total: 0, done: 0, get_vip_hour: 24, next_vip_hour: 24 } } };
    }
    if (path === AD_REPORT) {
      if (adReportReply) return adReportReply(r, url);
      return { body: { status: 1, error_code: 0, data: { award_vip_hour: 24, remain: 0 } } };
    }
    if (path === '/v5/url') return { body: audio };
    throw new Error('Unexpected fixture route');
  };
  return { respond, days, accountDays };
}
async function ready(t, server, options = {}, values = {}) {
  const host = createHost(server.respond, { now: () => baseNow, ...options });
  t.after(() => host.close());
  await host.restoreConfig({ cookie, ...values });
  return host;
}

test('导入与配置恢复不领取；默认开启可关闭，匿名和非法请求不检查会员', async t => {
  const host = await ready(t, service());
  assert.equal(host.requests.length, 0);
  const view = await host.openConfig();
  assert.equal(view.config.find(f => f.key === 'autoClaim').value, '开启');
  assert.equal((await host.saveConfig(view, { cookie, autoClaim: '随便' })).result, false);
  await host.restoreConfig({ cookie, autoClaim: '关闭' });
  assert.equal(await host.request(payload()), audio.url);
  assert.equal(requestsAt(host, RECORD).length, 0);
  await host.restoreConfig({ cookie: '', autoClaim: '开启' });
  assert.equal(await host.request(payload()), audio.url);
  await assert.rejects(host.request(payload('flac24bit')), /24bit/);
  assert.equal(requestsAt(host, RECORD).length, 0);
});

test('久未使用补三天，逐次查询确认到账，播放正常且会话当日不重复执行', async t => {
  const server = service(), host = await ready(t, server);
  assert.equal(await host.request(payload()), audio.url);
  assert.equal(requestsAt(host, CLAIM).length, 3);
  assert.equal(requestsAt(host, RECORD).length, 4);
  assert.deepEqual([...server.days], ['2026-11-27', '2026-11-28', '2026-11-29']);
  assert.equal(new URL(host.requests[0].url).pathname, '/v5/url');
  assert.equal(stateOf(host).confirmedDays, 3);
  assert.equal(stateOf(host).outcome, 'supplemented');
  await host.request(payload());
  assert.equal(requestsAt(host, CLAIM).length, 3);
  assert.equal(requestsAt(host, RECORD).length, 4);
  assert.equal(host.logs.length, 0);
  for (const r of requestsAt(host, CLAIM)) {
    const params = Object.fromEntries(new URL(r.url).searchParams), signature = params.signature;
    delete params.signature;
    const sorted = Object.keys(params).sort().map(k => k + '=' + params[k]).join('');
    assert.equal(signature, createHash('md5').update('LnT6xpN3khm36zse0QzvmgTZ3waWdRSA' + sorted + 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA').digest('hex'));
    assert.equal(r.options.method, 'POST'); assert.equal(r.options.body, '');
    assert.equal(params.source_id, '90139'); assert.equal(params.appid, '3116');
  }
});

test('已有未来七天只查不领；新实例不会重新领取这些日期', async t => {
  const server = service({ covered: 7 });
  for (let i = 0; i < 2; i++) {
    const host = await ready(t, server);
    assert.equal(await host.request(payload()), audio.url);
    assert.equal(requestsAt(host, CLAIM).length, 0);
    assert.equal(stateOf(host).outcome, 'covered');
  }
});

test('剩余六天只补空缺一天，下一实例读取服务器日历后停止', async t => {
  const server = service({ covered: 6 });
  const first = await ready(t, server); await first.request(payload());
  assert.equal(requestsAt(first, CLAIM).length, 1);
  assert.equal(new URL(requestsAt(first, CLAIM)[0].url).searchParams.get('receive_day'), '2026-12-03');
  const second = await ready(t, server); await second.request(payload());
  assert.equal(requestsAt(second, CLAIM).length, 0);
});

test('额度为零不提交；304000后立即停止，不影响取址', async t => {
  const zero = await ready(t, service({ allowance: 0 }));
  assert.equal(await zero.request(payload()), audio.url);
  assert.equal(requestsAt(zero, CLAIM).length, 0);
  assert.equal(stateOf(zero).outcome, 'quota-exhausted');
  const limited = await ready(t, service({ claimReply: () => ({ body: { status: 0, error_code: 304000 } }) }));
  assert.equal(await limited.request(payload()), audio.url);
  assert.equal(requestsAt(limited, CLAIM).length, 1);
  assert.equal(stateOf(limited).outcome, 'quota-exhausted');
  await limited.request(payload());
  assert.equal(requestsAt(limited, CLAIM).length, 1);
});

test('131001、登录失效和设备验证只停止补领，不伪报新增到账', async t => {
  for (const code of [131001, 20028, 1001]) {
    const host = await ready(t, service({ claimReply: () => ({ body: { status: 0, error_code: code } }) }));
    assert.equal(await host.request(payload()), audio.url);
    assert.equal(requestsAt(host, CLAIM).length, 1);
    assert.equal(stateOf(host).confirmedDays, 0);
  }
  const ssa = await ready(t, service({ recordReply: () => ({ headers: { 'SSA-CODE': 'fixture' }, body: { status: 1, data: { list: [] } } }) }));
  assert.equal(await ssa.request(payload()), audio.url);
  assert.equal(requestsAt(ssa, CLAIM).length, 0);
});

test('业务返回成功但日历没有新增，不能继续领下一天', async t => {
  const host = await ready(t, service({ claimReply: () => ({ body: { status: 1, error_code: 0 } }) }));
  assert.equal(await host.request(payload()), audio.url);
  assert.equal(requestsAt(host, CLAIM).length, 1);
  assert.equal(stateOf(host).confirmedDays, 0);
  assert.equal(stateOf(host).outcome, 'unconfirmed');
});

test('日历或额度结构异常时保守停止，仍能播放', async t => {
  for (const body of [
    { status: 0, error_code: 1001 },
    { status: 1, data: {} },
    { status: 1, data: { list: [] } },
    { status: 1, data: { list: [], future_duration: { download_duration: 'unknown' } } },
    { status: 1, data: { list: [], future_duration: { download_duration: 3, download_receive_day: '2026-02-30' } } },
  ]) {
    const host = await ready(t, service({ recordReply: () => ({ body }) }));
    assert.equal(await host.request(payload()), audio.url);
    assert.equal(requestsAt(host, CLAIM).length, 0);
  }
});

test('北京时间跨年后重新检查，不依赖Intl或系统时区', async t => {
  let now = Date.parse('2026-12-31T15:59:00Z');
  const server = service({ covered: 7, now: () => now });
  const host = await ready(t, server, { now: () => now });
  await host.request(payload()); assert.equal(stateOf(host).day, '2026-12-31');
  now = Date.parse('2026-12-31T16:01:00Z');
  await host.request(payload());
  assert.equal(stateOf(host).day, '2027-01-01');
  assert.equal(requestsAt(host, CLAIM).length, 1);
  assert.equal(new URL(requestsAt(host, CLAIM)[0].url).searchParams.get('receive_day'), '2027-01-07');
});

test('并发取址只启动一轮补领；切换账号不沿用前一账号限频状态', async t => {
  const server = service(), host = await ready(t, server);
  assert.deepEqual(await Promise.all([host.request(payload()), host.request(payload())]), [audio.url, audio.url]);
  assert.equal(requestsAt(host, CLAIM).length, 3);
  await host.restoreConfig({ cookie: cookie.replace('userid=123', 'userid=789') });
  await host.request(payload());
  assert.equal(requestsAt(host, CLAIM).length, 6);
  assert.equal(server.accountDays.get('789').size, 3);
});

test('总补领预算耗尽后转到播放，不继续批量请求', async t => {
  let now = baseNow;
  const server = service({ now: () => now, onCall: (_, url) => { if (url.pathname !== '/v5/url') now += 1100; } });
  const host = await ready(t, server, { now: () => now });
  assert.equal(await host.request(payload()), audio.url);
  assert.equal(requestsAt(host, CLAIM).length, 1);
  assert.equal(stateOf(host).outcome, 'budget-ended');
});

test('领取网络超时后继续播放，当日不重复提交，迟到响应不会继续领取', async t => {
  let release;
  const server = service({ claimReply: () => new Promise(resolve => { release = resolve; }) });
  const host = await ready(t, server);
  const started = performance.now();
  assert.equal(await host.request(payload()), audio.url);
  assert.ok(performance.now() - started < 2500);
  assert.equal(stateOf(host).outcome, 'deferred');
  release({ body: { status: 1, error_code: 0 } });
  await host.request(payload());
  assert.equal(requestsAt(host, CLAIM).length, 1);
  assert.equal(stateOf(host).confirmedDays, 0);
});

test('补领不能挤掉慢速播放回退：末级成功时预算不足直接跳过补领', async t => {
  let now = baseNow, audioRequests = 0;
  const host = createHost(r => {
    const path = new URL(r.url).pathname;
    if (path.endsWith('r_register_dev')) {
      now += 1900; return { body: { status: 1, data: {} } };
    }
    if (path === RECORD || path === CLAIM) throw new Error('取址耗尽预算后不应开始补领');
    audioRequests++; now += 2400;
    return { body: audioRequests === 4 ? audio : { status: 2 } };
  }, { now: () => now });
  t.after(() => host.close());
  await host.restoreConfig({ cookie: cookie.replace(';dfid=fixture-dfid', '') });
  assert.equal(await host.request(payload()), audio.url);
  assert.equal(audioRequests, 4);
  assert.equal(requestsAt(host, RECORD).length, 0);
});

test('取址因权益失败时，补领确认后在剩余预算内重试', async t => {
  const server = service();
  let audioRequests = 0;
  const original = server.respond;
  server.respond = r => {
    const path = new URL(r.url).pathname;
    // long: 广告额度路由也算"非取址请求"，不能计进取址次数。
    if ([RECORD, CLAIM, AD_STATUS, AD_REPORT].includes(path)) return original(r);
    audioRequests++;
    return { body: server.days.size ? audio : { status: 2 } };
  };
  const host = await ready(t, server);
  assert.equal(await host.request(payload()), audio.url);
  assert.equal(requestsAt(host, CLAIM).length, 3);
  assert.equal(audioRequests, 5);
});

// ---- 0.3.0 广告额度自动领取 ----

const AD_AVAILABLE = () => ({ body: { status: 1, error_code: 0,
  data: { remain: 1, total: 1, done: 0, get_vip_hour: 24, next_vip_hour: 24 } } });

test('广告额度优先领取：remain>0 时上报，不再走日历补领', async t => {
  let reportBody = null;
  const server = service({
    adStatusReply: AD_AVAILABLE,
    adReportReply: r => { reportBody = r.options.body;
      return { body: { status: 1, error_code: 0, data: { award_vip_hour: 24, remain: 0, done: 1 } } }; },
  });
  const host = await ready(t, server);
  assert.equal(await host.request(payload()), audio.url);
  assert.equal(requestsAt(host, AD_STATUS).length, 1);
  assert.equal(requestsAt(host, AD_REPORT).length, 1);
  // long: 广告额度已覆盖，日历补领一次都不该发。
  assert.equal(requestsAt(host, RECORD).length, 0);
  assert.equal(requestsAt(host, CLAIM).length, 0);
  const state = stateOf(host);
  assert.equal(state.outcome, 'ad-awarded');
  assert.equal(state.adHours, 24);
  const body = JSON.parse(reportBody);
  assert.equal(body.ad_id, '');
  assert.equal(body.has_download, 0);
  assert.ok(Number(body.play_end) - Number(body.play_start) >= 15000);
});

test('广告额度 remain=0 时不发请求，直接回落日历补领', async t => {
  const server = service({ covered: 0, allowance: 31 });  // 默认 remain=0
  const host = await ready(t, server);
  assert.equal(await host.request(payload()), audio.url);
  assert.equal(requestsAt(host, AD_STATUS).length, 1);
  assert.equal(requestsAt(host, AD_REPORT).length, 0);
  assert.ok(requestsAt(host, RECORD).length >= 1);
});

test('广告额度全部失败时静默降级，日历补领照常完成', async t => {
  const server = service({
    covered: 0, allowance: 31,
    adStatusReply: () => ({ body: { status: 0, error_code: 20006, err_msg: 'err signature' } }),
  });
  const host = await ready(t, server);
  assert.equal(await host.request(payload()), audio.url);
  assert.equal(requestsAt(host, AD_REPORT).length, 0);
  assert.equal(requestsAt(host, CLAIM).length, 3);
});

test('广告上报被拒（30002 每日上限）时转日历补领', async t => {
  const server = service({
    covered: 0, allowance: 31,
    adStatusReply: AD_AVAILABLE,
    adReportReply: () => ({ body: { status: 0, error_code: 30002, err_msg: '今天奖励次数已领完' } }),
  });
  const host = await ready(t, server);
  assert.equal(await host.request(payload()), audio.url);
  assert.equal(requestsAt(host, CLAIM).length, 3);
  assert.equal(stateOf(host).outcome, 'supplemented');
});

test('关闭自动补领后不再请求任何广告额度接口', async t => {
  const server = service({ adStatusReply: AD_AVAILABLE });
  const host = await ready(t, server, {}, { autoClaim: '关闭' });
  assert.equal(await host.request(payload()), audio.url);
  assert.equal(requestsAt(host, AD_STATUS).length, 0);
  assert.equal(requestsAt(host, AD_REPORT).length, 0);
});
