import { createNeteaseClient } from './client.js';
// long: 发布验证器配置只注入本人登录态和音质偏好，不提供权益写入动作。
const host=globalThis.lx,client=createNeteaseClient(host);let cookie='';
host.on(host.EVENT_NAMES.showConfigView,()=>({title:'网易云播放验证',config:[{key:'cookie',type:'password',title:'Cookie',value:cookie}],onSave(values){
 try{client.configure(values.cookie);cookie=String(values.cookie||'');return {result:true}}catch(e){return {result:false,message:e.message}}
}}));
host.on(host.EVENT_NAMES.request,async payload=>{
 if(payload.source!=='wy'||payload.action!=='musicUrl')throw new Error('仅处理网易云歌曲');
 const info=payload.info||{},music=info.musicInfo||{},raw=String(music.interval||'0');
 const seconds=/^\d+:\d{2}$/.test(raw)?raw.split(':').reduce((a,b)=>a*60+Number(b),0):Number(raw);
 return (await client.resolve(String(music.songmid||music.hash||''),seconds,info.type)).url;
});
host.send(host.EVENT_NAMES.inited,{status:true,sources:{wy:{actions:['musicUrl'],qualitys:['128k','320k','flac']}}});
