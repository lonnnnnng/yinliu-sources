import https from 'node:https';
import http from 'node:http';
import { writeFileSync } from 'node:fs';
import { createHost, payload } from '../test/host.mjs';

// long: Node 只用于开发机验证；实际音源没有 Node、服务器或第三方取址依赖，也不读取个人凭据。
const report = { checkedAt: new Date().toISOString(), mode: 'anonymous', backendRequired: false, traces: [], samples: [] };
const fetchBytes = (input, options = {}, limit = 1024 * 1024, redirects = 0) => new Promise((resolve, reject) => {
  const url = new URL(input);
  if (redirects > 3 || !['http:', 'https:'].includes(url.protocol)) { reject(new Error('Invalid redirect')); return; }
  const req = (url.protocol === 'https:' ? https : http).request(url, { method: options.method || 'GET', headers: options.headers }, res => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      fetchBytes(new URL(res.headers.location, url), options, limit, redirects + 1).then(resolve, reject);
      return;
    }
    const chunks = [];
    let length = 0;
    const finish = () => resolve({ statusCode: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) });
    res.on('data', chunk => {
      chunks.push(chunk.subarray(0, Math.max(0, limit - length)));
      length += chunk.length;
      if (length >= limit) { finish(); res.destroy(); }
    });
    res.on('end', finish);
    res.on('error', reject);
  });
  const timer = setTimeout(() => req.destroy(new Error('Request timed out')), options.timeout || 5000);
  req.on('close', () => clearTimeout(timer));
  req.on('error', reject);
  req.end(options.body);
});
const host = createHost(async request => {
  const url = new URL(request.url);
  try {
    const response = await fetchBytes(url, request.options);
    if (request.options.binary) {
      report.traces.push({ host: url.hostname, path: url.pathname, status: response.statusCode, responseBytes: response.bytes.length, binary: true });
      return { ...response, body: '', bytes: response.bytes };
    }
    let body = response.bytes.toString('utf8');
    try { body = JSON.parse(body); } catch (_) {}
    report.traces.push({ host: url.hostname, path: url.pathname, status: response.statusCode,
      upstreamStatus: body.status, errorCode: body.error_code ?? body.errcode, responseBytes: response.bytes.length,
      fields: Object.keys(body).filter(key => !/token|auth|dfid|mid/i.test(key)),
      message: body.message || body.msg || body.error,
      dataFields: body.data && typeof body.data === 'object' ? Object.keys(body.data) : undefined,
      privilege: body.privilege, urlCount: Array.isArray(body.url) ? body.url.length : undefined });
    return { ...response, body };
  } catch (error) {
    report.traces.push({ host: url.hostname, path: url.pathname, error: error.code || error.message });
    throw error;
  }
}, { deterministic: false });
try {
  const searchUrl = 'https://songsearch.kugou.com/song_search_v2?' + new URLSearchParams({
    keyword: process.argv[2] || '义勇军进行曲', page: '1', pagesize: '10', platform: 'WebFilter', format: 'json', userid: '-1', filter: '2', iscorrection: '1', privilege_filter: '0',
  });
  const search = await fetchBytes(searchUrl, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.kugou.com/' } });
  const json = JSON.parse(search.bytes.toString('utf8'));
  const songs = json.data?.lists || [];
  report.search = { status: search.statusCode, upstreamStatus: json.status, errorCode: json.error_code, resultCount: songs.length };
  if (!songs.length) throw new Error('搜索未返回样本曲目');
  const candidates = [...songs].sort((a, b) => Number(a.Privilege || 0) - Number(b.Privilege || 0));
  for (const song of candidates.slice(0, 2)) {
    const sample = { name: song.SongName || song.FileName, hash: song.FileHash, privilege: song.Privilege, quality: '128k' };
    report.samples.push(sample);
    try {
      const url = await host.request(payload('128k', { hash: song.FileHash, albumId: String(song.AlbumID || '0'), interval: String(song.Duration || '') }));
      const audio = await fetchBytes(url, { headers: { Range: 'bytes=0-4095' } }, 4096);
      const bytes = audio.bytes;
      const prefix = bytes.subarray(0, 4).toString('ascii');
      const media = prefix.startsWith('ID3') || prefix === 'fLaC' || prefix === 'OggS' ||
        bytes.subarray(4, 8).toString('ascii') === 'ftyp' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
      Object.assign(sample, { resolved: true, cdnHost: new URL(url).hostname, audioStatus: audio.statusCode,
        audioHeader: bytes.subarray(0, 16).toString('hex'), validAudioHeader: media && [200, 206].includes(audio.statusCode) });
    } catch (error) { Object.assign(sample, { resolved: false, error: error.message }); }
  }
} catch (error) { report.error = error.message; }
finally {
  host.close();
  report.passed = report.samples.some(sample => sample.validAudioHeader);
  const path = new URL('../live-verification.json', import.meta.url);
  writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
}
