import { AuthStore, hashPassword, token } from './auth/store.mjs';
const path = process.env.CANDIDATE_AUTH_DB;
if (!path || !path.endsWith('/candidate-auth/users.sqlite')) throw new Error('Isolated candidate database required');
const store = new AuthStore(path);
try {
  if (store.list().length) throw new Error('Candidate database must be empty');
  const hash = await hashPassword(token());
  store.db.prepare('INSERT INTO users(username,name,hash,role,can_publish,must_change) VALUES(?,?,?,?,0,0)').run('repair_fixture', 'Isolated fixture', hash, 'admin');
  if (!store.list().some(u => u.role === 'admin' && u.enabled)) throw new Error('Missing candidate administrator');
  console.log('CANDIDATE_AUTH_INITIALIZED');
} finally {store.db.close();}
