'use strict';
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {once}=require('node:events');
const {createHash,randomBytes}=require('node:crypto');
const digest=value=>createHash('sha256').update(value).digest('hex');

// 자동 검사는 임시 폴더, 직접 실행은 저장소 밖의 전용 폴더를 쓴다.
// 이 PC에서는 같은 폴더를 두 번 열 수 없도록 로컬 파이프를 선점한다.
async function openService(storage){
  let guard,store;
  try{
    if(storage){
      const folder=path.resolve(storage);
      guard=net.createServer(socket=>socket.destroy());
      guard.listen('\\\\.\\pipe\\ht-member-'+digest(folder.toLowerCase()));
      await once(guard,'listening');
      if(!fs.existsSync(folder))fs.mkdirSync(folder,{mode:0o700});
      if(!fs.lstatSync(folder).isDirectory())throw Error('개발판 저장 폴더 확인 필요');
    }
    const file=storage&&path.join(storage,'scope.key');
    if(storage&&fs.existsSync(file)!==fs.existsSync(path.join(storage,'db')))throw Error('이전 저장소 확인 필요');
    store=require('./care-db.cjs')({operations:true,service:true,moderation:true,storage});
    const {db,rpc}=store;
    // 재실행해도 같은 회원과 접수 자료를 읽는다. 연결값은 API나 브라우저에 전달하지 않는다.
    const scopeKey=db.reopened?fs.readFileSync(file,'utf8'):randomBytes(32).toString('hex');
    if(!/^[0-9a-f]{64}$/.test(scopeKey))throw Error('개발판 연결값 확인 필요');
    const scope=digest(scopeKey);
    if(!db.reopened){
      db.exec("insert into ht_care.runs(scope,service,until_at) values('"+scope+"',true,'infinity');");
      if(file)fs.writeFileSync(file,scopeKey,{flag:'wx',mode:0o600});
    }else{
      // 키나 데이터가 맞지 않으면 새로 덮어쓰지 않고 중지한다.
      if(!db.exec("select 1 as ready from ht_care.runs where scope='"+scope+"' and service and until_at='infinity';")
        .includes('ready = "1"'))throw Error('기존 자료 연결 실패');
      // 연결값과 개발판 묶음이 일치한 뒤에만 신고·정정 기능을 설치한다.
      store.extend();
      // 예전에 발급한 로그인과 검수표는 서버 재시작 시 무효화한다. 이미 등록한 인증 앱은 유지한다.
      db.exec("begin;update ht_care.members set session_hash=null,session_until=null,review_seen=null,review_until=null "+
        "where scope='"+scope+"' and session_hash is not null;"+
        "update ht_care.receipts r set ticket_hash=null,ticket_session=null from ht_care.members m "+
        "where r.owner=m.id and m.scope='"+scope+"' and r.ticket_hash is not null;commit;");
    }
    // 서버가 꺼진 동안 기한이 지난 사진부터 정리한 뒤에 접속을 허용한다.
    function maintain(){
      // 사진과 별도로 남긴 검수 기록도 정해진 보관 기한이 지나면 원본과 사본을 함께 지운다.
      db.exec('select ht_care.purge();select ht_care_ops.prune();select ht_care.prune_service_audit();');
    }
    maintain();
    return {db,rpc,scope,scopeKey,maintain,close(){
      try{db.close()}finally{guard?.close()}
    }};
  }catch(e){
    store?.db.close();
    guard?.close();
    throw e;
  }
}
module.exports={openService};
