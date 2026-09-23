import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { spawn } from 'node:child_process';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';

const derive = promisify(scrypt);
export const digest = value => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('hex');
const equal = (a,b) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function checkPassword(password) {
  if (typeof password !== 'string' || [...password].length < 12 || Buffer.byteLength(password) > 256 || /[\r\n\0]/.test(password))
    throw new Error('密码需至少 12 个字符，最多 256 字节，不得包含换行。');
}
export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt}$${key.toString('hex')}`;
}
export async function verifyPassword(password, hash) {
  if (typeof password !== 'string' || Buffer.byteLength(password) > 256 || /[\r\n\0]/.test(password)) return false;
  if (/^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(hash)) {
    const [,salt,key] = hash.split('$');
    return equal((await derive(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024})).toString('hex'), key);
  }
  if (/^\$apr1\$[./a-zA-Z0-9]{1,8}\$[./a-zA-Z0-9]{22}$/.test(hash)) {
    // Legacy compatibility only; passwords never appear in subprocess arguments.
    const result = await new Promise((resolve,reject) => {
      const child = spawn('openssl',['passwd','-apr1','-salt',hash.split('$')[2],'-stdin'],{stdio:['pipe','pipe','ignore']});
      let output=''; const timer=setTimeout(()=>child.kill(),3000);
      child.stdout.on('data',part=>{output+=part;});
      child.on('error',reject); child.on('close',code=>{clearTimeout(timer);code===0?resolve(output.trim()):reject(new Error('Legacy verifier unavailable'));});
      child.stdin.on('error',()=>{}); child.stdin.end(password+'\n');
    });
    return equal(result,hash);
  }
  return false;
}

export class AuthStore {
  constructor(path, now=()=>Date.now()) {
    mkdirSync(dirname(path),{recursive:true,mode:0o700});
    this.db=new DatabaseSync(path); chmodSync(path,0o600); this.now=now;
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY,name TEXT NOT NULL,hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','employee')),enabled INTEGER NOT NULL DEFAULT 1,can_publish INTEGER NOT NULL DEFAULT 0,must_change INTEGER NOT NULL DEFAULT 1,version INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY,username TEXT NOT NULL,csrf TEXT NOT NULL,created INTEGER NOT NULL,touched INTEGER NOT NULL,version INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY,at INTEGER NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,result TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY,count INTEGER NOT NULL,until INTEGER NOT NULL);`);
  }
  transaction(fn) { this.db.exec('BEGIN IMMEDIATE');try {const out=fn();this.db.exec('COMMIT');return out;} catch(e){this.db.exec('ROLLBACK');throw e;} }
  audit(actor,action,target,result='ok') {this.db.prepare('INSERT INTO audit(at,actor,action,target,result) VALUES(?,?,?,?,?)').run(this.now(),actor,action,target,result);}
  user(name) {return this.db.prepare('SELECT * FROM users WHERE username=?').get(name);}
  publicUser(u) {return {username:u.username,name:u.name,role:u.role,enabled:!!u.enabled,canPublish:!!u.can_publish,mustChange:!!u.must_change};}
  list() {return this.db.prepare('SELECT * FROM users ORDER BY username').all().map(u=>this.publicUser(u));}
  recentAudit() {return this.db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 100').all();}
  session(raw) {
    if(!/^[a-f0-9]{64}$/.test(raw||''))return null;
    const s=this.db.prepare('SELECT * FROM sessions WHERE id=?').get(digest(raw));
    if(!s)return null;
    const u=this.user(s.username), now=this.now();
    if(!u?.enabled||u.version!==s.version||now-s.created>8*3600000||now-s.touched>30*60000){this.logout(raw);return null;}
    this.db.prepare('UPDATE sessions SET touched=? WHERE id=?').run(now,s.id);
    return {...this.publicUser(u),csrf:s.csrf,version:u.version};
  }
  logout(raw) {if(raw)this.db.prepare('DELETE FROM sessions WHERE id=?').run(digest(raw));}
  reserveAttempt(keys) {
    this.transaction(()=>{
      const now=this.now();this.db.prepare('DELETE FROM attempts WHERE until < ?').run(now);
      for(const [key,limit] of keys){const a=this.db.prepare('SELECT * FROM attempts WHERE key=?').get(key);if(a&&a.count>=limit)throw Object.assign(new Error('尝试过于频繁，请 15 分钟后重试。'),{status:429});}
      for(const [key] of keys)this.db.prepare('INSERT INTO attempts(key,count,until) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1').run(key,now+15*60000);
    });
  }
  async login(username,password,ip) {
    if(typeof username!=='string'||!/^[a-z][a-z0-9_]{2,31}$/.test(username))username='invalid';
    this.reserveAttempt([[`user:${digest(username)}`,8],[`ip:${digest(ip)}`,40]]);
    const u=this.user(username);
    const valid=await verifyPassword(password,u?.hash||'scrypt$00000000000000000000000000000000$'+'0'.repeat(128));
    if(!valid||!u?.enabled){this.audit('anonymous','login','account','denied');throw Object.assign(new Error('用户名或密码不正确，或账号已停用。'),{status:401});}
    const replacement=u.hash.startsWith('$apr1$')?await hashPassword(password):null;
    return this.transaction(()=>{
      const fresh=this.user(username);
      if(!fresh.enabled||fresh.version!==u.version||fresh.hash!==u.hash)throw Object.assign(new Error('账号状态已变化，请重新登录。'),{status:401});
      if(replacement)this.db.prepare('UPDATE users SET hash=? WHERE username=?').run(replacement,username);
      const raw=token(),csrf=token(),now=this.now();
      this.db.prepare('DELETE FROM sessions WHERE created < ? OR touched < ?').run(now-8*3600000,now-30*60000);
      this.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?,?)').run(digest(raw),username,csrf,now,now,u.version);
      this.db.prepare('DELETE FROM attempts WHERE key=?').run(`user:${digest(username)}`);
      this.audit(username,'login',username);
      return {raw,user:this.publicUser(fresh),csrf};
    });
  }
  async changePassword(actor,current,password) {
    checkPassword(password);this.reserveAttempt([[`password:${actor.username}`,8]]);
    if(password===current)throw new Error('新密码不能与当前密码相同。');
    const u=this.user(actor.username);
    if(!await verifyPassword(current,u.hash))throw Object.assign(new Error('当前密码不正确。'),{status:400});
    const hash=await hashPassword(password);
    this.transaction(()=>{
      if(this.user(actor.username).version!==actor.version)throw new Error('会话已失效，请重新登录。');
      this.db.prepare('UPDATE users SET hash=?,must_change=0,version=version+1 WHERE username=?').run(hash,actor.username);
      this.db.prepare('DELETE FROM sessions WHERE username=?').run(actor.username);
      this.audit(actor.username,'password_changed',actor.username);
    });
  }
  async manage(actor,input) {
    if(!['create','update','reset'].includes(input.action))throw new Error('未知操作。');
    if(!/^[a-z][a-z0-9_]{2,31}$/.test(input.username||''))throw new Error('用户名需为 3–32 位小写字母、数字或下划线，并以字母开头。');
    let hash;
    if(input.action!=='update'){checkPassword(input.password);hash=await hashPassword(input.password);}
    if(input.action!=='reset'&&(typeof input.name!=='string'||!input.name.trim()||input.name.length>60||!['admin','employee'].includes(input.role)||typeof input.enabled!=='boolean'||typeof input.canPublish!=='boolean'))throw new Error('请检查姓名、角色和权限。');
    this.transaction(()=>{
      const current=this.user(actor.username);
      if(!current?.enabled||current.role!=='admin'||current.version!==actor.version)throw Object.assign(new Error('管理员会话已失效。'),{status:403});
      const old=this.user(input.username);
      if(input.action==='create'){
        if(old)throw new Error('用户名已存在。');
        this.db.prepare('INSERT INTO users(username,name,hash,role,enabled,can_publish) VALUES(?,?,?,?,?,?)').run(input.username,input.name.trim(),hash,input.role,+input.enabled,+input.canPublish);
      }else{
        if(!old)throw new Error('用户不存在。');
        if(input.action==='update'){
          if(old.role==='admin'&&old.enabled&&(!input.enabled||input.role!=='admin')&&this.db.prepare("SELECT count(*) n FROM users WHERE role='admin' AND enabled=1").get().n<=1)throw new Error('不能停用或降级最后一名管理员。');
          this.db.prepare('UPDATE users SET name=?,role=?,enabled=?,can_publish=?,version=version+1 WHERE username=?').run(input.name.trim(),input.role,+input.enabled,+input.canPublish,input.username);
        }else this.db.prepare('UPDATE users SET hash=?,must_change=1,version=version+1 WHERE username=?').run(hash,input.username);
        this.db.prepare('DELETE FROM sessions WHERE username=?').run(input.username);
      }
      this.audit(actor.username,`user_${input.action}`,input.username, input.action==='reset'?'ok':JSON.stringify({role:input.role,enabled:input.enabled,canPublish:input.canPublish}));
    });
  }
}
