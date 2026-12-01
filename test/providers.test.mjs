import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createHost, payload } from './host.mjs';

const script = name => fileURLToPath(new URL('../sources/' + name + '.js', import.meta.url));
const createMiguHost = playBody => createHost(request => {
  if (new URL(request.url).pathname.endsWith('/search_all.do')) return { body: { code: '000000', songResultData: { result: [
    { songName: '义勇军进行曲', singerName: '歌手', songId: 'song-id', contentId: 'migu-content', copyrightId: 'migu-copy', albumId: 'album' },
  ] } } };
  return { body: playBody };
}, { scriptPath: script('migu') });

test('网易云纯 JS EAPI 生成合法加密表单并按实际音质返回地址', async () => {
  const host = createHost(() => ({ body: { code: 200, data: [{ url: 'https://media.netease.test/song.mp3', br: 128000, time: 240000, type: 'mp3', level: 'standard' }] } }),
    { scriptPath: script('netease') });
  assert.deepEqual(JSON.parse(JSON.stringify(host.initialized.sources.wy.qualitys)), ['128k', '320k', 'flac']);
  const url = await host.request(payload('128k', { songmid: '1234567' }, 'wy'));
  assert.equal(url, 'https://media.netease.test/song.mp3');
  const request = host.requests[0];
  assert.equal(request.url, 'https://interface3.music.163.com/eapi/song/enhance/player/url/v1');
  const encoded = request.options.form.params;
  assert.match(encoded, /^[0-9a-f]+$/);
  const decipher = createDecipheriv('aes-128-ecb', Buffer.from('e82ckenh8dichen8'), null);
  const plain = Buffer.concat([decipher.update(Buffer.from(encoded, 'hex')), decipher.final()]).toString();
  const [path, json, digest] = plain.split('-36cd479b6b5-');
  assert.equal(path, '/api/song/enhance/player/url/v1');
  assert.equal(digest, createHash('md5').update('nobody' + path + 'use' + json + 'md5forencrypt').digest('hex'));
  assert.deepEqual(JSON.parse(json).ids, [1234567]);
  assert.equal(JSON.parse(json).level, 'standard');
  assert.equal(request.options.headers.Cookie, undefined);
  assert.equal(host.logs.length, 0);
});

test('网易云拒绝降档结果、无效歌曲 ID 与服务错误', async () => {
  const low = createHost(() => ({ body: { code: 200, data: [{ url: 'https://media.netease.test/low.mp3', br: 64000, time: 240000, type: 'mp3', level: 'standard' }] } }),
    { scriptPath: script('netease') });
  await assert.rejects(low.request(payload('128k', { songmid: '123' }, 'wy')), /音质低于/);
  // long: 0.4.0 起 320k 受支持；低于 128k 仍然拒绝，降档到 128k 由源内策略决定。
  await assert.rejects(low.request(payload('320k', { songmid: '123' }, 'wy')), /低于 128k/);
  const invalid = createHost(() => { throw new Error('must not request'); }, { scriptPath: script('netease') });
  await assert.rejects(invalid.request(payload('128k', { songmid: 'abc' }, 'wy')), /ID 无效/);
  assert.equal(invalid.requests.length, 0);
});

test('QQ 音乐按 songmid 生成 vkey 文件名并只返回匹配文件', async () => {
  const host = createHost(request => {
    const body = JSON.parse(request.options.body);
    const filename = body.req_1.param.filename[0];
    return { body: { req_1: { code: 0, data: { midurlinfo: [{ filename, purl: filename + '?token=x' }] } } } };
  }, { scriptPath: script('qqmusic') });
  const url = await host.request(payload('320k', { songmid: '001Abcdef123' }, 'tx'));
  assert.equal(url, 'https://ws.stream.qqmusic.qq.com/M800001Abcdef123001Abcdef123.mp3?token=x');
  assert.equal(host.requests.length, 1);
  const body = JSON.parse(host.requests[0].options.body);
  assert.equal(body.req_1.module, 'vkey.GetVkeyServer');
  assert.equal(body.req_1.method, 'CgiGetVkey');
  assert.equal(host.requests[0].options.headers.Cookie, undefined);
});

test('QQ 音乐匿名 vkey 被拒绝时不伪造播放地址', async () => {
  const host = createHost(() => ({ body: { req_1: { code: 1000, data: { midurlinfo: [] } } } }), { scriptPath: script('qqmusic') });
  await assert.rejects(host.request(payload('128k', { songmid: '001Abcdef123' }, 'tx')), /QQ 音乐未返回可播放地址/);
});

