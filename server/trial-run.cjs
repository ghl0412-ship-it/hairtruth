'use strict';
const {createHash}=require('node:crypto');
const {accounts}=require('./free-store.cjs');

// 자동 검사에서만 쓴다. 계정명이 같아도 가입 시 무작위로 생성한 값이 다르면 다른 계정이다.
const fingerprint=row=>createHash('sha256').update(row.salt+':'+row.verifier).digest('hex');
function trialRun(call){
  const created=new Map(),receipts=new Set(),pending=new Set();
  let stopped=false;
  async function request(op,args={}){
    if(stopped&&!['user','session','current','withdraw'].includes(op))throw Error('검사를 종료했습니다.');
    if(op==='signup'){
      if(!accounts.includes(args.name))throw Error('지정된 시험 아이디만 사용하세요.');
      // 가입 응답을 받기 전에 연결이 끊길 수 있다. 중복 가입 검사가 첫 지문을 덮어쓰지 않게 한다.
      if(!created.has(args.name))created.set(args.name,fingerprint(args));
    }
    if(['inspect','decide'].includes(op)&&!receipts.has(args.id))
      throw Error('이번 검사에서 제출한 후기가 아닙니다.');
    const value=await call(op,args);
    if(op==='save'&&value)receipts.add(value);
    if(op==='remove'&&value)receipts.delete(args.id);
    if(op==='queue'&&value.some(item=>!receipts.has(item.id)))
      throw Error('다른 검수 건이 있어 검사를 중단했습니다.');
    return value;
  }
  function rpc(op,args){
    const task=request(op,args);
    pending.add(task);
    const done=()=>pending.delete(task);
    task.then(done,done);
    return task;
  }
  async function cleanup(test,password){
    // 검사 중단 시에만 실행한다. 관리 권한으로 지우지 않고 정상 로그인과 본인 탈퇴 절차를 거친다.
    stopped=true;
    await Promise.allSettled([...pending]);
    let clean=true;
    // 서버의 동시 로그인 제한을 지키기 위해 차례로 처리한다.
    for(const [username,mark] of created){
      try{
        const member=await call('user',{name:username});
        if(!member||fingerprint(member)!==mark)continue;
        const body={username,password};
        const result=await test.request('/api/login','POST',body);
        if(result.status!==200||!result.cookie)throw Error('재로그인 실패');
        const removal=await test.request('/api/withdraw','POST',body,result.cookie);
        if(removal.status!==200)throw Error('탈퇴 실패');
      }catch{clean=false}
    }
    return clean;
  }
  return {rpc,cleanup};
}
module.exports={trialRun};
