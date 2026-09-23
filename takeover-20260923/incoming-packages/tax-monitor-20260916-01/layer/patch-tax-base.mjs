import fs from 'node:fs';
import path from 'node:path';

const root = process.env.PORTAL_ROOT || '/app';
function replaceOnce(file, needle, replacement) {
  const location = path.join(root, file), source = fs.readFileSync(location, 'utf8');
  const first = source.indexOf(needle);
  if (first < 0 || source.indexOf(needle, first + needle.length) >= 0 || source.includes('/api/tax/status'))
    throw Error(`Unexpected current portal source: ${file}`);
  fs.writeFileSync(location, source.replace(needle, replacement));
}

replaceOnce('auth/server.mjs',
  "shippingDataDir=process.env.OPS_SHIPPING_DATA_DIR}) {",
  "shippingDataDir=process.env.OPS_SHIPPING_DATA_DIR,taxDataDir=process.env.OPS_TAX_DATA_DIR}) {");

const route = `      if(path==='/tax'||path.startsWith('/tax/')||path==='/api/tax/status'){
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
`;
const anchor = "      if(path==='/users'||path==='/auth/users'||path==='/auth/audit')";
replaceOnce('auth/server.mjs', anchor, route + anchor);

const homeLink = '<a href="/shipping">包邮监控 →</a>';
replaceOnce('app/page.tsx', homeLink, homeLink + '　<a href="/tax">税率监控 →</a>');