test('QQ 音乐 320k 无权益时自动回退 128k', async () => {
  // long: 非会员请求 320k 会拿到 104003，源应回退到 128k 而不是整首失败。
  const host = createHost(data => {
    const filename = JSON.parse(data.options.body).req_1.param.filename[0];
    if (filename.startsWith('M800')) {
      return { body: { req_1: { code: 0, data: { sip: ['http://sip.test/'],
        midurlinfo: [{ filename, purl: '', result: 104003 }] } } } };
    }
    return { body: { req_1: { code: 0, data: { sip: ['http://sip.test/'],
      midurlinfo: [{ filename, purl: '/M500x.mp3?vkey=1', result: 0 }] } } } };
  }, { scriptPath: script('qqmusic') });
  const url = await host.request(payload('320k', { songmid: '001Abcdef123' }, 'tx'));
  assert.equal(url, 'http://sip.test/M500x.mp3?vkey=1');
  assert.equal(host.requests.length, 2);
  const first = JSON.parse(host.requests[0].options.body);
  const second = JSON.parse(host.requests[1].options.body);
  assert.match(first.req_1.param.filename[0], /^M800/);
  assert.match(second.req_1.param.filename[0], /^M500/);
});

test('QQ 音乐未配置 Cookie 时 uin 为 0', async () => {
  const host = createHost(data => {
    const filename = JSON.parse(data.options.body).req_1.param.filename[0];
    return { body: { req_1: { code: 0, data: { sip: ['http://sip.test/'],
      midurlinfo: [{ filename, purl: '/a.mp3?v=1', result: 0 }] } } } };
  }, { scriptPath: script('qqmusic') });
  await host.request(payload('128k', { songmid: '001Abcdef123' }, 'tx'));
  const body = JSON.parse(host.requests[0].options.body);
  assert.equal(body.comm.uin, '0');
  assert.equal(body.req_1.param.uin, '0');
});

test('酷我只请求选择的档位并校验实际码率/格式', async () => {
  const host = createHost(() => ({ body: { code: 200, data: { url: 'https://media.kuwo.test/song.mp3', bitrate: 320, format: 'mp3' } } }),
    { scriptPath: script('kuwo') });
  assert.equal(await host.request(payload('320k', { songmid: '98765' }, 'kw')), 'https://media.kuwo.test/song.mp3');
  const url = new URL(host.requests[0].url);
  assert.equal(url.hostname, 'mobi.kuwo.cn');
  assert.equal(url.searchParams.get('rid'), '98765');
  assert.equal(url.searchParams.get('br'), '320kmp3');
  const standard = createHost(() => ({ body: { data: { url: 'https://media.kuwo.test/standard.mp3', bitrate: 128, format: 'mp3' } } }),
    { scriptPath: script('kuwo') });
  assert.equal(await standard.request(payload('128k', { songmid: '98765' }, 'kw')), 'https://media.kuwo.test/standard.mp3');
  const low = createHost(() => ({ body: { data: { url: 'https://media.kuwo.test/low.mp3', bitrate: 128000, format: 'mp3' } } }),
    { scriptPath: script('kuwo') });
  await assert.rejects(low.request(payload('320k', { songmid: '98765' }, 'kw')), /码率低于/);
});

test('咪咕按版权 ID 回查 contentId，并拒绝试听与加密格式', async () => {
  const host = createMiguHost({ code: '000000', data: {
    url: 'https://freetyst.nf.migu.cn/song/标清高清/MP3_128_16_Stero/test.mp3', formatType: 'PQ',
  } });
  assert.equal(await host.request(payload('128k', { name: '义勇军进行曲', singer: '歌手', songmid: 'migu-copy', copyrightId: 'migu-copy', albumId: 'album' }, 'mg')),
    'https://freetyst.nf.migu.cn/song/标清高清/MP3_128_16_Stero/test.mp3');
  const search = new URL(host.requests[0].url);
  assert.equal(search.pathname, '/MIGUM2.0/v1.0/content/search_all.do');
  assert.equal(search.searchParams.get('text'), '义勇军进行曲');
  const query = new URL(host.requests[1].url).searchParams;
  assert.equal(query.get('contentId'), 'migu-content');
  assert.equal(query.get('copyrightId'), 'migu-copy');
  assert.equal(query.get('songId'), 'song-id');
  assert.equal(query.get('toneFlag'), 'PQ');
  assert.equal(host.requests[1].options.headers.channel, '0146832');
  const preview = createMiguHost({ code: '000000', data: { url: 'https://media.migu.test/a.mp3', formatType: 'LQ' } });
  await assert.rejects(preview.request(payload('128k', { name: '义勇军进行曲', singer: '歌手', songmid: 'migu-copy', copyrightId: 'migu-copy' }, 'mg')), /试听或加密/);
  const encrypted = createMiguHost({ code: '000000', data: { url: 'https://media.migu.test/wav_3d/file.wav', formatType: 'PQ' } });
  await assert.rejects(encrypted.request(payload('128k', { name: '义勇军进行曲', singer: '歌手', songmid: 'migu-copy', copyrightId: 'migu-copy' }, 'mg')), /需要额外解密/);
});

