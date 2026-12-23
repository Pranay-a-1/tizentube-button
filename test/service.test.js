const fs=require('fs'),vm=require('vm'),http=require('http'),net=require('net');
// Runs the real service against a fake TV: its app API, TizenTube's proxy and the tizen object.
// node test/service.test.js
const os=require('os'),path=require('path');
const src=fs.readFileSync(process.argv[2]||path.join(__dirname,'../app/service/index.js'),'utf8'); const line=/var CFG = \{[^}]*\};/; if(!line.test(src)) throw new Error('CFG not found');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ttb-')); process.on('exit',()=>fs.rmSync(tmp,{recursive:true,force:true})); let count=0;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const listen=(s,p,h)=>new Promise((r,j)=>{s.on('error',j);s.listen(p,h,()=>r(s.address().port))});
const get=(h,p,path,method='GET')=>new Promise(r=>{const q=http.request({host:h,port:p,path,method},x=>{let b='';x.on('data',d=>b+=d);x.on('end',()=>r({s:x.statusCode,b}))});q.on('error',e=>r({s:0,b:e.message}));q.end()});
const err=(n)=>Object.assign(new Error(n),{name:n});
async function run(o){
  const calls=[]; const file=path.join(tmp,'s'+(++count)+'.json'); if(o.file!==undefined) fs.writeFileSync(file,o.file); let vis=!!o.bootOpen,runs=!!(o.bootOpen||o.bootBg),odd=false; const H=o.lanOnly?'127.0.0.2':'0.0.0.0'; // 127.0.0.2 plays the LAN address
  const tv=http.createServer((q,r)=>{ if(q.method!=='GET')calls.push(q.method+' '+q.url.split('/').pop());
    if(q.method==='DELETE'){ if(!o.stuck){vis=false;runs=false;} r.writeHead(200); return r.end(); }
    if(q.method==='POST'){ r.writeHead(o.dialFail?500:201); return r.end(); }
    if(/\.clock$/.test(q.url)){ if(!o.clock||!q.url.endsWith('/'+(o.clockId||'M7ClockOv1.clock'))){ r.writeHead(404); return r.end(); } r.writeHead(200); return r.end(JSON.stringify({running:o.clock==='running'})); }
    if(q.url.startsWith('/ws/')){ r.writeHead(o.dial404?404:200); return r.end(); }
    if(odd){r.writeHead(500);return r.end('busy');} r.writeHead(200); r.end(JSON.stringify({id:'111299001912',running:runs,visible:vis&&!o.masked&&!(o.clock==='running'&&o.clockMasks)})); });
  const port=await listen(tv,0,o.lanOnly?'127.0.0.2':'127.0.0.1'); let extra;
  if(!o.lanOnly){ extra=http.createServer((q,r)=>tv.emit('request',q,r)); await listen(extra,port,'127.0.0.2'); }
  const px=net.createServer(c=>c.destroy()); const pp=await listen(px,0,'127.0.0.2'); if(o.proxyDown) await new Promise(r=>px.close(r));
  const t=http.createServer(); const sp=await listen(t,0,'127.0.0.1'); await new Promise(r=>t.close(r));
  const tizen={application:{
    getAppInfo(id){ if(o.quick==='broken') throw err('SecurityError'); const l=o.apps||[{id:'AbCdEf1234.TizenTubeStandalone'}]; if(o.quick&&l.some(a=>a.id===id)) return {id}; throw err('NotFoundError'); },
    getAppsInfo(ok,no){ calls.lists=(calls.lists||0)+1; if(o.info==='throw') throw err('SecurityError'); if(o.info==='fail') return setTimeout(()=>no(err('UnknownError')),10); if(o.info==='silent') return;
      setTimeout(()=>ok([{id:'111299001912',name:'YouTube'},{id:'YtBtnM7Srv.YouTubeButton',name:'TizenTube Button'},...(o.clockId?[{id:o.clockId,name:'Overlay Clock'}]:[]),{id:'xvvl3S1TTL.TizenTubeStarter',name:'TizenTube Starter'},...(o.apps||[{id:'AbCdEf1234.TizenTubeStandalone',name:'TizenTube'}])]),10); },
    launch(id,ok,no){ calls.push('launch '+id); if(id===(o.clockId||'M7ClockOv1.clock')){ if(o.clock==='refuse') return setTimeout(()=>no(err('NotFoundError')),5); if(o.clock==='refuse once'){ o.clock='off'; return setTimeout(()=>no(err('UnknownError')),5);} if(o.clock==='throw') throw err('SecurityError'); o.clock='running'; return setTimeout(ok,5); } if(!(o.apps||[{id:'AbCdEf1234.TizenTubeStandalone'}]).some(a=>a.id===id)) return setTimeout(()=>no(err('NotFoundError')),10); if(o.launch==='fail') return setTimeout(()=>no(err('NotFoundError')),20); if(o.launch==='throw') throw err('SecurityError'); if(o.launch==='silent') return; setTimeout(ok,20); }}};
  const code=src.replace(line,`var CFG={rest:${port},dial:${port},proxy:${pp},status:${sp},poll:50,settle:50,list:1500,warmup:300,clockDelay:100,clockRetry:100,reclose:150,appear:300,bootTime:300,file:${JSON.stringify(file)}};`);
  const req=m=>m==='os'?{uptime:()=>o.uptime||42,networkInterfaces:()=>({lo:[{family:'IPv4',internal:true,address:'127.0.0.1'}],wlan0:[{family:'IPv4',internal:false,address:'127.0.0.2'}]})}:require(m);
  const boot=()=>vm.runInNewContext(code,{require:req,tizen,setTimeout,clearTimeout,process,console}); // no module/exports/__dirname
  boot(); if(o.twice) boot();
  await wait(400); const idle=calls.length;
  if(o.rename) o.apps=[{id:'NewId00001.TizenTubeStandalone',name:'TizenTube'}]; if(o.remove){ o.apps=[]; o.dial404=1; await new Promise(r=>px.close(r)); }
  runs=true; if(o.hiddenFirst){await wait(600);vis=true;} else if(o.slowVis){await wait(200);if(runs)vis=true;} else vis=true; if(o.blip){await wait(400);odd=true;await wait(200);odd=false;} await wait(o.launch==='silent'?7800:o.info==='silent'?2600:o.stuck?700:900);
  const first=[...calls]; let second=null;
  if(o.again){ if(o.leave){vis=false;await wait(200);} runs=true; vis=true; await wait(700); second=calls.slice(first.length); }
  const st=await get('127.0.0.1',sp,'/status'), post=await get('127.0.0.1',sp,'/status','POST'), other=await get('127.0.0.1',sp,'/');
  return {file:fs.existsSync(file)?fs.readFileSync(file,'utf8'):null,idle,first,second,st,lists:calls.lists||0,safe:post.s===404&&other.s===404};
}
const C='launch M7ClockOv1.clock',L='launch AbCdEf1234.TizenTubeStandalone',D='DELETE 111299001912',gone={apps:[],dial404:1,proxyDown:1};
const OWNED='{"enabled":true,"tizenTube":"Old.TizenTubeStandalone"}';
const T=[
 ['renamed id, ready',{},[L,D]],
 ['original id',{apps:[{id:'xvvl3S1TT1.TizenTubeStandalone',name:'x'}]},['launch xvvl3S1TT1.TizenTubeStandalone',D]],
 ['found by name only',{apps:[{id:'Zz.Other',name:'TizenTube'}]},['launch Zz.Other',D]],
 ['id saved earlier, app list never answers',{apps:[{id:'Renamed001.TizenTubeStandalone'}],quick:1,info:'silent',maxLists:0,clock:'running',file:'{"tizenTube":"Renamed001.TizenTubeStandalone"}'},['launch Renamed001.TizenTubeStandalone',D]],
 ['remembered id, no second search',{quick:1,again:1,maxLists:1,clock:'running'},[L,D],[L,D]],
 ['reinstalled under a new id',{quick:1,rename:1},['launch NewId00001.TizenTubeStandalone',D]],
 ['new id, quick check broken',{quick:'broken',rename:1},[L,'launch NewId00001.TizenTubeStandalone',D]],
 ['uninstalled while running',{quick:1,remove:1},[D]],
 ['clock off at start: opened once',{clock:'off',idleOk:1},[C,L,D]],
 ['clock already running: left alone',{clock:'running'},[L,D]],
 ['clock refused once, then opened',{clock:'refuse once',idleOk:1},[C,C,L,D]],
 ['pressed twice in a row',{again:1},[L,D],[L,D]],
 ['removed after it was here: does nothing',{...gone,file:OWNED},[D]],
 ['never installed: YouTube left alone',gone,[]],
 ['CLOCK ON, never installed: YouTube left alone',{...gone,clock:'running',masked:1},[]],
 ['not listed, casting still knows it',{...gone,dial404:0},[]],
 ['not listed, proxy still up',{...gone,proxyDown:0},[]],
 ['app list throws',{info:'throw'},[]],
 ['app list fails',{info:'fail'},[]],
 ['app list never answers',{info:'silent'},[]],
 ['proxy not started',{proxyDown:1},[D]],
 ['launch refused',{launch:'fail'},[L]],
 ['launch throws',{launch:'throw'},[L]],
 ['launch never answers',{launch:'silent'},[L]],
 ['127.0.0.1 unreachable, uses LAN IP',{lanOnly:1},[L,D]],
 ['two copies running, one reacts',{twice:1},[L,D]],
 ['YouTube refuses to close: 4 tries, TizenTube opened once',{stuck:1},[L,D,D,D,D]],
 ['CLOCK ON: YouTube never reported visible',{clock:'running',masked:1},[L,D]],
 ['clock off, YouTube only started in the background: ignored',{masked:1},[]],
 ['background YouTube, then opened by hand (clock off)',{hiddenFirst:1},[L,D]],
 ['background YouTube closed before the clock opens, next press works',{clock:'off',clockMasks:1,bootBg:1,idleOk:1},[D,C,L,D]],
 ['switched off: YouTube left alone, clock still opened',{clock:'off',idleOk:1,file:'{"enabled":false}'},[C]],
 ['damaged settings file: defaults',{file:'{"enab'},[L,D]],
 ['older TizenTube without proxy, 10 min after power-on',{proxyDown:1,uptime:600},[L,D]],
 ['clock renamed by the installer',{clock:'off',clockId:'Zz9.clock',idleOk:1},['launch Zz9.clock',L,D]],
 ['CLOCK ON: pressed twice',{clock:'running',masked:1,again:1},[L,D],[L,D]],
 ['CLOCK ON: TizenTube not installed',{...gone,clock:'running',masked:1,file:OWNED},[D]],
 ['CLOCK ON: proxy not started',{clock:'running',proxyDown:1,masked:1},[D]],
 ['clock off: visible comes after running, handled once',{slowVis:1},[L,D]],
 ['YouTube in background at start: closed, TizenTube not opened, next press works',{clock:'running',bootBg:1,idleOk:1,masked:1},[D,L,D]],
 ['YouTube on screen at start: switched',{bootOpen:1,idleOk:1},[L,D,L,D]],
 ['odd API answers are not a press',{clock:'running',launch:'fail',masked:1,blip:1},[L]],
 ['left alone, then opened again (clock off)',{launch:'fail',again:1,leave:1},[L],[L]],
];
for(const k of ['refuse','throw']) T.push(['clock never opens ('+k+'), button still works',{clock:k,idleOk:1,ignoreClock:1},[L,D]]);
async function settings(){
  const out=[]; const ok=(n,c)=>out.push([c,'settings: '+n]);
  const file=path.join(tmp,'settings.json'); const port=await (async()=>{const x=http.createServer();const p=await listen(x,0,'127.0.0.1');await new Promise(r=>x.close(r));return p})();
  const code=src.replace(line,`var CFG={rest:1,dial:1,proxy:1,status:${port},poll:5000,settle:50,list:100,warmup:9999,clockDelay:9999,clockRetry:9999,reclose:150,appear:300,bootTime:300,file:${JSON.stringify(file)}};`);
  let own='127.0.0.1'; const req=m=>m==='os'?{uptime:()=>1,networkInterfaces:()=>({lo:[{family:'IPv4',internal:true,address:own}]})}:m==='http'?{...http,createServer:h=>http.createServer((q,r)=>{ if(q.headers['x-test-from']) Object.defineProperty(q.socket,'remoteAddress',{value:q.headers['x-test-from'],configurable:true}); h(q,r); })}:require(m);
  const tizen={application:{getAppInfo(){throw err('NotFoundError')},getAppsInfo(){},launch(){}}};
  vm.runInNewContext(code,{require:req,tizen,setTimeout,clearTimeout,process,console}); await wait(100);
  const post=(body,headers,method='POST')=>new Promise(r=>{const q=http.request({host:'127.0.0.1',port,path:'/settings',method,headers,agent:false},x=>{let b='';x.on('data',d=>b+=d);x.on('end',()=>r({s:x.statusCode,b}))});q.on('error',()=>r({s:0}));q.end(body)});
  const H={'X-TizenTube-Button':'1'}, off='{"enabled":false}', state=async()=>JSON.parse((await get('127.0.0.1',port,'/state')).b).enabled;
  ok('on by default',await state()===true);
  ok('refused from another device',(await post(off,{...H,'x-test-from':'192.0.2.7'})).s===403&&await state()===true);
  ok('refused without the header',(await post(off,{})).s===400&&await state()===true);
  ok('nonsense refused',(await post('{"enabled":"x"}',H)).s===400&&(await post('zz',H)).s===400&&await state()===true);
  ok('preflight from another device refused',(await post('',{'x-test-from':'192.0.2.7'},'OPTIONS')).s===403);
  ok('switched off and stored',(await post(off,H)).b==='{"enabled":false,"stored":true}'&&await state()===false&&JSON.parse(fs.readFileSync(file)).enabled===false);
  return out;
}
Promise.all(T.map(async([n,o,w,w2])=>{const r=await run(o); if(o.ignoreClock){ const k=r.first.filter(x=>x===C).length; r.first=r.first.filter(x=>x!==C); if(k<3||k>20) r.first.push('clock tries '+k); }const ok=(o.idleOk||!r.idle)&&r.safe&&r.st.s===200&&JSON.stringify(r.first)===JSON.stringify(w)&&(o.maxLists===undefined||r.lists<=o.maxLists)&&(!w2||JSON.stringify(r.second)===JSON.stringify(w2));return [ok,n,r]})).then(R=>{
 for(const [ok,n,r] of R) console.log(ok?'PASS':'FAIL',n,ok?'':JSON.stringify(r)); console.log('\nSample status:\n'+R[0][2].st.b); settings().then(X=>{ for(const [c,n] of X) console.log(c?'PASS':'FAIL',n); const all=[...R,...X]; console.log(`\n${all.filter(x=>x[0]).length} of ${all.length} passed`); process.exit(all.every(x=>x[0])?0:1); })});
