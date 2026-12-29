'use strict';
// 임시 DB 복구 훈련용이다. 실서버, 실회원, 실제 키 보관소를 열거나 연결하지 않는다.
const fs=require('node:fs'),path=require('node:path');
const {randomBytes,randomUUID,createCipheriv,createDecipheriv}=require('node:crypto');
const id=()=>randomBytes(32).toString('hex');
const requireValid=ok=>{if(!ok)throw Error('복원 보류')};
const eventName=n=>'change-'+n+'.bin';

// 파일은 한 번만 쓰고 저장이 끝날 때까지 기다린다. 키는 폴더에 두지 않는다.
// 서로 다른 훈련이나 용도의 파일을 잘못 조합해도 검증이 실패해야 한다.
function files({copyDir,logDir,controlDir,key,batch}){
  const address=(kind,n)=>kind==='copy'?path.join(copyDir,'copy.bin'):kind==='audit'?path.join(controlDir,'audit.bin'):
    kind==='done'?path.join(controlDir,'complete.bin'):path.join(logDir,eventName(n));
  const context=kind=>Buffer.from('hairtruth-offline-1/'+batch+'/'+kind);
  function put(kind,row,n){
    const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
    cipher.setAAD(context(kind));
    const bytes=Buffer.concat([nonce,cipher.update(JSON.stringify(row),'utf8'),cipher.final(),cipher.getAuthTag()]);
    fs.writeFileSync(address(kind,n),bytes,{flag:'wx',flush:true,mode:0o600});
  }
  function get(kind,n){
    const bytes=fs.readFileSync(address(kind,n));
    requireValid(bytes.length>28);
    const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
    decipher.setAAD(context(kind));
    decipher.setAuthTag(bytes.subarray(-16));
    const plain=Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]);
    try{return JSON.parse(plain.toString('utf8'))}finally{plain.fill(0)}
  }
  return {put,get};
}

// 계정명 확인값과 원본 DB 번호도 복제하지 않는다. 훈련 한 번에만 쓰는 임의 번호로 바꾼다.
// 회원 자료는 생성 시각과 동의 버전, 후기는 승인한 비용과 연결에 필요한 항목만 가져온다.
function beginArchive(storage,snapshot,created,expires){
  const {put}=files(storage);
  const aliases=new Map();
  function alias(type,original){
    const name=type+'/'+original;
    if(!aliases.has(name))aliases.set(name,randomUUID());
    return aliases.get(name);
  }
  requireValid(Number.isSafeInteger(created)&&Number.isSafeInteger(expires)&&created<expires);
  const members=snapshot.members.map(({id,created,version})=>({id:alias('member',id),created,version}));
  // 승인할 때 골랐던 분류까지 보존해 복구 후에도 같은 기준으로 금액을 검사한다.
  const reviews=snapshot.reviews.map(({id,owner,choice,shared,approved,clinic,consent,costs,total,month,version,visitType})=>({
    id:alias('receipt',id),owner:alias('member',owner),choice,shared,approved,clinic,consent,
    costs:{visit:costs.visit,test:costs.test,drug:costs.drug,other:costs.other},total,month,version,visitType
  }));
  put('copy',{members,reviews});
  let count=0,closed=false;
  return {
    // 삭제·게시 중단·탈퇴를 순서대로 별개 파일에 남긴다. 하나라도 누락되면 다음 번호를 받지 않는다.
    append({seq,kind,target}){
      requireValid(!closed&&seq===count+1&&['remove','hide','withdraw'].includes(kind));
      put('event',{seq,kind,target:alias(kind==='withdraw'?'member':'receipt',target)},seq);
      count++;
    },
    // 쓰기를 멈춘 원본에서 확인한 최종 건수가 맞을 때만 복원 허용표를 마지막에 만든다.
    finish(expected,history){
      requireValid(!closed&&expected===count);
      // 접근 기록에서도 원래 회원·담당자 번호를 바꾸고 사진이나 입력값을 복제하지 않는다.
      const audit=history.map(({actor,subject,action,happened,discard_after,source})=>{
        requireValid(source==='local-pc');
        return {actor:alias('member',actor),subject:subject?alias('member',subject):null,action,happened,discard_after,source};
      });
      put('audit',audit);
      put('done',{count,created,expires,auditCount:audit.length});
      closed=true;
      aliases.clear();
    }
  };
}

// 사본과 변경 목록, 완료표 중 하나라도 확인되지 않으면 되살릴 자료를 전혀 돌려주지 않는다.
function loadArchive(storage,now){
  try{
    const {get}=files(storage);
    const {count,created,expires,auditCount}=get('done');
    requireValid(Number.isSafeInteger(count)&&count>=0&&Number.isSafeInteger(now)&&now>=created&&now<expires);
    requireValid(fs.readdirSync(storage.logDir).length===count);
    const events=[];
    for(let n=1;n<=count;n++){
      const row=get('event',n);
      requireValid(row.seq===n&&['remove','hide','withdraw'].includes(row.kind));
      events.push(row);
    }
    const {members,reviews}=get('copy'),audit=get('audit');
    requireValid(Array.isArray(audit)&&audit.length===auditCount);
    // 훈련 전용으로 로그인할 수 없는 새 계정 확인값을 만든다. 실제 회원 복구에는 본인 확인이 필요하다.
    const scope=id();
    return {snapshot:{scope,members:members.map(m=>({...m,handle:id()})),reviews},ledger:{scope,events},count,audit};
  }catch{throw Error('복원 보류')}
}
module.exports={beginArchive,loadArchive,eventName};
