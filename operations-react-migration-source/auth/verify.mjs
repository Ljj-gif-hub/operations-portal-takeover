// Isolated candidate smoke test. Never use this against production auth state.
import { AuthStore,hashPassword,token } from './store.mjs';
const [database,base]=process.argv.slice(2);
if(!database?.includes('/candidate-auth/')||!/^http:\/\/127\.0\.0\.1:3083$/.test(base||''))throw new Error('Candidate-only verifier');
const store=new AuthStore(database),username='release_verifier',password=token();
store.db.prepare("INSERT INTO users(username,name,hash,role,must_change) VALUES(?,?,?,'admin',0)").run(username,'Isolated release test',await hashPassword(password));
function must(condition,message){if(!condition)throw new Error(message);}
try {
 let r=await fetch(base+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:'http://192.168.0.2:8080'},body:JSON.stringify({username,password})});must(r.status===200,'Candidate login failed');const cookie=r.headers.get('set-cookie').split(';')[0];
 const get=path=>fetch(base+path,{headers:{cookie},redirect:'manual'});
 for(const path of ['/','/account','/users','/auth/users','/api/content-data','/api/listing/connections']){r=await get(path);must(r.status===200,`Candidate authenticated route failed: ${path}`);}
 const {users}=await(await get('/auth/users')).json();must(users.length===5&&users.find(u=>u.username==='chenghao')?.role==='admin','Imported users invalid');must(users.filter(u=>['wuqingxiu','chengzihao','lizicong'].includes(u.username)).every(u=>u.role==='employee'&&!u.canPublish),'Employee permissions invalid');
 r=await fetch(base+'/api/listing/publish',{method:'POST',headers:{cookie,Origin:'http://192.168.0.2:8080','Content-Type':'application/json'},body:'{}'});must(r.status===403,'Publish permission must default closed');
 console.log('AUTH_CANDIDATE_VERIFIED login=passed imported_accounts=4 private_routes=passed publication=not_requested');
} finally {store.db.prepare('DELETE FROM sessions WHERE username=?').run(username);store.db.prepare('DELETE FROM users WHERE username=?').run(username);store.db.close();}
