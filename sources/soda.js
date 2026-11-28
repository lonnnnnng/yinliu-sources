/*!
 * @name 音流·汽水音乐公开曲库直连
 * @description 解析汽水公开完整音轨；拒绝会员试听、短片段和加密流
 * @version 0.1.0
 * @author long
 * @license AGPL-3.0
 *
 * long: 搜索与 SEO 播放信息参考 guohuiyuan/music-lib（AGPL-3.0）；此版本只走免签名公开路径。
 */
(() => {
  'use strict';

  const { EVENT_NAMES, on, send, request, utils } = globalThis.lx;
  const SOURCE_IDS = ['kg', 'kw', 'wy', 'tx', 'mg'];
  const PC_SEARCH = 'https://api.qishui.com/luna/pc/search/track';
  const ANDROID_SEARCH = 'https://api.qishui.com/luna/search/track';
  const SEO_TRACK = 'https://beta-luna.douyin.com/luna/h5/seo_track';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
  const ANDROID_UA = 'com.luna.music/100198030 (Linux; U; Android 15; zh_CN_#Hans; ABR-AL80; Build/V417IR;tt-ok/3.12.13.19)';
  const QUALITY = { '128k': 128, '320k': 320, flac: 1000 };

  const text = value => value == null ? '' : String(value).trim();
  const query = params => Object.keys(params).map(key => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]))).join('&');
  const normalize = value => text(value).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').toLowerCase()
    .normalize('NFKC').replace(/[\s,，、\/|·.。()（）'"“”\-—_《》【】\[\]]/g, '');
  const number = value => {
    const result = Number(value);
    return Number.isFinite(result) && result > 0 ? result : 0;
  };
  const seconds = value => {
    const duration = number(value);
    return duration > 10000 ? duration / 1000 : duration;
  };
  const randomUuid = () => {
    const hex = Array.from(utils.crypto.randomBytes(16), value => value.toString(16).padStart(2, '0')).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-4' + hex.slice(13, 16)
      + '-' + ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16) + hex.slice(18, 20)
      + '-' + hex.slice(20);
  };
  const randomNumericId = () => Array.from(utils.crypto.randomBytes(16), value => String(value % 10)).join('');

  const get = (url, userAgent = UA, timeout = 8000) => new Promise((resolve, reject) => request(url, {
    method: 'GET', timeout,
    headers: { 'User-Agent': userAgent, Accept: 'application/json', Referer: 'https://www.qishui.com/' },
  }, (error, response) => {
    if (error || !response) { reject(new Error('汽水公开接口请求失败')); return; }
    if (response.statusCode < 200 || response.statusCode >= 300) { reject(new Error('汽水公开接口 HTTP ' + response.statusCode)); return; }
    try {
      const body = typeof response.body === 'string' ? JSON.parse(response.body) : response.body;
      if (!body || typeof body !== 'object') throw new Error('empty body');
      resolve(body);
    } catch (_) { reject(new Error('汽水公开接口返回空响应或格式无法识别')); }
  }));

  const groupsToTracks = body => (body.result_groups || body.data && body.data.result_groups || [])
    .flatMap(group => group && Array.isArray(group.data) ? group.data : [])
    .map(item => item && item.entity && item.entity.track)
    .filter(track => track && text(track.id));

  const androidSearchUrl = keyword => {
    const timestamp = String(Date.now());
    const params = {
      device_platform: 'android', os: 'android', ssmix: 'a', cdid: randomUuid(),
      channel: 'xiaomi_8478_64', aid: '386088', app_name: 'luna',
      version_code: '100198030', version_name: '19.8.0', manifest_version_code: '100198030',
      update_version_code: '100198030', resolution: '1080*1920', dpi: '480',
      device_type: 'ABR-AL80', device_brand: 'HUAWEI', language: 'zh', os_api: '35',
      os_version: '15', ac: 'wifi', device_model: 'ABR-AL80', save_power: '0', font_size: '1.00',
      luna_first_launch_apk_type: 'normal_apk', diversion_channel_name: 'xiaomi_8478_64', is_car_play: '0',
      battery: '0.99', network_speed: '10156', hybrid_version_code: '100198030', tz_name: 'Asia/Shanghai',
      tz_offset: '28800', luna_register_time: String(Math.floor(Date.now() / 1000)),
      diversion_category_level_two: 'Xiaomi商店-自然', package: 'com.luna.music', charge: '0',
      luna_apk_type: 'normal_apk', output_device_type: 'Phone', volume: '1.00', brightness: '0.08',
      need_personal_recommend: '0', is_teen_mode: '0', sim_region: 'cn',
      diversion_category_level_one: '厂商商店-自然', android_device_type: 'default',
      iid: randomNumericId(), device_id: randomNumericId(), _rticket: timestamp,
      q: keyword, cursor: '0', count: '20',
    };
    return ANDROID_SEARCH + '?' + query(params);
  };

  const searchTracks = async keyword => {
    const searchId = randomUuid();
    const pcUrl = PC_SEARCH + '?' + query({
      q: keyword, cursor: 0, count: 20, search_id: searchId, search_method: 'input',
      debug_params: '', from_search_id: '', search_scene: '', aid: 386088,
      device_platform: 'web', channel: 'pc_web',
    });
    let pcFailure = '';
    try {
      const response = await get(pcUrl);
      if (Number(response.status_code || 0) !== 0) throw new Error('search status ' + response.status_code);
      const tracks = groupsToTracks(response);
      if (tracks.length) return tracks;
      pcFailure = '汽水 PC 公开搜索未返回歌曲';
    } catch (error) { pcFailure = error.message; }

    try {
      const response = await get(androidSearchUrl(keyword), ANDROID_UA);
      if (Number(response.status_code || 0) !== 0) throw new Error('search status ' + response.status_code);
      const tracks = groupsToTracks(response);
      if (tracks.length) return tracks;
    } catch (_) {}
    throw new Error(pcFailure || '汽水音乐公开搜索未返回歌曲');
  };

  const artistNames = track => (track.artists || []).map(artist => text(artist && artist.name)).filter(Boolean);
  const matchTrack = (tracks, music) => {
    const wantedName = normalize(music.name);
    const wantedArtists = text(music.singer).split(/[、,，/|]+/).map(normalize).filter(Boolean);
    const wantedDuration = seconds(music.interval || music.duration || music.durationMs);
    return tracks.map(track => ({ track, duration: seconds(track.duration) }))
      .filter(({ track, duration }) => {
        if (normalize(track.name) !== wantedName) return false;
        const artists = artistNames(track).map(normalize);
        if (wantedArtists.length && !wantedArtists.some(artist => artists.some(name => name === artist || name.includes(artist) || artist.includes(name)))) return false;
        return !wantedDuration || !duration || Math.abs(duration - wantedDuration) <= Math.max(8, wantedDuration * 0.12);
      })
      .sort((a, b) => Math.abs(a.duration - wantedDuration) - Math.abs(b.duration - wantedDuration))[0]?.track;
  };

  const qualityVip = (track, requested) => {
    const label = track.label_info || {};
    if (label.only_vip_playable === true) return true;
    const aliases = requested === 'flac' ? ['lossless', 'hires', 'flac'] : requested === '320k' ? ['high', '320k'] : ['higher', '128k'];
    const vipQualities = label.quality_only_vip_can_play || [];
    if (vipQualities.some(value => aliases.includes(text(value).toLowerCase()))) return true;
    const policies = label.quality_map || {};
    return Object.keys(policies).some(key => aliases.includes(key.toLowerCase())
      && policies[key] && policies[key].play_detail && policies[key].play_detail.need_vip === true);
  };

  const normalizeBitrate = value => {
    const bitrate = number(value);
    return bitrate > 10000 ? bitrate / 1000 : bitrate;
  };
  const streamBitrate = stream => {
    const direct = normalizeBitrate(stream.bitrate || stream.Bitrate || stream.br || stream.BR);
    if (direct) return direct;
    const size = number(stream.size || stream.Size || stream.file_size || stream.FileSize);
    const duration = seconds(stream.duration || stream.Duration);
    return size && duration ? (size * 8 / duration / 1000) : 0;
  };
  const streamQuality = stream => text(stream.quality || stream.Quality || stream.definition || stream.Definition).toLowerCase();
  const streamFormat = (stream, url) => text(stream.format || stream.Format || stream.vtype || stream.VType
    || (url.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i) || [])[1]).toLowerCase().replace(/^\./, '');
  const streamDuration = stream => seconds(stream.duration || stream.Duration || stream.video_duration);
  const streamUrl = stream => text(stream.main_play_url || stream.MainPlayUrl || stream.MainPlayURL || stream.main_url
    || stream.MainUrl || stream.url || stream.URL || stream.play_url || stream.PlayURL
    || stream.backup_play_url || stream.BackupPlayUrl || stream.backup_url || stream.BackupUrl);

  const collectVideoModel = (value, inheritedAuth = '', inheritedDuration = 0, result = []) => {
    if (typeof value === 'string') {
      const raw = text(value);
      if (!raw) return result;
      try { return collectVideoModel(JSON.parse(raw), inheritedAuth, inheritedDuration, result); } catch (_) { return result; }
    }
    if (Array.isArray(value)) {
      value.forEach(item => collectVideoModel(item, inheritedAuth, inheritedDuration, result));
      return result;
    }
    if (!value || typeof value !== 'object') return result;
    const authBox = value.encrypt_info || value.EncryptInfo || value.encryptInfo || {};
    const auth = text(value.play_auth || value.PlayAuth || authBox.spade_a || authBox.SpadeA || inheritedAuth);
    const duration = streamDuration(value) || inheritedDuration;
    const url = streamUrl(value);
    if (url) result.push({ ...value, play_auth: auth, duration: duration || streamDuration(value) });
    Object.keys(value).forEach(key => collectVideoModel(value[key], auth, duration, result));
    return result;
  };

  const isHttpsUrl = value => /^https:\/\//i.test(text(value)) && text(value).length <= 4096;
  // long: 只访问汽水公开详情域名，避免响应把播放信息 URL 指向任意站点。
  const allowedPlayerInfoUrl = value => /^https:\/\/(?:[a-z0-9-]+\.)*(?:qishui\.com|douyin\.com)(?=[:/?#]|$)/i.test(text(value));

  const fullDurationOf = (music, track) => [music.interval, music.duration, music.durationMs, track.duration]
    .map(seconds).find(value => value > 0) || 0;
  const isPreview = (stream, fullDuration) => {
    const duration = streamDuration(stream);
    return !duration || !fullDuration || duration + 5 < fullDuration;
  };
  const qualityMatches = (stream, requested, url) => {
    const bitrate = streamBitrate(stream);
    const quality = streamQuality(stream);
    const format = streamFormat(stream, url);
    if (requested === 'flac') return format === 'flac' && (!bitrate || bitrate >= 600 || /lossless|hires|flac/.test(quality));
    const minimum = requested === '320k' ? 300 : 112;
    return bitrate >= minimum || (requested === '128k' && /higher|high|lossless|hires/.test(quality))
      || (requested === '320k' && /high|320|lossless|hires/.test(quality));
  };

  const choosePublicStream = (streams, requested, fullDuration) => {
    const usable = streams.map(stream => {
      const url = streamUrl(stream);
      return { stream, url };
    }).filter(({ stream, url }) => isHttpsUrl(url) && !text(stream.play_auth || stream.PlayAuth)
      && !isPreview(stream, fullDuration) && qualityMatches(stream, requested, url));
    usable.sort((a, b) => streamBitrate(b.stream) - streamBitrate(a.stream));
    return usable[0] && usable[0].url;
  };

  const fetchTrack = async trackId => {
    const detailUrl = SEO_TRACK + '?' + query({ track_id: trackId, device_platform: 'web' });
    const detail = await get(detailUrl);
    if (Number(detail.status_code || 0) !== 0) throw new Error('汽水曲目详情暂不可用');
    const track = detail.seo_track && detail.seo_track.track || detail.track || detail.track_info || {};
    if (!text(track.id)) throw new Error('汽水曲目详情缺少 ID');
    return { detail, track };
  };

  send(EVENT_NAMES.inited, { status: true, sources: Object.fromEntries(SOURCE_IDS.map(id => [id, {
    actions: ['musicUrl'], qualitys: Object.keys(QUALITY),
  }])) });

  on(EVENT_NAMES.request, async payload => {
    if (!payload || !SOURCE_IDS.includes(payload.source) || payload.action !== 'musicUrl') throw new Error('汽水音乐源仅解析音流曲目');
    const music = payload.info && payload.info.musicInfo || {};
    const quality = text(payload.info.type);
    if (!Object.prototype.hasOwnProperty.call(QUALITY, quality)) throw new Error('汽水音乐不支持请求的音质');
    if (!text(music.name)) throw new Error('缺少歌曲名，无法搜索汽水音乐');

    const candidates = await searchTracks([text(music.name), text(music.singer)].filter(Boolean).join(' '));
    const song = matchTrack(candidates, music);
    if (!song) throw new Error('汽水公开曲库未找到标题、歌手和时长匹配的歌曲');
    if (qualityVip(song, quality)) throw new Error('汽水该歌曲或音质需要 VIP；纯 JS 源不会请求会员签名流');

    const { detail, track } = await fetchTrack(text(song.id));
    if (qualityVip(track, quality)) throw new Error('汽水该歌曲或音质需要 VIP；纯 JS 源不会请求会员签名流');
    const duration = fullDurationOf(music, track);
    if (!duration) throw new Error('汽水曲目没有完整时长，无法安全排除试听片段');
    const player = detail.track_player || {};
    let streams = collectVideoModel(player.video_model);
    if ((!streams.length || streams.every(item => isPreview(item, duration))) && text(player.url_player_info)) {
      if (!allowedPlayerInfoUrl(player.url_player_info)) throw new Error('汽水播放器信息地址不在允许的公开域名内');
      const response = await get(player.url_player_info);
      const items = response.Result && response.Result.Data && response.Result.Data.PlayInfoList;
      if (Array.isArray(items)) streams = streams.concat(items);
    }
    const url = choosePublicStream(streams, quality, duration);
    if (!url) throw new Error('汽水公开接口没有返回匹配音质的完整明文音轨');
    return url;
  });
})();