test('5sing 按标题和歌手匹配后只返回对应的完整音质档位', async () => {
  const host = createHost(request => {
    if (new URL(request.url).pathname.endsWith('/home/json')) return { body: { list: [
      { songId: 100, typeEname: 'yc', songName: '<em>白日梦醒</em>', singer: '周太初' },
      { songId: 101, typeEname: 'fc', songName: '白日梦醒', singer: '其他歌手' },
    ] } };
    return { body: { code: 1000, data: { lqurl: 'https://media.5sing.test/128.mp3', squrl: 'https://media.5sing.test/320.mp3', sqext: 'mp3' } } };
  }, { scriptPath: script('fivesing') });
  assert.equal(await host.request(payload('320k', { name: '白日梦醒', singer: '周太初' }, 'mg')), 'https://media.5sing.test/320.mp3');
  const play = new URL(host.requests[1].url);
  assert.equal(play.searchParams.get('songid'), '100');
  assert.equal(play.searchParams.get('songtype'), 'yc');
  const flac = createHost(request => new URL(request.url).pathname.endsWith('/home/json')
    ? { body: { list: [{ songId: 100, typeEname: 'yc', songName: '白日梦醒', singer: '周太初' }] } }
    : { body: { code: 1000, data: { squrl: 'https://media.5sing.test/song.mp3', sqext: 'mp3' } } },
  { scriptPath: script('fivesing') });
  await assert.rejects(flac.request(payload('flac', { name: '白日梦醒', singer: '周太初' }, 'mg')), /未返回 FLAC/);
});

test('Jamendo 使用纯 JS SHA-1 签名、详情取档并严格匹配歌曲', async () => {
  const host = createHost(request => new URL(request.url).pathname.endsWith('/api/search')
    ? { body: [{ id: 1538710, name: 'Love Recycle', duration: 245,
      artist: { name: 'LoveRecycle' }, download: {}, stream: { mp3: 'https://media.jamendo.test/preview.mp3' } }] }
    : { body: [{ id: 1538710, name: 'Love Recycle', duration: 245,
      artist: { name: 'LoveRecycle' }, download: { mp32: 'https://media.jamendo.test/192.mp3' } }] },
  { scriptPath: script('jamendo') });
  assert.equal(await host.request(payload('128k', { name: 'Love Recycle', singer: 'LoveRecycle', interval: '245' }, 'mg')),
    'https://media.jamendo.test/192.mp3');
  assert.equal(host.requests.length, 2);
  const request = host.requests[0];
  const url = new URL(request.url);
  assert.equal(url.searchParams.get('query'), 'Love Recycle');
  const signature = request.options.headers['x-jam-call'];
  const match = signature.match(/^\$([0-9a-f]{40})\*(.+)~$/);
  assert.ok(match);
  assert.equal(match[1], createHash('sha1').update('/api/search' + match[2]).digest('hex'));
  const detail = host.requests[1];
  assert.equal(new URL(detail.url).pathname, '/api/tracks');
  const detailMatch = detail.options.headers['x-jam-call'].match(/^\$([0-9a-f]{40})\*(.+)~$/);
  assert.equal(detailMatch[1], createHash('sha1').update('/api/tracks' + detailMatch[2]).digest('hex'));
  const wrongTrack = createHost(request => new URL(request.url).pathname.endsWith('/api/search')
    ? { body: [{ id: 2, name: 'Love Recycle', duration: 30, artist: { name: 'LoveRecycle' }, download: { mp32: 'https://media.jamendo.test/preview.mp3' } }] }
    : { body: [{ id: 2, name: 'Love Recycle', duration: 30, artist: { name: 'LoveRecycle' }, download: { mp32: 'https://media.jamendo.test/preview.mp3' } }] },
  { scriptPath: script('jamendo') });
  await assert.rejects(wrongTrack.request(payload('128k', { name: 'Love Recycle', singer: 'LoveRecycle', interval: '245' }, 'mg')), /未找到标题、歌手和时长匹配/);
});

