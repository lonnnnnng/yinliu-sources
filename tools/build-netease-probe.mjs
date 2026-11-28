import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { referenceServer, signature, responseBytes, song } from '../test/netease-reference.mjs';

// long: 只嵌入由 OpenSSL 生成的虚构账号向量，在真实 QuickJS 中核验生产 bundle，不触达平台服务器。
const root = new URL('../', import.meta.url), server = referenceServer();
const vectorData = { ids: '[16593584]', level: 'standard', encodeType: 'flac' };
const registration = server.register({ timestamp: '1000', nonce: '8888888888888888', signature: signature('1000', '8888888888888888') });
const fixtures = { state: server.state, data: vectorData, encoded: server.encode(vectorData), registration,
  plain: responseBytes(song(), false).toString('base64'), gzip: responseBytes(song()).toString('base64'),
  preview: responseBytes(song({ time: 30000, freeTrialInfo: { start: 0, end: 30 } })).toString('base64') };
const production = readFileSync(new URL('sources/netease.js', root), 'utf8').replaceAll('globalThis.lx', 'probeLx');
const contents = `import {createCodec} from './src/netease/codec.js';
const real=globalThis.lx, fixtures=${JSON.stringify(fixtures)}, passed=[];
const check=(ok,label)=>{if(!ok)throw new Error(label);passed.push(label)};
const fixedUtils={buffer:real.utils.buffer,crypto:{...real.utils.crypto,randomBytes:n=>new Uint8Array(n).fill(18)}};
const codec=createCodec(fixedUtils), wire=codec.encode(fixtures.data,fixtures.state);
check(JSON.stringify(wire)===JSON.stringify(fixtures.encoded),'X25519/GCM/ECB/HMAC/form 独立向量');
check(codec.decode(real.utils.buffer.from(fixtures.plain,'base64')).data[0].time===230533,'非压缩响应');
check(codec.decode(real.utils.buffer.from(fixtures.gzip,'base64')).data[0].time===230533,'gzip 响应');
check(typeof TextEncoder==='undefined'&&typeof crypto==='undefined','没有 WebCrypto/TextEncoder');
function load(probeLx){${production}}
(async()=>{
 let preview=false; const handlers={},calls=[];
 const fake={EVENT_NAMES:real.EVENT_NAMES,utils:fixedUtils,on:(event,fn)=>{handlers[event]=fn},send:()=>{},request:(url,options,callback)=>{
  calls.push({url,binary:options.binary});let body;
  if(url.endsWith('/api/bsr/sk/get')){if(options.headers.Cookie!=='deviceId=fixture-device')throw new Error('登记泄漏账号');body=fixtures.registration}
  else{if(!options.binary||JSON.stringify(options.form)!==JSON.stringify(fixtures.encoded))throw new Error('正式源 XEAPI 格式');body=real.utils.buffer.from(preview?fixtures.preview:fixtures.gzip,'base64')}
  callback(null,{statusCode:200,body},body);return ()=>{};
 }};
 load(fake);const config=handlers[real.EVENT_NAMES.showConfigView]();
 check(config.onSave({cookie:'MUSIC_U=fixture;deviceId=fixture-device'}).result&&calls.length===0,'导入/配置不联网');
 const payload={source:'wy',action:'musicUrl',info:{type:'128k',musicInfo:{songmid:'16593584',interval:230}}};
 check(await handlers[real.EVENT_NAMES.request](payload)==='https://fixture.music.126.net/full.mp3','正式源完整取址');
 await handlers[real.EVENT_NAMES.request](payload);check(calls.length===3,'会话密钥复用');
 preview=true;let rejected=false;try{await handlers[real.EVENT_NAMES.request](payload)}catch(e){rejected=/试听/.test(e.message)}check(rejected,'试听拒绝');
 await real.on(real.EVENT_NAMES.request,()=>{throw new Error('这是离线验收源，请使用正式网易源播放')});
 await real.send(real.EVENT_NAMES.inited,{status:true,sources:{wy:{actions:['musicUrl'],qualitys:['128k']}}});
 await real.send(real.EVENT_NAMES.updateAlert,{log:'网易 XEAPI QuickJS：'+passed.length+'/8 通过。离线模拟，无真实网络请求。\\n'+passed.join('；')});
})().catch(e=>real.send(real.EVENT_NAMES.inited,{status:false,errorMessage:'网易离线验收失败：'+e.message}));`;
const result = await build({ absWorkingDir: fileURLToPath(root), stdin: { contents, resolveDir: fileURLToPath(root) }, bundle: true,
  platform: 'browser', target: 'es2020', format: 'iife', minify: true, write: false,
  banner: { js: '/*!\n * @name 网易 XEAPI 离线验收\n * @version 0.2.0\n * @author long\n * @description 仅模拟数据，不访问网络\n */' } });
writeFileSync(new URL('test/fixtures/netease-quickjs-probe.js', root), result.outputFiles[0].contents);
const bridge = await build({ absWorkingDir: fileURLToPath(root), stdin: {
  contents: "import {createNeteaseClient} from './src/netease/client.js';globalThis.NeteasePureJS=createNeteaseClient(globalThis.lx);", resolveDir: fileURLToPath(root) },
  bundle: true, platform: 'browser', target: 'es2020', format: 'iife', minify: true, write: false });
writeFileSync(new URL('test/fixtures/netease-pure-client.js', root), bridge.outputFiles[0].contents);
console.log('已生成 QuickJS 离线探针与验证器纯 JS 热载模块');
