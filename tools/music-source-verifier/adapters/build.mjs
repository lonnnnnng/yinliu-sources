import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// long: CI默认使用本目录锁定依赖；本机可显式指定已安装依赖，避免改变工作区的原始播放源。
const require = createRequire(process.argv[2] || new URL('package.json', import.meta.url));
const { build } = require('esbuild');
const root = new URL('./', import.meta.url);
const licenseNames = ['@noble-curves.txt','@noble-ciphers.txt','@noble-hashes.txt','fflate.txt','api-enhanced.txt'];
const footer = licenseNames.map(name => '/*! ' + name + '\n' + readFileSync(new URL('licenses/' + name, root), 'utf8').replaceAll('*/', '* /') + '\n*/').join('\n');
const output = await build({ entryPoints: [fileURLToPath(new URL('netease/index.js', root))], bundle:true,
  platform:'browser',format:'iife',target:'es2020',minify:true,write:false,
  banner:{js:'/*! 网易云验证器播放适配器 0.4.1-verifier-playback | 作者 long | AGPL-3.0 */'},footer:{js:footer} });
const script = output.outputFiles[0].text;
if (['listening/rights/gain','ac.dun.163yun.com','/api/ad/get'].some(path => script.includes(path))) throw new Error('发布适配器包含非播放路由');
writeFileSync(new URL('../app/src/main/assets/scripts/netease.js', root), script);
console.log('已构建网易只读权益与播放适配器');