test('千千对搜索和播放请求签名，拒绝 VIP 曲与试听回退', async () => {
  const secret = '0b50b02fd0d73a9c4c8c3a781c30845f';
  const signIsValid = url => {
    const params = Object.fromEntries(url.searchParams.entries());
    const signature = params.sign;
    delete params.sign;
    const canonical = Object.keys(params).sort().map(key => key + '=' + params[key]).join('&') + secret;
    return signature === createHash('md5').update(canonical).digest('hex');
  };
  const host = createHost(request => {
    const url = new URL(request.url);
    assert.ok(signIsValid(url));
    if (url.pathname.endsWith('/v1/search')) return { body: { state: true, errno: 22000, data: { typeTrack: [
      { TSID: 'vip', title: '晴天', artist: [{ name: '周杰伦' }], duration: 240, isVip: 1, rateFileInfo: { 128: { size: 123 } } },
      { TSID: 'free', title: '晴天', artist: [{ name: '周杰伦' }], duration: 240, isVip: 0, rateFileInfo: { 128: { size: 456, format: 'mp3' } } },
    ] } } };
    assert.equal(url.searchParams.get('TSID'), 'free');
    assert.equal(url.searchParams.get('rate'), '128');
    return { body: { state: true, errno: 22000, data: { path: 'https://media.qianqian.test/full.mp3', duration: 240 } } };
  }, { scriptPath: script('qianqian') });
  assert.equal(await host.request(payload('128k', { name: '晴天', singer: '周杰伦', interval: '240' }, 'mg')),
    'https://media.qianqian.test/full.mp3');
  assert.equal(host.requests.length, 2);
  const preview = createHost(request => new URL(request.url).pathname.endsWith('/v1/search')
    ? { body: { state: true, errno: 22000, data: { typeTrack: [
      { TSID: 'free', title: '晴天', artist: [{ name: '周杰伦' }], duration: 240, isVip: 0, rateFileInfo: { 128: { size: 456 } } },
    ] } } }
    : { body: { state: true, errno: 22000, data: { trail_audio_info: { path: 'https://media.qianqian.test/30s.mp3', duration: 30 } } } },
  { scriptPath: script('qianqian') });
  await assert.rejects(preview.request(payload('128k', { name: '晴天', singer: '周杰伦', interval: '240' }, 'mg')), /未返回完整音轨地址/);
});

test('B站脚本只调用带授权的本机转发，并返回本机音频 URL', async () => {
  const host = createHost(request => {
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers.Authorization, 'Bearer test-local-secret-token-value');
    const body = JSON.parse(request.options.body);
    assert.deepEqual(JSON.parse(JSON.stringify(body)), {
      name: 'Nightglow', singer: '蔡健雅', interval: '185', quality: '128k', cookie: '',
    });
    return { body: { url: 'http://192.168.1.2:8765/audio/random-id' } };
  }, { scriptPath: script('bilibili-local') });
  const config = await host.openConfig();
  assert.equal((await host.saveConfig(config, {
    serviceUrl: 'http://192.168.1.2:8765/', serviceToken: 'test-local-secret-token-value', cookie: '',
  })).result, true);
  assert.equal(await host.request(payload('128k', { name: 'Nightglow', singer: '蔡健雅', interval: '185' }, 'mg')),
    'http://192.168.1.2:8765/audio/random-id');
  const missing = createHost(() => { throw new Error('must not request without service config'); }, { scriptPath: script('bilibili-local') });
  await assert.rejects(missing.request(payload('128k', { name: 'Nightglow' }, 'mg')), /请先启动并配置本机/);
});

