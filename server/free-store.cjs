'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {choices,reasons}=require('./review.cjs');
const digest=value=>createHash('sha256').update(value).digest('hex');
const accounts=['qa_one','qa_two','qa_staff'];
const version='ht-synthetic-2';
// 사전 확인과 키를 사용하는 실제 요청이 언제나 같은 서울 시험 프로젝트로 향해야 한다.
const ref='czvwbhureqzcdbobtmfz';
const endpoint='https://'+ref+'.supabase.co/rest/v1/rpc/ht_trial';
const offline=code=>Object.assign(Error('시험 서버에 연결하지 못했습니다. 잠시 후 다시 시도하세요.'),{status:503,code});

// Supabase의 서버 전용 키는 서버 프로세스에서만 읽는다. 주소는 프로젝트 번호로 생성한다.
function supabase(env={},request=fetch){
  const key=env.HT_TRIAL_SECRET;
  if(env.HT_TRIAL_REF!==ref||typeof key!=='string'||!/^sb_secret_[A-Za-z0-9_-]{10,}$/.test(key))
    throw Error('시험 전용 프로젝트 연결 설정이 필요합니다.');
  return async (op,args={})=>{
    let response;
    try{
      response=await request(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{apikey:key,'Content-Type':'application/json','Accept':'application/json'},
        body:JSON.stringify({op,args})});
    }catch{throw offline('NETWORK')}
    // 원격 오류 본문과 키가 진단 메시지에 남지 않도록 상태 번호만 구분한다.
    if(!response.ok)throw offline(response.status);
    try{return await response.json()}catch{throw offline('FORMAT')}
  };
}
// 기존 화면과 같은 저장 인터페이스를 제공한다. 사진과 OCR 결과는 외부 DB로 전달하지 않는다.
function freeStore(call,sample){
  if(!Buffer.isBuffer(sample)||!sample.length)throw Error('시험 자료가 없습니다.');
  const map=row=>({...row,choice:choices[row.choice]??null,reason:reasons[row.reason]??null});
  async function signIn(op,args,previous){
    // 브라우저가 받는 로그인 토큰 원문은 DB로 보내지 않는다.
    const token=randomBytes(32).toString('hex');
    const saved=await call(op,{...args,hash:digest(token),previous:previous?digest(previous):null});
    if(typeof saved!=='boolean')throw offline();
    return saved?token:null;
  }
  return {
    async ready(){return await call('ready',{})===version},
    close(){},
    async user(name){
      if(!accounts.includes(name))return;
      const row=await call('user',{name});
      if(row)return {id:row.id,salt:Buffer.from(row.salt,'hex'),password_hash:Buffer.from(row.verifier,'hex')};
    },
    signup(name,salt,password,previous){
      if(!accounts.includes(name))throw Object.assign(Error('화면에 안내된 시험용 아이디를 선택하세요.'),{status:400});
      return signIn('signup',{name,salt:salt.toString('hex'),verifier:password.toString('hex')},previous);
    },
    session:(owner,previous)=>signIn('session',{owner},previous),
    current:token=>token?call('current',{hash:digest(token)}):null,
    logout:token=>token?call('logout',{hash:digest(token)}):false,
    active:name=>accounts.includes(name)?call('active',{name}):[],
    matches:(token,hash)=>digest(token)===hash,
    removeUser:(owner,token)=>call('withdraw',{owner,hash:digest(token)}),
    async list(owner){return (await call('list',{owner})).map(map)},
    save(owner,photo){
      if(!sample.equals(photo))throw Object.assign(Error('가상 영수증만 허용됩니다.'),{status:422});
      return call('save',{owner});
    },
    async photo(owner,id){return await call('photo',{owner,id})?sample:null},
    remove:(owner,id)=>call('remove',{owner,id}),
    submit:(owner,id,choice)=>call('submit',{owner,id,choice:choices.indexOf(choice),agreed:true}),
    async queue(reviewer){return (await call('queue',{reviewer})).map(map)},
    async evidence(reviewer,id){return await call('inspect',{reviewer,id})?sample:null},
    // PostgreSQL에서는 검사한 사람과 검사 시각을 inspect 요청과 같은 작업에서 기록한다.
    audit(){},
    decide:(reviewer,id,state,reason)=>call('decide',{reviewer,id,state,reason:reason?reasons.indexOf(reason):null}),
    async published(){return (await call('published',{})).map(map)}
  };
}
module.exports={freeStore,supabase,accounts,version,ref,endpoint};
