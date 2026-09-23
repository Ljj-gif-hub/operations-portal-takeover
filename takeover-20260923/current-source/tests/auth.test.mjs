import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { AuthStore,hashPassword,verifyPassword } from '../auth/store.mjs';
import { createGateway } from '../auth/server.mjs';

const password='Fixture-only long passphrase!';
test('password hashing and APR1 compatibility',async()=>{
 const hash=await hashPassword(password);assert(!hash.includes(password));assert(await verifyPassword(password,hash));assert(!await verifyPassword('wrong',hash));
 const legacy=spawnSync('openssl',['passwd','-apr1','-salt','fixture','-stdin'],{input:password+'\n',encoding:'utf8'}).stdout.trim();
 assert(await verifyPassword(password,legacy));assert(!await verifyPassword('wrong',legacy));assert(!await verifyPassword('bad\ninput',legacy));
});
test('session authentication, authorization, revocation and fail-closed proxy',async(t)=>{
 const dir=mkdtempSync(join(tmpdir(),'ops-auth-test-'));let now=Date.now();const store=new AuthStore(join(dir,'users.sqlite'),()=>now);
 const hash=await hashPassword(password);
 for(const [username,role] of [['admin','admin'],['staff','employee']])store.db.prepare('INSERT INTO users(username,name,hash,role,must_change) VALUES(?,?,?,?,0)').run(username,username,hash,role);
 let proxied=0;const backend=http.createServer((req,res)=>{proxied++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({status:'ok',actor:req.headers['x-ops-auth-user'],host:req.headers.host}));});
 await new Promise(r=>backend.listen(0,'127.0.0.1',r));const server=createGateway({store,origins:['http://localhost'],upstream:`http://127.0.0.1:${backend.address().port}`});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${server.address().port}`;
 t.after(()=>{server.closeAllConnections();server.close();backend.closeAllConnections();backend.close();store.db.close();rmSync(dir,{recursive:true,force:true});});
 const get=(path,cookie)=>fetch(base+path,{headers:cookie?{cookie}:{},redirect:'manual'});
 const post=(path,data,cookie,csrf,origin='http://localhost')=>fetch(base+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})},body:JSON.stringify(data),redirect:'manual'});
 async function login(username){const r=await post('/auth/login',{username,password});assert.equal(r.status,200);const cookie=r.headers.get('set-cookie').split(';')[0];assert.match(r.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);const me=await(await get('/auth/me',cookie)).json();return {cookie,csrf:me.user.csrf,actor:me.user};}
 await t.test('all private pages and APIs require authentication',async()=>{for(const path of ['/','/listing','/agents/','/users','/account','/assets/private.js','/?_rsc=1']){const r=await get(path);assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/login');}for(const path of ['/api/content-data','/api/data-status','/api/listing/connections','/auth/users','/auth/me'])assert.equal((await get(path)).status,401);assert.equal(proxied,0);assert.equal((await get('/login')).status,200);});
 await t.test('login Origin required; invalid credentials are generic',async()=>{assert.equal((await post('/auth/login',{username:'admin',password},null,null,'http://evil.test')).status,403);const a=await post('/auth/login',{username:'admin',password:'wrong'});const b=await post('/auth/login',{username:'missing',password:'wrong'});assert.equal(a.status,401);assert.deepEqual(await a.json(),await b.json());});
 const admin=await login('admin'),staff=await login('staff');
 await t.test('staff cannot read or mutate user management or publish',async()=>{for(const path of ['/users','/auth/users','/auth/audit'])assert.equal((await get(path,staff.cookie)).status,403);assert.equal((await post('/auth/users',{action:'reset',username:'admin',password},staff.cookie,staff.csrf)).status,403);for(const path of ['/api/listing/publish','/api/listing/publish/'])assert.equal((await post(path,{},staff.cookie)).status,403);assert.equal(proxied,0);});
 await t.test('CSRF validation and unapproved write routes',async()=>{assert.equal((await post('/auth/users',{},admin.cookie)).status,403);assert.equal((await post('/api/listing/preflight',{},admin.cookie,null,'http://evil.test')).status,403);assert.equal((await post('/',{},admin.cookie)).status,405);assert.equal((await post('/listing',{},admin.cookie)).status,405);});
 await t.test('gateway overwrites actor and preserves public Host for origin checks',async()=>{const r=await fetch(base+'/api/content-data',{headers:{cookie:staff.cookie,'X-Ops-Auth-User':'admin'}});const data=await r.json();assert.equal(data.actor,'staff');assert.equal(data.host,new URL(base).host);});
 await t.test('ambiguous path forms rejected before forwarding',async()=>{const initial=proxied;for(const path of ['/api%2flisting/publish','/api//listing/publish','/%61pi/listing/publish'])assert.equal((await post(path,{},staff.cookie)).status,400);assert.equal(proxied,initial);});
 await t.test('last administrator cannot be demoted',async()=>{const r=await post('/auth/users',{action:'update',username:'admin',name:'Admin',role:'employee',enabled:true,canPublish:false},admin.cookie,admin.csrf);assert.equal(r.status,400);assert.equal(store.user('admin').role,'admin');});
 await t.test('create starts without publication permission and forces password change',async()=>{assert.equal((await post('/auth/users',{action:'create',username:'newstaff',name:'New staff',role:'employee',enabled:true,canPublish:false,password},admin.cookie,admin.csrf)).status,200);const newcomer=await login('newstaff');assert.equal((await get('/api/content-data',newcomer.cookie)).status,403);assert.equal((await get('/',newcomer.cookie)).headers.get('location'),'/account');assert.equal((await post('/auth/password',{currentPassword:password,password:'Another fixture long password!'},newcomer.cookie,newcomer.csrf)).status,200);assert.equal((await get('/auth/me',newcomer.cookie)).status,401);assert.equal(store.user('newstaff').must_change,0);});
 await t.test('disabling immediately invalidates existing sessions',async()=>{assert.equal((await post('/auth/users',{action:'update',username:'staff',name:'Staff',role:'employee',enabled:false,canPublish:false},admin.cookie,admin.csrf)).status,200);assert.equal((await get('/auth/me',staff.cookie)).status,401);assert.equal((await post('/auth/login',{username:'staff',password})).status,401);});
 await t.test('reset invalidates all sessions and forces change',async()=>{const second=await login('admin');assert.equal((await post('/auth/users',{action:'reset',username:'admin',password},admin.cookie,admin.csrf)).status,200);assert.equal((await get('/auth/me',second.cookie)).status,401);assert.equal(store.user('admin').must_change,1);store.db.prepare("UPDATE users SET must_change=0 WHERE username='admin'").run();});
 await t.test('idle sessions expire and tokens not stored plaintext',async()=>{const a=await login('admin');assert(!JSON.stringify(store.db.prepare('SELECT * FROM sessions').all()).includes(a.cookie.split('=')[1]));now+=31*60000;assert.equal((await get('/auth/me',a.cookie)).status,401);});
 await t.test('logout revokes server session',async()=>{const a=await login('admin');assert.equal((await post('/auth/logout',{},a.cookie,a.csrf)).status,200);assert.equal((await get('/auth/me',a.cookie)).status,401);});
 await t.test('audit and user list contain no password material',async()=>{const a=await login('admin');const text=JSON.stringify(await(await get('/auth/users',a.cookie)).json())+JSON.stringify(store.recentAudit());assert(!text.includes(password));assert(!text.includes(hash));});
 await t.test('account brute force is throttled',async()=>{for(let n=0;n<8;n++)assert.equal((await post('/auth/login',{username:'absent',password:'wrong'})).status,401);assert.equal((await post('/auth/login',{username:'absent',password:'wrong'})).status,429);});
});
