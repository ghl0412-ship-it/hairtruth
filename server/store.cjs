'use strict';
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes,randomUUID,createHash,createCipheriv,createDecipheriv}=require('node:crypto');
const digest=data=>createHash('sha256').update(data).digest('hex');
const DAY=86400000;
const SESSION=3600000;

// 사진과 사용자 정보는 정적 사이트 폴더 바깥의 로컬 DB에만 기록한다.
function openStore(directory,externalKey){
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const file=path.join(directory,'local.sqlite');
  const keyFile=externalKey||path.join(directory,'receipt.key');
  if(externalKey&&!fs.existsSync(keyFile))throw Error('분리된 영수증 키가 필요합니다.');
  if(!fs.existsSync(keyFile)){
    if(fs.existsSync(file))throw Error('기존 영수증 키가 없습니다. 기존 키를 복구하세요.');
    fs.writeFileSync(keyFile,randomBytes(32),{mode:0o600,flag:'wx'});
  }
  const key=fs.readFileSync(keyFile);
  if(key.length!==32)throw Error('영수증 키를 확인하세요.');
  const db=new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA secure_delete=ON;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS users(
      id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt BLOB NOT NULL,
      password_hash BLOB NOT NULL, created INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions(
      hash TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS receipts(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created INTEGER NOT NULL, expires INTEGER NOT NULL, consent TEXT NOT NULL,
      fingerprint TEXT NOT NULL, iv BLOB NOT NULL, tag BLOB NOT NULL, photo BLOB NOT NULL,
      UNIQUE(owner,fingerprint)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS feedback(
      receipt TEXT PRIMARY KEY REFERENCES receipts(id) ON DELETE CASCADE,
      choice TEXT NOT NULL, consent TEXT NOT NULL, submitted INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected')),
      decided INTEGER, reason TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS review_events(
      receipt TEXT NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
      reviewer TEXT REFERENCES users(id) ON DELETE SET NULL,
      event TEXT NOT NULL CHECK(event IN ('inspect','approved','rejected')), recorded INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS by_owner ON receipts(owner,created);
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
    CREATE INDEX IF NOT EXISTS receipt_expiry ON receipts(expires);
  `);
  const sql=q=>db.prepare(q);
  // 키 파일이 바뀌었다면 복호화할 수 없는 사진과 새 사진이 섞이지 않도록 멈춘다.
  db.exec('CREATE TABLE IF NOT EXISTS config(name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT');
  sql('INSERT OR IGNORE INTO config VALUES(?,?)').run('key-id',digest(key));
  if(sql('SELECT value FROM config WHERE name=?').get('key-id').value!==digest(key)){
    db.close();
    throw Error('영수증 키가 기존 DB와 일치하지 않습니다.');
  }
  function clean(now=Date.now()){
    sql('DELETE FROM sessions WHERE expires<=?').run(now);
    sql('DELETE FROM receipts WHERE expires<=?').run(now);
  }
  clean();
  const timer=setInterval(clean,60000);
  timer.unref();
  // 이전 계정은 새 로그인에 성공한 뒤에만 로그아웃한다. 중간 실패 시 전부 되돌린다.
  function signIn(id,previous,newAccount){
    const token=randomBytes(32).toString('hex');
    db.exec('BEGIN IMMEDIATE');
    try{
      if(newAccount&&!sql('INSERT INTO users VALUES(?,?,?,?,?) ON CONFLICT(username) DO NOTHING')
        .run(id,...newAccount,Date.now()).changes){
        db.exec('ROLLBACK');
        return null;
      }
      const saved=sql('INSERT INTO sessions SELECT ?,id,? FROM users WHERE id=?').run(digest(token),Date.now()+SESSION,id);
      if(saved.changes&&previous)sql('DELETE FROM sessions WHERE hash=?').run(digest(previous));
      db.exec('COMMIT');
      return saved.changes?token:null;
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  return {
    clean,
    ready(){return sql("SELECT value FROM config WHERE name='key-id'").get()?.value===digest(key)},
    audit(id,reviewer,event){
      sql('INSERT INTO review_events VALUES(?,?,?,?)').run(id,reviewer,event,Date.now());
    },
    // 서버 콘솔에서 지정한 단일 로그인 세션에만 검수 권한을 부여한다.
    active(name){
      return sql('SELECT s.hash FROM sessions s JOIN users u ON s.owner=u.id WHERE username=? AND expires>?').all(name,Date.now());
    },
    matches(token,hash){return digest(token)===hash},
    submit(owner,id,choice){
      return sql("INSERT OR IGNORE INTO feedback(receipt,choice,consent,submitted) SELECT id,?,'trial-share-v1',? FROM receipts WHERE id=? AND owner=? AND expires>?").run(choice,Date.now(),id,owner,Date.now()).changes;
    },
    queue(reviewer){
      return sql("SELECT id,choice,expires FROM feedback JOIN receipts ON receipt=id WHERE state='pending' AND owner<>? AND expires>? ORDER BY submitted").all(reviewer,Date.now());
    },
    evidence(reviewer,id){
      const row=sql("SELECT owner FROM feedback JOIN receipts ON receipt=id WHERE id=? AND state='pending' AND owner<>? AND expires>?").get(id,reviewer,Date.now());
      return row&&this.photo(row.owner,id);
    },
    decide(reviewer,id,state,reason){
      db.exec("BEGIN IMMEDIATE");
      try{
        const changed=sql("UPDATE feedback SET state=?,reason=?,decided=? WHERE receipt=? AND state='pending' AND EXISTS(SELECT 1 FROM receipts WHERE id=receipt AND owner<>? AND expires>?)").run(state,reason,Date.now(),id,reviewer,Date.now()).changes;
        if(changed)this.audit(id,reviewer,state);
        db.exec("COMMIT");
        return changed;
      }catch(error){db.exec("ROLLBACK");throw error}
    },
    published(){
      return sql("SELECT choice FROM feedback JOIN receipts ON receipt=id WHERE state='approved' AND expires>? ORDER BY decided DESC").all(Date.now());
    },
    close(){clearInterval(timer);db.close();key.fill(0)},
    user(name){return sql('SELECT * FROM users WHERE username=?').get(name)},
    signup:(name,salt,hash,previous)=>signIn(randomUUID(),previous,[name,salt,hash]),
    session:(id,previous)=>signIn(id,previous),
    current(token){
      return sql('SELECT u.id,u.username FROM users u JOIN sessions s ON u.id=s.owner WHERE s.hash=? AND s.expires>?').get(digest(token),Date.now());
    },
    logout(token){sql('DELETE FROM sessions WHERE hash=?').run(digest(token))},
    removeUser(id,token){
      return sql('DELETE FROM users WHERE id=? AND id IN (SELECT owner FROM sessions WHERE hash=? AND expires>?)')
        .run(id,digest(token),Date.now()).changes===1;
    },
    list(owner){
      return sql('SELECT id,created,expires,state,choice,reason FROM receipts LEFT JOIN feedback ON receipt=id WHERE owner=? AND expires>? ORDER BY created DESC').all(owner,Date.now());
    },
    save(owner,photo){
      const id=randomUUID(),now=Date.now(),iv=randomBytes(12);
      // 사용자와 접수 번호까지 인증해 다른 접수의 사진과 뒤섞이지 않게 한다.
      const cipher=createCipheriv('aes-256-gcm',key,iv);
      cipher.setAAD(Buffer.from(owner+':'+id));
      const encrypted=Buffer.concat([cipher.update(photo),cipher.final()]);
      const result=sql('INSERT OR IGNORE INTO receipts VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id,owner,now,now+DAY,'local-synthetic-v1',digest(Buffer.concat([Buffer.from(owner),photo])),iv,cipher.getAuthTag(),encrypted);
      return result.changes?id:null;
    },
    photo(owner,id){
      const row=sql('SELECT iv,tag,photo FROM receipts WHERE owner=? AND id=? AND expires>?').get(owner,id,Date.now());
      if(!row)return null;
      const cipher=createDecipheriv('aes-256-gcm',key,row.iv);
      cipher.setAAD(Buffer.from(owner+':'+id));
      cipher.setAuthTag(row.tag);
      return Buffer.concat([cipher.update(row.photo),cipher.final()]);
    },
    remove(owner,id){return sql('DELETE FROM receipts WHERE owner=? AND id=?').run(owner,id).changes}
  };
}
module.exports={openStore,SESSION};
