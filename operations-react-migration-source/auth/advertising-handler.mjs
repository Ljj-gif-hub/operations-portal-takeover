import fs from 'node:fs/promises';
export async function advertisingHandler(req,res,{dataDir,send}){
 const url=new URL(req.url,'http://localhost'),p=url.pathname.replace(/\/$/,'');
 if(!(p==='/advertising'||p.startsWith('/advertising/')||p.startsWith('/api/advertising/')))return false;
 if(req.method!=='GET'){send(res,405,{message:'广告监控仅允许读取。'});return true;}
 if(p.startsWith('/api/advertising/')){
  if(!dataDir){send(res,503,{message:'广告监控数据尚未接入。'});return true;}
  let file;if(p==='/api/advertising/index')file='index.json';else if(p==='/api/advertising/status')file='status.json';else if(p==='/api/advertising/day'){
   const date=url.searchParams.get('date');if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')){send(res,400,{message:'日期格式应为 YYYY-MM-DD。'});return true;}file='days/'+date+'.json';
  }else{send(res,404,{message:'不存在此接口。'});return true;}
  try{const body=JSON.parse(await fs.readFile(dataDir+'/'+file,'utf8'));send(res,200,body);}catch(e){send(res,e.code==='ENOENT'?404:503,{message:e.code==='ENOENT'?'此日期尚未采集，或已超过三个月保留期。':'数据暂不可读，请联系管理员。'});}return true;
 }
 const name=p==='/advertising'?'index.html':p.slice('/advertising/'.length);
 if(!['index.html','app.js','style.css'].includes(name)){send(res,404,{message:'不存在此页面。'});return true;}
 res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
 send(res,200,await fs.readFile(new URL('../advertising/'+name,import.meta.url)),name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8');return true;
}
