import { x25519 } from '@noble/curves/ed25519.js';
import { ecb, gcm } from '@noble/ciphers/aes.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { gunzipSync, strToU8, strFromU8 } from 'fflate/browser';

// long: 始终给密码学库传字节，避开 QuickJS 没有的 TextEncoder、WebCrypto 和 Node Buffer。
export const utf8 = value => strToU8(String(value));
export const text = bytes => strFromU8(bytes);
export const concat = (...parts) => {
  const output = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.length; }
  return output;
};
const component = value => encodeURIComponent(String(value)).replace(/[!'()~]/g,
  ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, '+');
export const form = data => Object.keys(data).map(key => component(key) + '=' + component(data[key])).join('&');
export const MAX_RESPONSE = 1024 * 1024;
export const MAX_ENCRYPTED = 512 * 1024;

export function createCodec(utils) {
  const random = size => new Uint8Array(utils.crypto.randomBytes(size));
  const base64 = bytes => utils.buffer.bufToString(bytes, 'base64');
  const unbase64 = value => {
    if (typeof value !== 'string' || value.length > MAX_ENCRYPTED * 2 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
      throw new Error('XEAPI Base64 格式无效');
    }
    return new Uint8Array(utils.buffer.from(value, 'base64'));
  };
  const staticKey = new Uint8Array(utils.buffer.from('ab1d5a430f6bb04a3f01e81ddd72bd916d5ce591248ac128714806d7f8fb1b84', 'hex'));
  // long: 协议的签名密钥按原字符串 UTF-8 使用，不能误当 Base64 解码；它不是用户凭据。
  const signKey = utf8('mUHCwVNWJbunMqAHf5MImuirT6plvs6VSFW62MGHstFQxhBGdEoIhLItH3djc4+FB/OKty3+lL2rGeoFBpVe5g==');
  const mac = (key, data) => hmac(sha256, key, data);
  const signature = (timestamp, nonce) => base64(mac(signKey, utf8(String(timestamp) + nonce)));
  const decrypt = (key, input) => {
    if (!input.length || input.length % 16 || input.length > MAX_ENCRYPTED) throw new Error('XEAPI 加密响应长度无效');
    try { return ecb(key).decrypt(input); } catch (_) { throw new Error('XEAPI 响应解密失败'); }
  };
  const decodeRegistration = (result, nonce) => {
    const data = result && result.data;
    if (Number(result && result.code) !== 200 || !data || data.signature !== signature(data.timestamp, nonce)) {
      throw new Error('XEAPI 密钥响应签名校验失败');
    }
    let key;
    try { key = JSON.parse(text(decrypt(staticKey, unbase64(data.encryptedData)))); }
    catch (_) { throw new Error('XEAPI 密钥响应解密失败'); }
    if (!key || typeof key.sk !== 'string' || !key.sk || key.sk.length > 2048 ||
        !['string', 'number'].includes(typeof key.version) || !String(key.version) || String(key.version).length > 128 ||
        unbase64(key.publicKey).length !== 32) throw new Error('XEAPI 密钥响应字段无效');
    return { sk: key.sk, version: String(key.version), publicKey: key.publicKey };
  };
  const encode = (data, state) => {
    const dynamicKey = random(16), mask = random(16);
    const inner = ecb(staticKey).encrypt(utf8(JSON.stringify({ content: form(data), queryString: 'e_r=true' })));
    const xored = inner.map((byte, i) => byte ^ mask[i & 15]);
    const rotate = (mask[0] & 15) % inner.length;
    const encrypted = ecb(dynamicKey).encrypt(concat(mask, xored.slice(rotate), xored.slice(0, rotate)));
    const secret = random(32), ephemeral = x25519.getPublicKey(secret);
    const shared = x25519.getSharedSecret(secret, unbase64(state.publicKey));
    const derived = mac(mac(new Uint8Array(32), shared), concat(ephemeral, Uint8Array.of(1))).slice(0, 16);
    const iv = random(12);
    const sealed = gcm(derived, iv).encrypt(utf8(base64(dynamicKey) + '|android|' + state.sk));
    secret.fill(0); shared.fill(0); derived.fill(0); dynamicKey.fill(0);
    return {
      C: base64(encrypted).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
      S: base64(concat(ephemeral, iv, sealed)),
      R: base64(ecb(staticKey).encrypt(utf8(state.version + '|'))),
    };
  };
  const decode = value => {
    const plain = decrypt(utf8('e82ckenh8dichen8'), new Uint8Array(value));
    let output = plain;
    if (plain[0] === 0x1f && plain[1] === 0x8b) {
      if (plain.length < 18) throw new Error('XEAPI gzip 响应不完整');
      const footer = new DataView(plain.buffer, plain.byteOffset + plain.length - 8, 8);
      if (footer.getUint32(4, true) > MAX_RESPONSE) throw new Error('XEAPI 解压响应超过上限');
      // long: 固定缓冲区避免按不可信 ISIZE 分配内存；多留一字节才能识别 fflate 的截断输出。
      try { output = gunzipSync(plain, { out: new Uint8Array(MAX_RESPONSE + 1) }); }
      catch (_) { throw new Error('XEAPI gzip 解压失败'); }
      if (output.length > MAX_RESPONSE) throw new Error('XEAPI 解压响应超过上限');
      if (footer.getUint32(4, true) !== output.length || footer.getUint32(0, true) !== crc32(output)) {
        throw new Error('XEAPI gzip 完整性校验失败');
      }
    }
    if (output.length > MAX_RESPONSE) throw new Error('XEAPI 响应超过上限');
    try { return JSON.parse(text(output)); } catch (_) { throw new Error('XEAPI 响应不是有效 JSON'); }
  };
  return { random, base64, signature, decodeRegistration, encode, decode };
}

// long: fflate 同步解压不校验 gzip CRC；补齐校验，避免损坏或截断的响应被当作有效数据。
function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}
