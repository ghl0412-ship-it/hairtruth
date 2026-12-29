'use strict';
// PC 연습 창과 같은 요청 처리 코드를 쓴다. 새 임시 DB 한 개만 만들고, 외부로 요청하지 않는다.
const assert=require('node:assert/strict');
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {practiceService}=require('./user-test.cjs');
const {pgTest}=require('./pg-test.cjs');
const {schema}=require('./prepare-release.cjs');
const {hosted}=require('./hosted-member.mjs');
const {otp,decode}=require('./care-otp-test.cjs');
const fresh=()=>crypto.randomBytes(32).toString('hex');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const db=pgTest(),project='a'.repeat(20),base='https://'+project+'.supabase.co';
let stage='연습 준비';
async function check(){
  // 실제 회원 설치 파일에는 연습용 표가 없어야 한다. 확인한 DB나 기존 자료에는 다시 설치할 수 없다.
  assert.doesNotMatch(schema('individual'),/practice_posts/);
  const {handler,nominate}=practiceService(db);
  assert.throws(()=>db.exec(fs.readFileSync(path.join(__dirname,'care-questions.sql'),'utf8')),/P0001/);
  for(const role of ['anon','authenticated','service_role']){
    assert.throws(()=>db.exec('set role '+role+'; select * from ht_care.practice_posts;'),/42501/);
    assert.throws(()=>db.exec("set role "+role+"; select ht_care_ops.with_display('questions','{}');"),/42501/);
  }
  // 가상 주소는 요청 모양을 재현하는 데만 쓴다. 네트워크 대신 메모리에서 함수를 바로 호출한다.
  async function call(token,action,data={},status=200,run=handler){
    const reply=await run(new Request(base+'/functions/v1/ht-member',{method:'POST',
      headers:{origin:'https://hairtruth.kr','content-type':'application/json','x-verified-ip':'192.0.2.17'},
      body:JSON.stringify({token,action,...data})}));
    assert.equal(reply.status,status,action+' 응답 '+reply.status);
    return reply.json();
  }
  // 가상 통신을 쓰더라도 서버가 따로 켜지 않으면 고객 요청이 DB까지 도착하지 않아야 한다.
  const env={HT_RELEASE:'approved-v1',HT_INTAKE:'open',HT_SCOPE_KEY:fresh(),HT_PROJECT:project,
    SUPABASE_URL:base,SB_REGION:'ap-northeast-2',HT_TRUSTED_IP_HEADER:'x-verified-ip',
    SUPABASE_SECRET_KEYS:JSON.stringify({default:'sb_secret_'+fresh()})};
  let calls=0;
  const closed=hosted(name=>env[name],()=>{calls++;throw Error('연습 범위 밖 요청')});
  for(const action of ['questions','ask','answer','removePost'])await call(fresh(),action,{},400,closed);
  // 운영 점검 상황을 흉내 내 새 글을 받기 전에 멈추는지도 확인한다.
  const paused=hosted(name=>name==='HT_INTAKE'?'paused':env[name],()=>{calls++},undefined,true);
  for(const action of ['ask','answer'])await call(fresh(),action,{},503,paused);
  assert.equal(calls,0);
  await call(undefined,'questions',{},401);
  await call(fresh(),'questions',{},401);
  console.log('PASS 신규 PC 시험판에만 설치, 비회원·표 직접 조회·운영 후보의 질문 요청 차단');

  stage='입력 검증';
  const join=async username=>{
    const password=fresh();
    const {token}=await call(undefined,'signup',{username,password,terms:true,privacy:true,
      ageBand:'adult',guardianDeclared:false,notice:'member-2'},201);
    return {token,password};
  };
  const writer=await join('questioner'),reader=await join('answerer'),admin=await join('staff_test');
  const ask={topic:'비용·가격',text:'  첫 진료 전에 무엇을 확인하나요?  ',consent:true};
  const list=async token=>(await call(token,'questions')).items;
  const remove=(token,id,code=200)=>call(token,'removePost',{id},code);
  for(const text of [' ','한'.repeat(301),'010-1234-5678','０１０ １２３４ ５６７８','1661-8501',
    'a@example.org','https://example.org','example.kr','<b>안녕</b>','숨은\u200b문자',fresh()]){
    await call(writer.token,'ask',{...ask,text},400);
  }
  for(const bad of [{consent:false},{consent:undefined},{topic:'광고'},{mine:true},{text:12}]){
    await call(writer.token,'ask',{...ask,...bad},400);
  }
  assert.deepEqual(await list(writer.token),[]);
  // 화면과 요청 검사를 건너뛰더라도 회원 DB의 저장 규칙이 동작하는지 확인한다.
  const scope=db.exec('select scope from ht_care.runs;').match(/scope = "([a-f0-9]+)"/)[1];
  function direct(op,args){
    const hex=Buffer.from(JSON.stringify(args)).toString('hex');
    return db.exec("set role service_role;select public.ht_member_request('"+op+"',convert_from(decode('"+
      hex+"','hex'),'UTF8')::jsonb,'192.0.2.18') as reply;");
  }
  const owner={scope,session:hash(writer.token)};
  for(const bad of [{consent:false},{topic:'광고'},{text:'<img>'},{text:'010-1234-5678'},{text:'example.kr'}])
    assert.match(direct('ask',{...owner,...ask,...bad}),/invalid/);
  assert.deepEqual(await call(writer.token,'ask',ask),{ok:true});
  const [q]=await list(writer.token);
  assert.match(q.id,/^[a-f0-9-]{36}$/);
  assert.deepEqual(q,{id:q.id,topic:ask.topic,text:ask.text.trim(),mine:true,answers:[]});
  await call(reader.token,'answer',{id:q.id,text:'연락처 010 2222 3333',consent:true},400);
  const reply={id:q.id,text:'가'.repeat(300),consent:true};
  await call(reader.token,'answer',{...reply,consent:false},400);
  assert.deepEqual(await call(reader.token,'answer',reply),{ok:true});
  const [thread]=await list(reader.token),[a]=thread.answers;
  assert.deepEqual(thread,{...q,mine:false,answers:[{id:a.id,text:reply.text,mine:true}]});
  assert.deepEqual(await list(writer.token),[{...q,answers:[{...a,mine:false}]}]);
  await call(reader.token,'answer',{...reply,id:a.id},404);
  console.log('PASS 공개 동의·주제·1~300자·개인정보 검사, 작성자 정보 제외, 질문과 답변 소유권 구분');

  stage='삭제 권한';
  await remove(writer.token,a.id,403);
  await remove(reader.token,q.id,403);
  await remove(reader.token,a.id);
  assert.deepEqual(await list(reader.token),[{...q,mine:false}]);
  await call(reader.token,'answer',reply);
  await remove(writer.token,q.id);
  assert.deepEqual(await list(reader.token),[]);
  assert.match(db.exec('select count(*) as left_count from ht_care.practice_posts;'),/left_count = "0"/);
  await call(reader.token,'answer',reply,404);
  // 앞뒤의 공백을 지우고 한 글자만 남아도 등록할 수 있다.
  await call(writer.token,'ask',{...ask,text:'  글  '});
  const [replacement]=await list(reader.token);
  assert.equal(replacement.text,'글');
  // 검수자 지정과 인증 앱 등록만으로는 남의 글을 지울 수 없다. 인증을 마쳐도 잠그면 즉시 거절한다.
  const proof=nominate('staff_test');
  const {setupKey}=await call(admin.token,'claim',{proof});
  await remove(admin.token,replacement.id,403);
  const {token:verified}=await call(admin.token,'verify',{otp:otp(decode(setupKey))});
  await remove(verified,replacement.id);
  await call(verified,'lock');
  await call(writer.token,'ask',ask);
  const [final]=await list(reader.token);
  await remove(verified,final.id,403);
  console.log('PASS 본인 글만 삭제, 질문 삭제 시 답변 정리, 인증 전과 잠금 후에는 타인 글 삭제 거절');

  stage='시험 그룹 격리와 탈퇴';
  // 같은 임시 DB에 별도 시험 그룹을 만들어 다른 그룹의 질문도 보이지 않는지 확인한다.
  const other=fresh(),session=fresh();
  db.exec("insert into ht_care.runs(scope,service,until_at) values('"+other+"',true,'infinity');");
  assert.match(direct('signup',{scope:other,handle:fresh(),newRecovery:fresh(),agreed:true,notice:'member-2',
    purpose:'signup',next:session,salt:fresh().slice(0,32),verifier:fresh(),ageBand:'adult',guardianDeclared:false}),/ok/);
  assert.match(direct('questions',{scope:other,session}),/"items": \[\]/);
  assert.match(direct('removePost',{scope:other,session,id:final.id}),/missing/);
  assert.match(direct('answer',{scope:other,session,...reply,id:final.id}),/missing/);
  await call(reader.token,'answer',{...reply,id:final.id});
  await call(reader.token,'withdraw',{password:reader.password});
  assert.deepEqual(await list(writer.token),[{...final,mine:true}]);
  await call(writer.token,'withdraw',{password:writer.password});
  assert.deepEqual(await list(verified),[]);
  await call(writer.token,'questions',{},401);
  db.exec("update ht_care_ops.budget set calls=100,first_at=now() where addr='192.0.2.17';");
  await call(verified,'ask',ask,429);
  console.log('PASS 다른 시험 그룹 접근 거부, 탈퇴 시 글과 답변 삭제, 만료된 로그인과 요청 초과 차단');
}
// 실패 로그에 비밀번호와 로그인 값, 글 원문은 남기지 않고 이번에 만든 DB만 닫는다.
check().catch(error=>{
  console.error('질문 검사 실패',stage,error.name,error.stack?.match(/check-questions-db\.cjs:\d+/)?.[0]);
  process.exitCode=1;
}).finally(()=>db.close());
