const fs=require('fs'),vm=require('vm'),http=require('http'),net=require('net');
// Runs the real service against a fake TV: its app API, TizenTube's proxy and the tizen object.
// node test/service.test.js
const os=require('os'),path=require('path');
const src=fs.readFileSync(process.argv[2]||path.join(__dirname,'../app/service/index.js'),'utf8'); const line=/var CFG = \{[^}]*\};/; if(!line.test(src)) throw new Error('CFG not found');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ttb-')); process.on('exit',()=>fs.rmSync(tmp,{recursive:true,force:true})); let count=0;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const listen=(s,p,h)=>new Promise((r,j)=>{s.on('error',j);s.listen(p,h,()=>r(s.address().port))});
// A port of its own for every server, below the range the system hands out, so tests running side by side can't meet.
let nextPort=20000+Math.floor(Math.random()*8000);
async function freePort(hosts){ for(;;){ const p=nextPort++; try{ for(const h of hosts){ const x=net.createServer(); await listen(x,p,h); await new Promise(r=>x.close(r)); } return p; }catch(e){ if(e.code!=='EADDRINUSE') throw e; } } }
const get=(h,p,path,method='GET')=>new Promise(r=>{const q=http.request({host:h,port:p,path,method},x=>{let b='';x.on('data',d=>b+=d);x.on('end',()=>r({s:x.statusCode,b}))});q.on('error',e=>r({s:0,b:e.message}));q.end()});
const err=(n)=>Object.assign(new Error(n),{name:n});
async function run(o){
  const calls=[]; const file=path.join(tmp,'s'+(++count)+'.json'); if(o.file!==undefined) fs.writeFileSync(file,o.file); let screen=o.from||'home',stubborn=o.stubborn||0,cameBack=false,answered=0; const show=()=>{vis=true;screen='youtube';};
  let vis=!!o.bootOpen,runs=!!(o.bootOpen||o.bootBg),odd=false; const H=o.lanOnly?'127.0.0.2':'0.0.0.0'; // 127.0.0.2 plays the LAN address
  const tv=http.createServer((q,r)=>{ if(q.method!=='GET')calls.push(q.method+' '+q.url.split('/').pop());
    if(q.method==='DELETE'){ if(stubborn>0) stubborn--; else if(!o.stuck){vis=false;runs=false;if(screen==='youtube')screen='home';} r.writeHead(200); return r.end(); }
    if(q.method==='POST'){ r.writeHead(o.dialFail?500:201); return r.end(); }
    if(/\.clock$/.test(q.url)){ if(!o.clock||!q.url.endsWith('/'+(o.clockId||'M7ClockOv1.clock'))){ r.writeHead(404); return r.end(); } r.writeHead(200); return r.end(JSON.stringify({running:o.clock==='running'})); }
    if(q.url.startsWith('/ws/')){ r.writeHead(o.dial404?404:200); return r.end(); }
    if(odd){r.writeHead(500);return r.end('busy');} r.writeHead(200); r.end(JSON.stringify({id:'111299001912',running:runs,visible:vis&&!o.masked&&!(o.clock==='running'&&o.clockMasks)})); });
  const port=await freePort(['127.0.0.1','127.0.0.2']); let extra;
  await listen(tv,port,o.lanOnly?'127.0.0.2':'127.0.0.1');
  if(!o.lanOnly){ extra=http.createServer((q,r)=>tv.emit('request',q,r)); await listen(extra,port,'127.0.0.2'); }
  const px=net.createServer(c=>c.destroy()); const pp=await freePort(['127.0.0.2']); await listen(px,pp,'127.0.0.2'); if(o.proxyDown) await new Promise(r=>px.close(r));
  const sp=await freePort(['0.0.0.0']);
  const tizen={application:{
    getAppInfo(id){ if(o.quick==='broken') throw err('SecurityError'); const l=o.apps||[{id:'AbCdEf1234.TizenTubeStandalone'}]; if(o.quick&&l.some(a=>a.id===id)) return {id}; throw err('NotFoundError'); },
    getAppsInfo(ok,no){ calls.lists=(calls.lists||0)+1; if(o.info==='throw') throw err('SecurityError'); if(o.info==='fail') return setTimeout(()=>no(err('UnknownError')),10); if(o.info==='silent') return;
      setTimeout(()=>ok([{id:'111299001912',name:'YouTube'},{id:'YtBtnM7Srv.YouTubeButton',name:'TizenTube Button'},...(o.clockId?[{id:o.clockId,name:'Overlay Clock'}]:[]),{id:'xvvl3S1TTL.TizenTubeStarter',name:'TizenTube Starter'},...(o.apps||[{id:'AbCdEf1234.TizenTubeStandalone',name:'TizenTube'}])]),10); },
    launch(id,ok,no){ calls.push('launch '+id); if(id===(o.clockId||'M7ClockOv1.clock')){ if(o.clock==='refuse') return setTimeout(()=>no(err('NotFoundError')),5); if(o.clock==='refuse once'){ o.clock='off'; return setTimeout(()=>no(err('UnknownError')),5);} if(o.clock==='throw') throw err('SecurityError'); o.clock='running'; return setTimeout(ok,5); } if(!(o.apps||[{id:'AbCdEf1234.TizenTubeStandalone'}]).some(a=>a.id===id)) return setTimeout(()=>no(err('NotFoundError')),10); if(o.launch==='fail') return setTimeout(()=>no(err('NotFoundError')),20); if(o.launch==='throw') throw err('SecurityError'); if(o.launch==='silent'||(o.launch==='silent once'&&!answered++)) return;
      setTimeout(()=>{ screen='tizentube'; ok();
        if(o.loadsLate) setTimeout(()=>{ if(runs) show(); },20);   // YouTube finishes loading on top, if it's still there
        if(o.comesBack&&(cameBack=(cameBack||0)+1)<=o.comesBack){ setTimeout(()=>{runs=true;show();},40); } },20); }}};
  const code=src.replace(line,`var CFG={rest:${port},dial:${port},proxy:${pp},status:${sp},poll:50,settle:50,quick:20,reask:100,giveUp:250,guard:150,launch:400,list:1500,warmup:300,clockDelay:100,clockRetry:100,reclose:150,appear:300,bootTime:300,file:${JSON.stringify(file)}};`);
  const req=m=>m==='os'?{uptime:()=>o.uptime||42,networkInterfaces:()=>({lo:[{family:'IPv4',internal:true,address:'127.0.0.1'}],wlan0:[{family:'IPv4',internal:false,address:'127.0.0.2'}]})}:require(m);
  const boot=()=>vm.runInNewContext(code,{require:req,tizen,setTimeout,clearTimeout,process,console}); // no module/exports/__dirname
  boot(); if(o.twice) boot();
  await wait(400); const idle=calls.length;
  if(o.rename) o.apps=[{id:'NewId00001.TizenTubeStandalone',name:'TizenTube'}]; if(o.remove){ o.apps=[]; o.dial404=1; await new Promise(r=>px.close(r)); }
  runs=true; if(o.hiddenFirst){await wait(600);show();} else if(o.slowVis){await wait(200);if(runs)show();} else if(!o.loadsLate) show(); if(o.blip){await wait(700);odd=true;await wait(200);odd=false;} await wait(o.info==='silent'?2600:o.longer?2000:1200);
  const first=[...calls], after=screen; let second=null;
  if(o.again){ if(o.leave){vis=false;await wait(200);} runs=true; show(); await wait(900); second=calls.slice(first.length); }
  const st=await get('127.0.0.1',sp,'/status'), post=await get('127.0.0.1',sp,'/status','POST'), other=await get('127.0.0.1',sp,'/');
  return {after,screen,file:fs.existsSync(file)?fs.readFileSync(file,'utf8'):null,idle,first,second,st,lists:calls.lists||0,safe:post.s===404&&other.s===404};
}
const C='launch M7ClockOv1.clock',L='launch AbCdEf1234.TizenTubeStandalone',D='DELETE 111299001912',gone={apps:[],dial404:1,proxyDown:1};
const OWNED='{"enabled":true,"tizenTube":"Old.TizenTubeStandalone"}';
const T=[
 ['renamed id, ready',{},[D,L]],
 ['original id',{apps:[{id:'xvvl3S1TT1.TizenTubeStandalone',name:'x'}]},[D,'launch xvvl3S1TT1.TizenTubeStandalone']],
 ['found by name only',{apps:[{id:'Zz.Other',name:'TizenTube'}]},[D,'launch Zz.Other']],
 ['id saved earlier, app list never answers',{apps:[{id:'Renamed001.TizenTubeStandalone'}],quick:1,info:'silent',maxLists:0,clock:'running',file:'{"tizenTube":"Renamed001.TizenTubeStandalone"}'},[D,'launch Renamed001.TizenTubeStandalone']],
 ['remembered id, no second search',{quick:1,again:1,maxLists:1,clock:'running'},[D,L],[D,L]],
 ['reinstalled under a new id',{quick:1,rename:1},[D,'launch NewId00001.TizenTubeStandalone']],
 ['new id, quick check broken',{quick:'broken',rename:1},[D,L,'launch NewId00001.TizenTubeStandalone']],
 ['uninstalled while running',{quick:1,remove:1},[D]],
 ['clock off at start: opened once',{clock:'off',idleOk:1},[C,D,L]],
 ['clock already running: left alone',{clock:'running'},[D,L]],
 ['clock refused once, then opened',{clock:'refuse once',idleOk:1},[C,C,D,L]],
 ['pressed twice in a row',{again:1},[D,L],[D,L]],
 ['removed after it was here: does nothing',{...gone,file:OWNED},[D]],
 ['never installed: YouTube left alone',gone,[]],
 ['CLOCK ON, never installed: YouTube left alone',{...gone,clock:'running',masked:1},[]],
 ['not listed, casting still knows it',{...gone,dial404:0},[]],
 ['not listed, proxy still up',{...gone,proxyDown:0},[]],
 ['app list throws',{info:'throw'},[]],
 ['app list fails',{info:'fail'},[]],
 ['app list never answers',{info:'silent'},[]],
 ['proxy not started',{proxyDown:1},[D]],
 ['launch refused',{launch:'fail'},[D,L]],
 ['launch throws',{launch:'throw'},[D,L]],
 ['launch never answers',{launch:'silent'},[D,L]],
 ['127.0.0.1 unreachable, uses LAN IP',{lanOnly:1},[D,L]],
 ['two copies running, one reacts',{twice:1},[D,L]],
 ['YouTube refuses to close: TizenTube opened over it, once',{stuck:1,ends:'tizentube'},[D,L]],
 ['CLOCK ON: YouTube never reported visible',{clock:'running',masked:1},[D,L]],
 ['clock off, YouTube only started in the background: ignored',{masked:1},[]],
 ['background YouTube, then opened by hand (clock off)',{hiddenFirst:1},[D,L]],
 ['background YouTube closed before the clock opens, next press works',{clock:'off',clockMasks:1,bootBg:1,idleOk:1},[D,C,D,L]],
 ['switched off: YouTube left alone, clock still opened',{clock:'off',idleOk:1,file:'{"enabled":false}'},[C]],
 ['damaged settings file: defaults',{file:'{"enab'},[D,L]],
 ['older TizenTube without proxy, 10 min after power-on',{proxyDown:1,uptime:600},[D,L]],
 ['clock renamed by the installer',{clock:'off',clockId:'Zz9.clock',idleOk:1},['launch Zz9.clock',D,L]],
 ['CLOCK ON: pressed twice',{clock:'running',masked:1,again:1},[D,L],[D,L]],
 ['CLOCK ON: TizenTube not installed',{...gone,clock:'running',masked:1,file:OWNED},[D]],
 ['CLOCK ON: proxy not started',{clock:'running',proxyDown:1,masked:1},[D]],
 ['clock off: visible comes after running, handled once',{slowVis:1},[D,L]],
 ['YouTube in background at start: closed, TizenTube not opened, next press works',{clock:'running',bootBg:1,idleOk:1,masked:1},[D,D,L]],
 ['YouTube on screen at start: switched',{bootOpen:1,idleOk:1},[D,L,D,L]],
 ['odd API answers are not a press',{clock:'running',stuck:1,masked:1,blip:1},[D,L]],
 ['would not close, then opened again (clock off)',{stuck:1,again:1,leave:1},[D,L],[D,L]],
 // What is on screen at the end. YouTube left loading comes up over TizenTube, and closing it then shows the home screen.
 ['YouTube loads slowly',{loadsLate:1,clock:'running',masked:1,ends:'tizentube'},[D,L]],
 ['YouTube loads slowly, pressed inside TizenTube',{loadsLate:1,clock:'running',masked:1,from:'tizentube',ends:'tizentube'},[D,L]],
 ['YouTube comes back over TizenTube',{comesBack:1,ends:'tizentube'},[D,L,D,L]],
 ['CLOCK ON: YouTube comes back over TizenTube',{comesBack:1,clock:'running',masked:1,ends:'tizentube'},[D,L,D,L]],
 ['CLOCK ON: YouTube keeps coming back: closed in the end, next press works',{comesBack:3,clock:'running',masked:1,quick:1,again:1,longer:1,ends:'tizentube'},[D,L,D,L,D,L,D],[D,L]],
 ['YouTube closes at the third request',{stubborn:2,ends:'tizentube'},[D,L]],
 ['CLOCK ON: TizenTube did not answer, next press works',{launch:'silent once',quick:1,clock:'running',masked:1,again:1,ends:'tizentube'},[D,L],[D,L]],
];
for(const k of ['refuse','throw']) T.push(['clock never opens ('+k+'), button still works',{clock:k,idleOk:1,ignoreClock:1},[D,L]]);
async function settings(){
  const out=[]; const ok=(n,c)=>out.push([c,'settings: '+n]);
  const file=path.join(tmp,'settings.json'); const port=await freePort(['0.0.0.0']);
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
const squash=a=>a&&a.filter((x,i)=>x!==D||a[i-1]!==D);
// A few at a time: the timings are tens of milliseconds, and a busy computer would upset them.
async function inTurn(list,atOnce,fn){ const out=[]; let i=0; await Promise.all(Array.from({length:atOnce},async()=>{ while(i<list.length){ const k=i++; out[k]=await fn(list[k]); } })); return out; }
inTurn(T,8,async([n,o,w,w2])=>{const r=await run(o); if(o.stuck||o.stubborn){ r.closes=r.first.filter(x=>x===D).length; r.first=squash(r.first); r.second=squash(r.second); if(r.closes<2||r.closes>5) r.first.push('close requests '+r.closes); }
  if(w[w.length-1]===L&&!/fail|throw|silent$/.test(o.launch||'')&&!o.ends) o.ends='tizentube'; if(o.ignoreClock){ const k=r.first.filter(x=>x===C).length; r.first=r.first.filter(x=>x!==C); if(k<3||k>20) r.first.push('clock tries '+k); }const ok=(o.idleOk||!r.idle)&&r.safe&&r.st.s===200&&JSON.stringify(r.first)===JSON.stringify(w)&&(o.maxLists===undefined||r.lists<=o.maxLists)&&(!w2||JSON.stringify(r.second)===JSON.stringify(w2))&&(!o.ends||r.screen===o.ends);return [ok,n,r]}).then(R=>{
 for(const [ok,n,r] of R) console.log(ok?'PASS':'FAIL',n,ok?'':JSON.stringify(r)); console.log('\nSample status:\n'+R[0][2].st.b); settings().then(X=>{ for(const [c,n] of X) console.log(c?'PASS':'FAIL',n); const all=[...R,...X]; console.log(`\n${all.filter(x=>x[0]).length} of ${all.length} passed`); process.exit(all.every(x=>x[0])?0:1); })});
