import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
const [action,username]=process.argv.slice(2);
if(!['grant','revoke'].includes(action)||!username){console.error('Usage: node admin.mjs grant|revoke existing_username');process.exit(1);}
const db=new DatabaseSync(path.join(process.env.DATA_DIR||path.join(import.meta.dirname,'data'),'gather.sqlite'));
const user=db.prepare('SELECT id,username FROM users WHERE username=?').get(username.toLowerCase());
if(!user){console.error('No existing account has that username.');process.exit(1);}
if(action==='grant')db.prepare('INSERT OR IGNORE INTO admins VALUES(?)').run(user.id);else db.prepare('DELETE FROM admins WHERE user=?').run(user.id);
db.prepare('INSERT INTO audit VALUES(?,?,?,?,?)').run(randomBytes(16).toString('hex'),'server-operator',action+'-admin',user.id,new Date().toISOString());
console.log(`${action==='grant'?'Granted':'Revoked'} administrator access for @${user.username}. Refresh the app to update navigation.`);
