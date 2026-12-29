'use strict';
const {DatabaseSync}=require('node:sqlite');
const {randomBytes,randomUUID,createCipheriv,createDecipheriv}=require('node:crypto');
const path=require('node:path'),fs=require('node:fs');
const {home,layout}=require('./stage-paths.cjs');
const {openStore}=require('./store.cjs');
const day=86400000;
const header=Buffer.from('HT-QA-1');
function readKey(keys){
  const key=fs.readFileSync(path.join(keys,'backup.key'));
  if(key.length!==32||key.equals(fs.readFileSync(path.join(keys,'receipt.key'))))throw Error('독립된 백업 키가 필요합니다.');
  return key;
}
// 계정 복구 훈련용. 세션, 검수 권한, 영수증, 후기는 복제하지 않는다.
function backup(dir){
  const {keys,data,copies}=layout(dir);
  const db=new DatabaseSync(path.join(data,'local.sqlite'),{readOnly:true});
  let accounts;
  try{
    accounts=db.prepare('SELECT id,username,hex(salt) salt,hex(password_hash) hash,created FROM users').all();
  }finally{db.close()}
  const iv=randomBytes(12),key=readKey(keys);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  key.fill(0);
  cipher.setAAD(header);
  const now=Date.now();
  const payload=Buffer.from(JSON.stringify({now,accounts}));
  const bytes=Buffer.concat([cipher.update(payload),cipher.final()]);
  payload.fill(0);
  const name=now+'-'+randomUUID()+'.htbackup';
  fs.writeFileSync(path.join(copies,name),Buffer.concat([header,iv,cipher.getAuthTag(),bytes]),{flag:'wx',mode:0o600});
  return name;
}
const known=/^(\d{13})-[0-9a-f-]{36}\.htbackup$/;
function purge(dir){
  const {copies}=layout(dir);
  for(const name of fs.readdirSync(copies)){
    const match=name.match(known);
    if(match&&Number(match[1])+day<=Date.now())fs.unlinkSync(path.join(copies,name));
  }
}
// 복원은 새 검증 폴더에서만 수행한다. 사용 중인 DB에 덮어쓰지 않는다.
function restore(dir,name){
  const {keys,copies}=layout(dir);
  if(!known.test(name))throw Error('백업 이름을 확인하세요.');
  const bytes=fs.readFileSync(path.join(copies,name)),n=header.length;
  if(!bytes.subarray(0,n).equals(header))throw Error('잘못된 백업입니다.');
  const key=readKey(keys);
  const open=createDecipheriv('aes-256-gcm',key,bytes.subarray(n,n+12));
  key.fill(0);
  open.setAAD(header);
  open.setAuthTag(bytes.subarray(n+12,n+28));
  const plain=Buffer.concat([open.update(bytes.subarray(n+28)),open.final()]);
  const {now,accounts}=JSON.parse(plain.toString());
  plain.fill(0);
  if(now+day<=Date.now()||!name.startsWith(now+'-'))throw Error('복원 기한이 만료됐습니다.');
  const dest=fs.mkdtempSync(path.join(copies,'verify-'));
  try{
    openStore(dest,path.join(keys,'receipt.key')).close();
    const db=new DatabaseSync(path.join(dest,'local.sqlite'));
    try{
      db.exec('BEGIN');
      const insert=db.prepare('INSERT INTO users VALUES(?,?,?,?,?)');
      for(const a of accounts)insert.run(a.id,a.username,Buffer.from(a.salt,'hex'),Buffer.from(a.hash,'hex'),a.created);
      db.exec('COMMIT');
      if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('무결성 검사 실패');
    }finally{db.close()}
    return dest;
  }catch(e){fs.rmSync(dest,{recursive:true,force:true});throw e}
}
function drill(dir){
  purge(dir);
  const name=backup(dir);
  const dest=restore(dir,name);
  fs.rmSync(dest,{recursive:true,force:true});
  return name;
}
if(require.main===module)console.log('가상 계정 백업 및 격리 복원 성공',drill(home));
module.exports={backup,restore,drill,purge};
