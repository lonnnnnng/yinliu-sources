import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

// long: 把同一份生产逻辑装入离线测试源，在手机现有音流 QuickJS 中执行；所有 HTTP 均为手机内固定响应。
const source = readFileSync(new URL('../sources/kugou-concept.js', import.meta.url), 'utf8')
  .replace('= globalThis.lx;', '= probeLx;').replaceAll('Date.now()', 'probeNow()');
const output = new URL('../test/fixtures/kugou-autoclaim-quickjs-probe.js', import.meta.url);
mkdirSync(new URL('../test/fixtures/', import.meta.url), { recursive: true });
writeFileSync(output, `/*!
 * @name 酷狗自动补领离线验收
 * @description 仅用模拟账号及响应测试QuickJS，不请求网络，不领取真实权益
 * @version 0.2.0
 * @author long
 */
(() => {
  'use strict';
  const realLx=globalThis.lx;
  const passed=[];
  const audio='https://fixture.invalid/full.mp3';
  const cookie='token=fixture-secret;userid=123;KUGOU_API_MID=456;dfid=fixture-dfid';
  let clock=Date.parse('2026-11-27T04:00:00Z');
  const probeNow=()=>clock;
  const day=(offset=0)=>new Date(clock+8*3600000+offset*86400000).toISOString().slice(0,10);
  const assert=(condition,name)=>{if(!condition)throw new Error(name);};
  const parseQuery=url=>{
    const result={};for(const pair of (url.split('?')[1]||'').split('&')){const at=pair.indexOf('=');if(at>=0)result[decodeURIComponent(pair.slice(0,at))]=decodeURIComponent(pair.slice(at+1));}return result;
  };
  const loadSource=probeLx=>{
${source}
  };
  async function scenario(name,{covered=0,quota=31,code=0,unconfirmed=false,hang=false,off=false,invalid=false,crossDay=false}={}) {
    delete globalThis.__yinliu_kugou_device_cache__;
    delete globalThis.__yinliu_kugou_vip_state__;
    clock=crossDay?Date.parse('2026-12-31T15:59:00Z'):Date.parse('2026-11-27T04:00:00Z');
    const days=new Set(Array.from({length:covered},(_,i)=>day(i))),handlers={},calls=[];
    const mock={EVENT_NAMES:realLx.EVENT_NAMES,utils:realLx.utils,on:(event,fn)=>{handlers[event]=fn;return Promise.resolve();},send:()=>Promise.resolve(),
      request:(url,options,callback)=>{
        const path=url.split('?')[0].replace('https://gateway.kugou.com','');calls.push({path,method:options.method});
        let body;
        if(path==='/youth/v1/activity/get_month_vip_record'){
          body=invalid?{status:0,error_code:20028}:{status:1,error_code:0,data:{list:[...days].map(value=>({day:value,receive_vip:1})),
            future_duration:{download_duration:quota,download_receive_day:Array.from({length:32},(_,i)=>day(i)).find(value=>!days.has(value))}}};
        }else if(path==='/youth/v1/recharge/receive_vip_listen_song'){
          if(hang)return ()=>{};
          if(!code&&!unconfirmed)days.add(parseQuery(url).receive_day);
          body={status:code?0:1,error_code:code};
        }else if(path==='/v5/url')body={status:1,url:audio,bitRate:128000,timeLength:240};
        else throw new Error('意外请求路由');
        callback(null,{statusCode:200,headers:{},body},body);return ()=>{};
      }};
    loadSource(mock);
    const view=handlers[realLx.EVENT_NAMES.showConfigView]();
    assert(view.onSave({cookie,autoClaim:off?'关闭':'开启'}).result,'配置失败');
    assert(calls.length===0,'导入或恢复配置不应请求网络');
    const request=()=>handlers[realLx.EVENT_NAMES.request]({source:'kg',action:'musicUrl',info:{type:'128k',musicInfo:{hash:'1'.repeat(32),interval:240}}});
    assert(await request()===audio,'补领影响了播放结果');
    const claims=()=>calls.filter(c=>c.method==='POST').length;
    const state=()=>globalThis.__yinliu_kugou_vip_state__;
    if(off){assert(claims()===0&&!state(),'关闭时仍补领');}
    else if(crossDay){assert(claims()===0,'已有七天仍领取');clock=Date.parse('2026-12-31T16:01:00Z');await request();assert(claims()===1&&days.has('2027-01-07'),'跨年日期错误');}
    else if(covered>=7){assert(claims()===0&&state().outcome==='covered','七天覆盖检查失败');}
    else if(quota===0){assert(claims()===0&&state().outcome==='quota-exhausted','零额度仍领取');}
    else if(invalid){assert(claims()===0&&state().outcome==='deferred','错误日历仍领取');}
    else if(code){assert(claims()===1&&state().confirmedDays===0,'业务失败伪报到账');}
    else if(unconfirmed){assert(claims()===1&&state().outcome==='unconfirmed','没有到账仍继续领取');}
    else if(hang){assert(claims()===1&&state().outcome==='deferred','超时影响播放');await request();assert(claims()===1,'超时重复领取');}
    else {assert(claims()===3&&state().confirmedDays===3,'未按上限补三天');await request();assert(claims()===3,'会话内重复领取');}
    passed.push(name);
  }
  (async()=>{
    await scenario('缺额补三天与去重');
    await scenario('七天覆盖跳过',{covered:7});
    await scenario('关闭补领',{off:true});
    await scenario('零额度停止',{quota:0});
    await scenario('304000停止',{code:304000});
    await scenario('131001不计到账',{code:131001});
    await scenario('日历无新增停止',{unconfirmed:true});
    await scenario('错误日历继续播放',{invalid:true});
    await scenario('北京时间跨年',{covered:7,crossDay:true});
    await scenario('网络超时继续播放',{hang:true});
    await realLx.on(realLx.EVENT_NAMES.request,()=>{throw new Error('本源仅离线验收，请选择正式酷狗源播放');});
    await realLx.send(realLx.EVENT_NAMES.inited,{status:true,sources:{kg:{name:'补领离线验收通过',type:'music',actions:['musicUrl'],qualitys:['128k']}}});
    await realLx.send(realLx.EVENT_NAMES.updateAlert,{log:'QuickJS 自动补领离线验收：'+passed.length+'/10 通过。全部使用模拟账号和响应，没有发送真实网络请求。\\n'+passed.join('；')});
  })().catch(error=>realLx.send(realLx.EVENT_NAMES.inited,{status:false,errorMessage:'离线验收失败：'+error.message}));
})();
`);
console.log(output.pathname);
