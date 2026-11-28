import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const dependencies = ['@noble/curves', '@noble/ciphers', '@noble/hashes', 'fflate'];
mkdirSync(new URL('licenses/netease/', root), { recursive: true });
const licenses = dependencies.map(name => {
  const directory = new URL('node_modules/' + name + '/', root);
  const metadata = JSON.parse(readFileSync(new URL('package.json', directory), 'utf8'));
  const license = readFileSync(new URL('LICENSE', directory), 'utf8');
  writeFileSync(new URL('licenses/netease/' + name.replaceAll('/', '-') + '.txt', root), license);
  return `/*! ${name}@${metadata.version}\n${license.replaceAll('*/', '* /')}\n*/`;
});
const reference = readFileSync(new URL('licenses/netease/api-enhanced.txt', root), 'utf8');
const banner = `/*!
 * @name 音流·网易云 XEAPI 直连
 * @description 纯 JS 128k/320k/flac；本人登录态走 XEAPI，匿名走 EAPI；遇试听自动领取广告免费听时长后重试取址
 * @version 0.4.1
 * @author long
 * @license AGPL-3.0
 * long: 协议参考 music-lib 与 api-enhanced；第三方许可完整附于文件末尾。
 */`;
const result = await build({ absWorkingDir: fileURLToPath(root), entryPoints: ['src/netease/index.js'], bundle: true,
  platform: 'browser', format: 'iife', target: 'es2020', treeShaking: true, minify: true, legalComments: 'inline',
  banner: { js: banner }, footer: { js: licenses.join('\n') + '\n/*! api-enhanced\n' + reference + '\n*/' }, write: false, metafile: true });
const output = result.outputFiles[0].contents;
// long: 构建期检查依赖图和体积，避免把 Node 内置模块或超过 URL 导入限制的文件交给用户。
if (output.length > 1024 * 1024 || Object.values(result.metafile.inputs).some(input => input.imports.some(i => i.external))) {
  throw new Error('网易源体积或外部依赖检查失败');
}
writeFileSync(new URL('sources/netease.js', root), output);
// long: 验证器在同一工作区时同步副本；独立分发源目录也能构建，不要求旁边存在 Android 工程。
const verifier = new URL('../music-source-verifier/app/src/main/assets/scripts/netease.js', root);
if (existsSync(verifier)) writeFileSync(verifier, output);
console.log(JSON.stringify({ version: '0.4.1', bytes: output.length, sha256: createHash('sha256').update(output).digest('hex') }));
