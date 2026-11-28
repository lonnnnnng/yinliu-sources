import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createBilibiliProxyServer } from '../tools/bilibili-proxy.mjs';

test('本机 B站代理检索完整 DASH、补 Referer 转发 Range 并要求令牌', async () => {
  const token = 'test-local-service-token-with-sufficient-entropy';
  const upstream = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(url);
    upstream.push({ url: String(url), headers: options.headers || {} });
    if (parsed.pathname.endsWith('/finger/spi')) return new Response(JSON.stringify({ code: 0, data: { b_3: 'buvid3', b_4: 'buvid4' } }));
    if (parsed.pathname.endsWith('/search/type')) return new Response(JSON.stringify({ code: 0, data: { result: [
      { bvid: 'BV1sample', title: '【KTV】蔡健雅 Nightglow', author: 'Music Room', duration: '03:05' },
    ] } }));
    if (parsed.pathname.endsWith('/view')) return new Response(JSON.stringify({ code: 0, data: { pages: [{ cid: 12345, duration: 185 }] } }));
    if (parsed.pathname.endsWith('/playurl')) return new Response(JSON.stringify({ code: 0, data: { timelength: 185000, dash: { audio: [
      { bandwidth: 103266, baseUrl: 'https://audio.bili.test/128.m4a' },
      { bandwidth: 203168, baseUrl: 'https://audio.bili.test/192.m4a' },
    ] } } }));
    assert.equal(parsed.hostname, 'audio.bili.test');
    assert.equal(options.headers.Referer, 'https://www.bilibili.com/');
    assert.equal(options.headers.Range, 'bytes=0-63');
    return new Response(new Uint8Array([0, 0, 0, 36, 102, 116, 121, 112]), {
      status: 206, headers: { 'Content-Range': 'bytes 0-7/8', 'Content-Length': '8', 'Content-Type': 'audio/mp4' },
    });
  };
  const server = createBilibiliProxyServer({ token, fetchImpl });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const denied = await fetch(base + '/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(denied.status, 401);
    const resolved = await fetch(base + '/resolve', { method: 'POST', headers: {
      Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
    }, body: JSON.stringify({ name: 'Nightglow', singer: '蔡健雅', interval: '185', quality: '128k' }) });
    assert.equal(resolved.status, 200);
    const body = await resolved.json();
    assert.equal(body.bitrate, 203168);
    assert.match(body.url, /^http:\/\/127\.0\.0\.1:/);
    const audio = await fetch(body.url, { headers: { Range: 'bytes=0-63' } });
    assert.equal(audio.status, 206);
    assert.equal(audio.headers.get('content-range'), 'bytes 0-7/8');
    assert.equal((await audio.arrayBuffer()).byteLength, 8);
    assert.deepEqual(upstream.filter(item => item.url.includes('/x/')).map(item => item.headers.Referer), [
      'https://www.bilibili.com/', 'https://www.bilibili.com/', 'https://www.bilibili.com/', 'https://www.bilibili.com/',
    ]);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
