import {advertisingHandler} from './advertising-handler.mjs';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AuthStore } from './store.mjs';

const assets = Object.fromEntries(['index.html','app.js','style.css'].map(name=>[name,readFileSync(new URL(name,import.meta.url))]));
export function createGateway({store,origins,upstream='http://127.0.0.1:3001',secure=false,release='local',shippingDataDir=process.env.OPS_SHIPPING_DATA_DIR,taxDataDir=process.env.OPS_TAX_DATA_DIR}) {
  if(!origins?.length)throw new Error('Explicit allowed origins required');
  const allowed=new Set(origins); const target=new URL(upstream); let activeAuth=0;
  function send(res,status,value,type='application/json; charset=utf-8') {res.writeHead(status,{'Content-Type':type});res.end(type.startsWith('application/json')?JSON.stringify(value):value);}
  function cookie(res,value) {res.setHeader('Set-Cookie',`ops_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value?28800:0}${secure?'; Secure':''}`);}
  const redirect=(res,path)=>{res.writeHead(303,{Location:path});res.end();};
  async function body(req) {
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw Object.assign(new Error('需要 JSON 请求。'),{status:415});
    let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>8192)throw Object.assign(new Error('请求过大。'),{status:413});chunks.push(chunk);}
    try{const result=JSON.parse(Buffer.concat(chunks));if(!result||Array.isArray(result)||typeof result!=='object')throw 0;return result;}catch{throw new Error('请求格式不正确。');}
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
    try {
      const rawPath=(req.url||'').split('?')[0];
      if(!rawPath.startsWith('/')||/[\\%\x00-\x20]/.test(rawPath)||rawPath.includes('//')||rawPath.split('/').some(p=>p==='.'||p==='..'))return send(res,400,{message:'无效路径。'});
      const path=rawPath.replace(/\/$/,'')||'/';
      if(!['GET','HEAD','POST'].includes(req.method))return send(res,405,{message:'不支持此请求方式。'});
      const raw=(req.headers.cookie||'').split(';').map(p=>p.trim()).find(p=>p.startsWith('ops_session='))?.slice(12);
      const actor=store.session(raw);
      if(req.method==='POST'&&!allowed.has(req.headers.origin))return send(res,403,{message:'请求来源不被允许，请从正式入口重新登录。'});
      if(req.method==='GET'&&path==='/api/health'){
        const health=await fetch(new URL('/api/health',target),{signal:AbortSignal.timeout(2000)});
        if(!health.ok)throw new Error('Upstream unhealthy');
        return send(res,200,{...await health.json(),authentication:'session',release});
      }
      if(req.method==='GET'&&['/auth/app.js','/auth/style.css'].includes(path))return send(res,200,assets[path.split('/').at(-1)],path.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8');
      if(req.method==='GET'&&path==='/login'){
        if(actor)return redirect(res,actor.mustChange?'/account':'/');
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
        return send(res,200,assets['index.html'],'text/html; charset=utf-8');
      }
      if(req.method==='POST'&&path==='/auth/login'){
        if(activeAuth>=4)return send(res,429,{message:'登录服务繁忙，请稍后重试。'});
        const data=await body(req);activeAuth++;
        try{
          // Nginx overwrites X-Real-IP; never trust browser-supplied forwarding chains.
          const result=await store.login(data.username,data.password,req.headers['x-real-ip']||req.socket.remoteAddress);
          store.logout(raw);cookie(res,result.raw);return send(res,200,{user:result.user});
        }finally{activeAuth--;}
      }
      if(!actor){if(path.startsWith('/api/')||path.startsWith('/auth/'))return send(res,401,{message:'请先登录。'});return redirect(res,'/login');}
      if(req.method==='GET'&&path==='/auth/me')return send(res,200,{user:actor,transportSecure:secure});
      if(req.method==='POST'&&path.startsWith('/auth/')){
        if(req.headers['x-csrf-token']!==actor.csrf)return send(res,403,{message:'登录状态已变化，请刷新页面。'});
        if(path==='/auth/logout'){store.logout(raw);store.audit(actor.username,'logout',actor.username);cookie(res,'');return send(res,200,{ok:true});}
        if(path==='/auth/password'){
          if(activeAuth>=4)return send(res,429,{message:'服务繁忙，请稍后重试。'});
          const data=await body(req);activeAuth++;
          try{await store.changePassword(actor,data.currentPassword,data.password);cookie(res,'');return send(res,200,{ok:true});}finally{activeAuth--;}
        }
      }
      if(actor.mustChange&&!['/account','/auth/me'].includes(path))return path.startsWith('/api/')||path.startsWith('/auth/')?send(res,403,{message:'首次登录请先修改密码。'}):redirect(res,'/account');
      if(await advertisingHandler(req,res,{dataDir:process.env.OPS_TACOS_DATA_DIR,send}))return;
      if(path==='/shipping'||path.startsWith('/shipping/')||path==='/api/shipping/status'){
        if(req.method!=='GET')return send(res,405,{message:'包邮监控仅允许读取。'});
        if(path==='/api/shipping/status'){
          if(!shippingDataDir)return send(res,503,{message:'包邮监控数据尚未接入。'});
          try{return send(res,200,JSON.parse(readFileSync(shippingDataDir+'/latest.json','utf8')));}
          catch{return send(res,503,{message:'包邮监控数据暂不可读，请联系管理员。'});}
        }
        const name=path==='/shipping'?'index.html':path.slice('/shipping/'.length);
        if(!['index.html','app.js','style.css'].includes(name))return send(res,404,{message:'不存在此页面。'});
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
        return send(res,200,readFileSync(new URL('../shipping/'+name,import.meta.url)),name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8');
      }
      if(path==='/tax'||path.startsWith('/tax/')||path==='/api/tax/status'){
        if(req.method!=='GET')return send(res,405,{message:'税率监控仅允许读取。'});
        if(path==='/api/tax/status'){
          if(!taxDataDir)return send(res,503,{message:'税率监控数据尚未接入。'});
          try{return send(res,200,JSON.parse(readFileSync(taxDataDir+'/latest.json','utf8')));}
          catch{return send(res,503,{message:'税率监控数据暂不可读，请联系管理员。'});}
        }
        const name=path==='/tax'?'index.html':path.slice('/tax/'.length);
        if(!['index.html','app.js','style.css'].includes(name))return send(res,404,{message:'不存在此页面。'});
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
        return send(res,200,readFileSync(new URL('../tax/'+name,import.meta.url)),name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8');
      }
      if(path==='/users'||path==='/auth/users'||path==='/auth/audit')if(actor.role!=='admin')return send(res,403,{message:'仅管理员可访问。'});
      if(req.method==='GET'&&['/account','/users'].includes(path)){
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
        return send(res,200,assets['index.html'],'text/html; charset=utf-8');
      }
      if(path==='/auth/users'){
        if(req.method==='GET')return send(res,200,{users:store.list()});
        if(req.method==='POST'){
          if(activeAuth>=4)return send(res,429,{message:'服务繁忙，请稍后重试。'});
          const data=await body(req);activeAuth++;
          try{await store.manage(actor,data);return send(res,200,{ok:true});}finally{activeAuth--;}
        }
      }
      if(req.method==='GET'&&path==='/auth/audit')return send(res,200,{events:store.recentAudit()});
      if(path.startsWith('/auth/'))return send(res,404,{message:'不存在此接口。'});
      if(req.method==='POST'&&!['/api/listing/lookup','/api/listing/preflight','/api/listing/publish'].includes(path))return send(res,405,{message:'未开放此写入接口。'});
      if(path==='/api/listing/publish'){
        if(!actor.canPublish){store.audit(actor.username,'publication_request','listing','permission_denied');return send(res,403,{message:'此账号没有商品发布权限。',effects:{write_state:'not_requested'}});}
        store.audit(actor.username,'publication_request','listing','forwarded_to_sku_approval_gate');
      }
      if(path==='/agents'||path.startsWith('/agents/'))return redirect(res,'/');
      // Preserve the public Host: the existing listing origin check uses it.
      const headers={...req.headers};
      for(const name of Object.keys(headers))if(name.startsWith('x-ops-')||['cookie','authorization','connection','upgrade','proxy-authorization'].includes(name))delete headers[name];
      headers['x-ops-auth-user']=actor.username;
      const proxy=http.request({hostname:target.hostname,port:target.port,path:req.url,method:req.method,headers},up=>{
        const out={...up.headers,'cache-control':'no-store','x-frame-options':'DENY','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
        delete out['set-cookie'];res.writeHead(up.statusCode,out);up.pipe(res);
        if(path==='/api/listing/publish')store.audit(actor.username,'publication_http_result','listing',String(up.statusCode));
      });
      proxy.setTimeout(600000,()=>proxy.destroy(new Error('timeout')));
      proxy.on('error',()=>{if(!res.headersSent)send(res,502,{message:'后台服务暂时不可用；发布结果请先核对，勿重复提交。'});else res.destroy();});
      res.on('close',()=>proxy.destroy());req.pipe(proxy);
    }catch(error){if(!res.headersSent)send(res,error.status||400,{message:error.status||!String(error.message).match(/sqlite|SQL|ENOENT|Upstream|verifier/i)?error.message:'服务暂时不可用，请联系管理员。'});else res.destroy();}
  });
  server.requestTimeout=600000;server.headersTimeout=15000;server.maxHeadersCount=60;
  return server;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  process.umask(0o077);
  const store=new AuthStore(process.env.OPS_AUTH_DB||'/data/auth/users.sqlite');
  if(!store.list().some(u=>u.role==='admin'&&u.enabled))throw new Error('No active administrator; import users before starting');
  const server=createGateway({store,origins:(process.env.OPS_AUTH_ORIGINS||'').split(',').filter(Boolean),secure:process.env.OPS_AUTH_SECURE_COOKIE==='true',release:process.env.OPS_WEB_RELEASE});
  server.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log('AUTH_GATEWAY_READY'));
  process.on('SIGTERM',()=>server.close(()=>{store.db.close();process.exit(0);}));
}
