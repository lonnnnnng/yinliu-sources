import { generateKeyPairSync, createPublicKey, createPrivateKey, diffieHellman, createCipheriv, createDecipheriv, createHmac } from 'node:crypto';
import { gzipSync } from 'node:zlib';

// long: 使用 Node/OpenSSL 独立实现测试服务端；生产算法出错时不能靠自加自解蒙混通过。
const STATIC = Buffer.from('ab1d5a430f6bb04a3f01e81ddd72bd916d5ce591248ac128714806d7f8fb1b84', 'hex');
const SIGN = 'mUHCwVNWJbunMqAHf5MImuirT6plvs6VSFW62MGHstFQxhBGdEoIhLItH3djc4+FB/OKty3+lL2rGeoFBpVe5g==';
export const encrypt = (key, plain) => { const c = createCipheriv('aes-' + key.length * 8 + '-ecb', key, null); return Buffer.concat([c.update(plain), c.final()]); };
const decrypt = (key, wire) => { const c = createDecipheriv('aes-' + key.length * 8 + '-ecb', key, null); return Buffer.concat([c.update(wire), c.final()]); };
const mac = (key, value) => createHmac('sha256', key).update(value).digest();
export const signature = (timestamp, nonce) => mac(SIGN, String(timestamp) + nonce).toString('base64');
export const responseBytes = (data, gzip = true) => {
  const plain = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
  return encrypt(Buffer.from('e82ckenh8dichen8'), gzip ? gzipSync(plain, { mtime: 0 }) : plain);
};
export const song = (extra = {}) => ({ code: 200, data: [{ id: 16593584, code: 200, url: 'https://fixture.music.126.net/full.mp3',
  time: 230533, br: 128000, type: 'mp3', level: 'standard', freeTrialInfo: null, ...extra }] });
export function referenceServer() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  const state = { sk: 'fixture-secret', version: 'fixture-v1', publicKey: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64') };
  return {
    state,
    register(form) {
      if (form.signature !== signature(form.timestamp, form.nonce)) throw new Error('registration signature mismatch');
      return { code: 200, data: { timestamp: form.timestamp, signature: signature(form.timestamp, form.nonce),
        encryptedData: encrypt(STATIC, Buffer.from(JSON.stringify(state))).toString('base64') } };
    },
    decode(form) {
      const bytes = Buffer.from(form.S, 'base64'), ephemeral = bytes.subarray(0, 32);
      const publicKey = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), ephemeral]), type: 'spki', format: 'der' });
      const shared = diffieHellman({ privateKey, publicKey });
      const derived = mac(mac(Buffer.alloc(32), shared), Buffer.concat([ephemeral, Buffer.from([1])])).subarray(0, 16);
      const gcm = createDecipheriv('aes-128-gcm', derived, bytes.subarray(32, 44));
      gcm.setAuthTag(bytes.subarray(-16));
      const [dynamic, os, sk] = Buffer.concat([gcm.update(bytes.subarray(44, -16)), gcm.final()]).toString().split('|');
      if (os !== 'android' || sk !== state.sk) throw new Error('S mismatch');
      if (decrypt(STATIC, Buffer.from(form.R, 'base64')).toString() !== state.version + '|') throw new Error('R mismatch');
      const masked = decrypt(Buffer.from(dynamic, 'base64'), Buffer.from(form.C, 'base64url'));
      const mask = masked.subarray(0, 16), rotated = masked.subarray(16), shift = (mask[0] & 15) % rotated.length;
      const restored = shift ? Buffer.concat([rotated.subarray(-shift), rotated.subarray(0, -shift)]) : rotated;
      return JSON.parse(decrypt(STATIC, Buffer.from(restored.map((b, i) => b ^ mask[i & 15]))));
    },
    encode(data) {
      const random = n => Buffer.alloc(n, 0x12), dynamic = random(16), mask = random(16);
      const inner = encrypt(STATIC, Buffer.from(JSON.stringify({ content: new URLSearchParams(data).toString(), queryString: 'e_r=true' })));
      const xored = inner.map((b, i) => b ^ mask[i & 15]), rotate = (mask[0] & 15) % xored.length;
      const c = encrypt(dynamic, Buffer.concat([mask, xored.subarray(rotate), xored.subarray(0, rotate)]));
      const secret = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), random(32)]), type: 'pkcs8', format: 'der' });
      const ephemeral = createPublicKey(secret).export({ type: 'spki', format: 'der' }).subarray(-32);
      const shared = diffieHellman({ privateKey: secret, publicKey });
      const derived = mac(mac(Buffer.alloc(32), shared), Buffer.concat([ephemeral, Buffer.from([1])])).subarray(0, 16), iv = random(12);
      const gcm = createCipheriv('aes-128-gcm', derived, iv);
      const sealed = Buffer.concat([gcm.update(dynamic.toString('base64') + '|android|' + state.sk), gcm.final(), gcm.getAuthTag()]);
      return { C: c.toString('base64url'), S: Buffer.concat([ephemeral, iv, sealed]).toString('base64'), R: encrypt(STATIC, Buffer.from(state.version + '|')).toString('base64') };
    },
  };
}