test('JOOX 按标题、歌手和时长映射，并拒绝匿名试听响应', async () => {
  const host = createHost(request => new URL(request.url).pathname.endsWith('/openjoox/v3/search')
    ? { body: { section_list: [{ item_list: [{ song: [
      { song_info: { id: 'song-id', name: 'Nightglow (完整版)', play_duration: 183, artist_list: [{ name: '茶理理子' }] } },
    ] }] }] } }
    : { body: { id: 'song-id', name: 'Nightglow (完整版)', play_duration: 30, node_is_preview: true,
      error_code: 9009002, play_url_list: ['https://media.joox.test/preview.mp3'] } },
  { scriptPath: script('joox') });
  await assert.rejects(host.request(payload('128k', { name: 'Nightglow (完整版)', singer: '茶理理子', interval: '183' }, 'mg')), /仅返回试听/);
  assert.equal(host.requests.length, 2);
  const detail = new URL(host.requests[1].url);
  assert.equal(detail.hostname, 'cache.api.joox.com');
  assert.ok(detail.searchParams.get('secret'));
  assert.equal(host.requests[0].options.headers['X-Forwarded-For'], undefined);
  assert.equal(host.requests[0].options.headers.Cookie, undefined);
});

test('汽水纯 JS 只接受公开完整 M4A，并按曲名、歌手和时长匹配', async () => {
  const host = createHost(request => {
    const url = new URL(request.url);
    if (url.pathname === '/luna/pc/search/track') return { body: { status_code: 0, result_groups: [{ data: [{ entity: { track: {
      id: 'soda-free-id', name: 'Love Recycle', duration: 245000, artists: [{ name: 'LoveRecycle' }],
      label_info: { only_vip_playable: false },
    } } }] }] } };
    if (url.pathname === '/luna/h5/seo_track') return { body: { status_code: 0,
      seo_track: { track: { id: 'soda-free-id', name: 'Love Recycle', duration: 245000, artists: [{ name: 'LoveRecycle' }],
        label_info: { only_vip_playable: false } } },
      track_player: { url_player_info: 'https://api.qishui.com/luna/player?track_id=soda-free-id' },
    } };
    if (url.pathname === '/luna/player') return { body: { Result: { Data: { PlayInfoList: [
      { MainPlayUrl: 'https://media.qishui.test/full.m4a', Duration: 245, Bitrate: 192000, Format: 'm4a', Quality: 'higher', PlayAuth: '' },
    ] } } } };
    throw new Error('unexpected Soda endpoint: ' + url.pathname);
  }, { scriptPath: script('soda') });
  assert.equal(await host.request(payload('128k', { name: 'Love Recycle', singer: 'LoveRecycle', interval: '245' }, 'mg')),
    'https://media.qishui.test/full.m4a');
  assert.equal(host.requests.length, 3);
  assert.equal(host.requests.some(request => request.options.headers.Cookie), false);
});

test('汽水匿名源拒绝会员曲、短试听和需要 PlayAuth 解密的音轨', async () => {
  const createSodaHost = (track, stream) => createHost(request => {
    const url = new URL(request.url);
    if (url.pathname === '/luna/pc/search/track') return { body: { status_code: 0,
      result_groups: [{ data: [{ entity: { track: { id: 'soda-id', name: '晴天', duration: 240000,
        artists: [{ name: '周杰伦' }], label_info: { only_vip_playable: false }, ...track } } }] }] } };
    if (url.pathname === '/luna/h5/seo_track') return { body: { status_code: 0,
      seo_track: { track: { id: 'soda-id', name: '晴天', duration: 240000, artists: [{ name: '周杰伦' }], ...track } },
      track_player: { url_player_info: 'https://api.qishui.com/luna/player?track_id=soda-id' },
    } };
    if (url.pathname === '/luna/player') return { body: { Result: { Data: { PlayInfoList: [stream] } } } };
    throw new Error('unexpected Soda endpoint: ' + url.pathname);
  }, { scriptPath: script('soda') });

  const vip = createSodaHost({ label_info: { only_vip_playable: true } },
    { MainPlayUrl: 'https://media.qishui.test/song.m4a', Duration: 240, Bitrate: 192000, Format: 'm4a' });
  await assert.rejects(vip.request(payload('128k', { name: '晴天', singer: '周杰伦', interval: '240' }, 'mg')), /需要 VIP/);

  const preview = createSodaHost({},
    { MainPlayUrl: 'https://media.qishui.test/preview.m4a', Duration: 30, Bitrate: 129000, Format: 'm4a' });
  await assert.rejects(preview.request(payload('128k', { name: '晴天', singer: '周杰伦', interval: '240' }, 'mg')), /完整明文音轨/);

  const encrypted = createSodaHost({},
    { MainPlayUrl: 'https://media.qishui.test/encrypted.m4a', Duration: 240, Bitrate: 192000, Format: 'm4a', PlayAuth: 'protected' });
  await assert.rejects(encrypted.request(payload('128k', { name: '晴天', singer: '周杰伦', interval: '240' }, 'mg')), /完整明文音轨/);
});
