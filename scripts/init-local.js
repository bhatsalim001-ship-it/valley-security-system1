'use strict';
// Only creates a new local datastore. Never touches .env, existing accounts or PostgreSQL.
const path=require('node:path');
const fs=require('node:fs');
const bcrypt=require('bcrypt');
const readline=require('node:readline/promises');
const {Writable}=require('node:stream');
const root=path.join(__dirname,'..');
async function setup() {
  if (process.env.NODE_ENV==='production' || process.env.DATABASE_URL || ['db.json','photos.json','.env'].some(f=>fs.existsSync(path.join(root,f)))) throw Error('Use a fresh local folder without data or .env');
  if (!process.stdin.isTTY) throw Error('Run this command in an interactive terminal.');
  let silent=false;
  const out=new Writable({write(data,encoding,done){if(!silent)process.stdout.write(data);done();}});
  const rl=readline.createInterface({input:process.stdin,output:out,terminal:true});
  try {
    const email=(await rl.question('Local admin email ')).trim().toLowerCase();
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw Error('Invalid email.');
    process.stdout.write('New local password (hidden, 12+ characters) ');
    silent=true;
    const password=await rl.question('');
    process.stdout.write('\nConfirm password ');
    const confirmation=await rl.question('');
    process.stdout.write('\n');
    if(password!==confirmation || password.length<12 || Buffer.byteLength(password)>72) throw Error('Passwords must match and use 12+ characters, at most 72 bytes.');
    const db={users:[{id:1,email,name:'Local administrator',role:'SUPER_ADMIN',active:true,password:await bcrypt.hash(password,12)}],
      employees:[],templates:[],clients:[],departments:[],designations:[],manpowerTypes:[],deployment_projects:[]};
    fs.writeFileSync(path.join(root,'db.json'),JSON.stringify(db),{flag:'wx',mode:0o600});
    console.log('Local account created. Run npm start and open http://127.0.0.1:3000');
  } finally {rl.close();}
}
setup().catch(err=>{ console.error(err.message);process.exitCode=1; });
