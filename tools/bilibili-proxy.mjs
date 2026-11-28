import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';

const API = 'https://api.bilibili.com';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0';
const REFERER = 'https://www.bilibili.com/';
const MAX_BODY_BYTES = 8192;
const LINK_TTL_MS = 5 * 60 * 1000;

const normalize = value => String(value || '').toLowerCase().replace(/[\s,，、/|·.。()（）'"“”\-—_《》【】\[\]]/g, '');
const durationSeconds = value => {
  const raw = String(value || '').trim();
  if (/^\d+$/.test(raw)) return Number(raw);
  const parts = raw.split(':').map(Number);
  if (parts.length === 2 && parts.every(Number.isFinite)) return parts[0] * 60 + parts[1];
  if (parts.length === 3 && parts.every(Number.isFinite)) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
};

function getLanIPv4() {
  const interfaces = networkInterfaces();
  const orderedNames = Object.keys(interfaces).sort((a, b) => {
    const rank = name => name === 'en0' ? 0 : /^en\d+$/.test(name) ? 1 : 2;
    return rank(a) - rank(b);
  });
  for (const name of orderedNames) {
    for (const item of interfaces[name] || []) {
      if (item.family === 'IPv4' && !item.internal && item.address) return item.address;
    }
  }
  throw new Error('没有找到可供 POCO 访问的本机 IPv4 地址');
}

function bearerMatches(header, token) {
  const candidate = String(header || '').replace(/^Bearer\s+/i, '');
  const left = Buffer.from(candidate);
  const right = Buffer.from(token);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('request body too large'), { status: 413 });
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function matchVideo(items, music) {
  const title = normalize(music.name);
  const singers = String(music.singer || '').split(/[、,，/|]+/).map(normalize).filter(Boolean);
  const expectedDuration = Number(music.interval || 0);
  return items.map(item => ({
    item,
    cleanTitle: normalize(item.title),
    duration: durationSeconds(item.duration),
    author: normalize(item.author),
  })).filter(candidate => {
    if (!candidate.item.bvid || !candidate.cleanTitle.includes(title)) return false;
    if (singers.length && !singers.some(singer => candidate.cleanTitle.includes(singer) || candidate.author.includes(singer))) return false;
    if (expectedDuration && candidate.duration && Math.abs(candidate.duration - expectedDuration) > Math.max(8, expectedDuration * 0.12)) return false;
    return true;
  }).sort((a, b) => Math.abs(a.duration - expectedDuration) - Math.abs(b.duration - expectedDuration))[0]?.item;
}

async function apiJson(url, cookie, fetchImpl) {
  const response = await fetchImpl(url, { headers: {
    'User-Agent': USER_AGENT,
    Referer: REFERER,
    ...(cookie ? { Cookie: cookie } : {}),
  }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('bilibili API HTTP ' + response.status);
  const body = await response.json();
  if (Number(body.code) !== 0) throw new Error('bilibili API code ' + String(body.code));
  return body;
}

export function createBilibiliProxyServer({ token = randomBytes(32).toString('base64url'), fetchImpl = fetch } = {}) {
  if (!token || token.length < 24) throw new Error('service token must contain at least 24 characters');
  const links = new Map();

  const server = createServer(async (request, response) => {
    const requestUrl = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && requestUrl.pathname.startsWith('/audio/')) {
      const id = requestUrl.pathname.slice('/audio/'.length);
      const entry = links.get(id);
      if (!entry || entry.expiresAt <= Date.now()) {
        links.delete(id);
        response.writeHead(410, { 'Cache-Control': 'no-store' }).end('expired audio URL');
        return;
      }
      try {
        const upstream = await fetchImpl(entry.url, { headers: {
          'User-Agent': USER_AGENT,
          Referer: REFERER,
          Cookie: entry.cookie,
          ...(request.headers.range ? { Range: request.headers.range } : {}),
        }, signal: AbortSignal.timeout(30000) });
        const headers = {};
        for (const key of ['accept-ranges', 'content-length', 'content-range', 'content-type', 'etag', 'last-modified']) {
          const value = upstream.headers.get(key);
          if (value) headers[key] = value;
        }
        headers['Cache-Control'] = 'no-store';
        response.writeHead(upstream.status, headers);
        if (!upstream.body) response.end();
        else {
          const stream = Readable.fromWeb(upstream.body);
          stream.on('error', () => response.destroy());
          response.on('close', () => stream.destroy());
          stream.pipe(response);
        }
      } catch (error) {
        if (!response.headersSent) response.writeHead(502, { 'Cache-Control': 'no-store' });
        response.end('upstream audio request failed');
      }
      return;
    }

    if (request.method !== 'POST' || requestUrl.pathname !== '/resolve') {
      response.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"not found"}');
      return;
    }
    if (!bearerMatches(request.headers.authorization, token)) {
      response.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"error":"unauthorized"}');
      return;
    }

    try {
      const music = await readJsonBody(request);
      const quality = String(music.quality || '128k');
      const minBitrate = quality === '320k' ? 320000 : quality === '128k' ? 128000 : 0;
      if (!String(music.name || '').trim() || !minBitrate) throw Object.assign(new Error('invalid song or quality'), { status: 400 });

      const accountCookie = String(music.cookie || '').trim();
      if (/[\r\n]/.test(accountCookie) || accountCookie.length > 8192) throw Object.assign(new Error('invalid cookie'), { status: 400 });
      // long: 匿名时只申请公开设备标识；解析与 Range 转发补齐 Referer，让 CDN 接受播放器的媒体请求。
      const finger = await apiJson(API + '/x/frontend/finger/spi', '', fetchImpl);
      const cookie = ['buvid3=' + finger.data.b_3 + '; buvid4=' + finger.data.b_4, accountCookie].filter(Boolean).join('; ');
      const keyword = [String(music.name).trim(), String(music.singer || '').trim()].filter(Boolean).join(' ');
      const searchUrl = API + '/x/web-interface/search/type?' + new URLSearchParams({ search_type: 'video', keyword, page: '1', page_size: '20' });
      const search = await apiJson(searchUrl, cookie, fetchImpl);
      const video = matchVideo(search.data && search.data.result || [], music);
      if (!video) throw Object.assign(new Error('B站未找到标题、歌手和时长匹配的视频'), { status: 404 });

      const view = await apiJson(API + '/x/web-interface/view?' + new URLSearchParams({ bvid: video.bvid }), cookie, fetchImpl);
      const pages = view.data && view.data.pages || [];
      const expectedDuration = Number(music.interval || 0);
      const page = pages.slice().sort((a, b) => Math.abs(Number(a.duration || 0) - expectedDuration)
        - Math.abs(Number(b.duration || 0) - expectedDuration))[0];
      if (!page || !page.cid) throw Object.assign(new Error('B站视频没有可用分 P'), { status: 404 });
      if (expectedDuration && page.duration && Math.abs(Number(page.duration) - expectedDuration) > Math.max(8, expectedDuration * 0.12)) {
        throw Object.assign(new Error('B站视频时长与原曲不符，已跳过'), { status: 404 });
      }

      const playUrl = API + '/x/player/playurl?' + new URLSearchParams({ fnval: '80', qn: '127', bvid: video.bvid, cid: String(page.cid) });
      const play = await apiJson(playUrl, cookie, fetchImpl);
      const data = play.data || {};
      const duration = Number(data.timelength || 0) / 1000;
      if (expectedDuration && duration && duration < expectedDuration * 0.88) throw Object.assign(new Error('B站返回音频时长不足，已跳过'), { status: 404 });
      const candidates = (data.dash && data.dash.audio || []).filter(item => Number(item.bandwidth || 0) >= minBitrate && /^https?:\/\//i.test(String(item.baseUrl || item.base_url || '')))
        .sort((a, b) => Number(b.bandwidth || 0) - Number(a.bandwidth || 0));
      if (!candidates.length) throw Object.assign(new Error('B站没有达到请求档位的 DASH 音轨'), { status: 404 });

      const id = randomBytes(24).toString('base64url');
      for (const [key, entry] of links) if (entry.expiresAt <= Date.now()) links.delete(key);
      links.set(id, { url: candidates[0].baseUrl || candidates[0].base_url, cookie, expiresAt: Date.now() + LINK_TTL_MS });
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify({ url: 'http://' + server.address().address + ':' + server.address().port + '/audio/' + id,
          duration, bitrate: Number(candidates[0].bandwidth || 0) }));
      process.stdout.write(JSON.stringify({ event: 'resolved', bitrate: Number(candidates[0].bandwidth || 0), expiresInSeconds: LINK_TTL_MS / 1000 }) + '\n');
    } catch (error) {
      const status = Number(error.status) || 502;
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify({ error: status >= 500 ? 'B站音源转发失败' : error.message }));
      process.stdout.write(JSON.stringify({ event: 'resolve_error', status, message: error.message }) + '\n');
    }
  });
  return server;
}

function start() {
  const token = process.env.BILI_PROXY_TOKEN || randomBytes(32).toString('base64url');
  const host = process.env.BILI_PROXY_HOST || getLanIPv4();
  const port = Number(process.env.BILI_PROXY_PORT || 8765);
  const server = createBilibiliProxyServer({ token });
  server.listen(port, host, () => {
    // long: 令牌只用于本机解析请求，音频 URL 使用独立随机短期标识，避免把服务令牌写进播放器缓存。
    process.stdout.write(JSON.stringify({ event: 'listening', url: 'http://' + host + ':' + port, token }) + '\n');
  });
  const stop = () => server.close(() => process.exit(0));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
