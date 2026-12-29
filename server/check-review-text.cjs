'use strict';
// 직접 쓴 후기의 동의, 수정, 검수, 공개 철회를 이 PC의 빈 시험 DB에서 검사한다.
// 실행 방법은 node server/check-review-text.cjs 이며 외부 서버에는 요청하지 않는다.
const assert=require('node:assert/strict');
const {randomBytes,createHash}=require('node:crypto');
const {schema}=require('./prepare-release.cjs');
const {hosted}=require('./hosted-member.mjs');
const {pgTest}=require('./pg-test.cjs');
const {otp,decode}=require('./care-otp-test.cjs');
const fresh=()=>randomBytes(32).toString('hex');
const hash=value=>createHash('sha256').update(value).digest('hex');
const project='a'.repeat(20),base='https://'+project+'.supabase.co';
const message='결제 전에 검사비를 따로 안내받았어요.';
let phase='준비';

// 원래 서버 코드가 만들어 내는 요청만 받아 임시 DB에서 실행한다. 글은 SQL 명령과 분리한다.
function setup(db,mode){
  const config={HT_RELEASE:'approved-v1',HT_INTAKE:'open',HT_SCOPE_KEY:fresh(),HT_PROJECT:project,
    SUPABASE_URL:base,SB_REGION:'ap-northeast-2',HT_TRUSTED_IP_HEADER:'x-test-ip',
    SUPABASE_SECRET_KEYS:JSON.stringify({default:'sb_secret_'+fresh()})};
  const scope=hash(config.HT_SCOPE_KEY);
  db.exec('create schema extensions;create extension pgcrypto with schema extensions;'+
    'create schema vault;create table vault.decrypted_secrets(decrypted_secret text,name text unique);'+
    'create function vault.create_secret(text,text) returns void language sql as $$'+
    'insert into vault.decrypted_secrets values($1,$2);$$;');
  db.exec("set ht.install_target='fresh-member-v1';"+schema(mode));
  db.exec("select ht_care_ops.initialize('"+scope+"');");
  const quote=value=>"convert_from(decode('"+Buffer.from(value).toString('hex')+"','hex'),'UTF8')";
  function rpc(op,args,source='192.0.2.17'){
    const sql='public.ht_member_request('+quote(op)+','+quote(JSON.stringify(args))+'::jsonb,'+quote(source)+')';
    const raw=db.exec("set role service_role;select encode(convert_to(("+sql+")::text,'UTF8'),'hex') as answer;");
    return JSON.parse(Buffer.from(raw.match(/answer = "([a-f0-9]+)"/)[1],'hex').toString('utf8'));
  }
  const handle=hosted(key=>config[key],async(target,init)=>{
    assert.equal(target,base+'/rest/v1/rpc/ht_member_request');
    const {op,args,source}=JSON.parse(init.body);
    return Response.json(rpc(op,args,source));
  });
  async function call(token,action,fields={},status=200){
    const response=await handle(new Request(base+'/functions/v1/ht-member',{method:'POST',
      headers:{origin:'https://hairtruth.kr','content-type':'application/json','x-test-ip':'192.0.2.17'},
      body:JSON.stringify({action,token,...fields})}));
    if(response.status!==status)phase+=' / '+action+' 응답 '+response.status+' (예상 '+status+')';
    assert.equal(response.status,status);
    return response.json();
  }
  const join=async username=>(await call(undefined,'signup',{username,password:fresh(),terms:true,privacy:true,
    ageBand:'adult',guardianDeclared:false,notice:'member-2'},201)).token;
  // 검수자는 가상 계정에도 실제 등록과 일회용 번호 확인을 모두 거친다.
  async function reviewer(){
    const token=await join('review_staff'),proof=fresh();
    db.exec("select ht_care.nominate('"+scope+"',id,'"+hash(proof)+"') from ht_care.members where handle='"+hash('id:review_staff')+"';");
    const {setupKey}=await call(token,'claim',{proof});
    return (await call(token,'verify',{otp:otp(decode(setupKey))})).token;
  }
  return {scope,rpc,call,join,reviewer};
}

async function check(mode){
  phase=mode+' 설치';
  const db=pgTest();
  try{
    const {scope,rpc,call,join,reviewer}=setup(db,mode);
    const author=await join('review_author'),viewer=await join('review_reader');
    const upload=async shade=>(await call(author,'upload',{masked:true,consent:true,sensitive:true,
      clinic:1,width:200,height:200,pixels:Buffer.alloc(40000,shade).toString('base64')},201)).id;
    const id=await upload(223);
    const terms={id,clinic:1,share:true,priceConsent:true,visibility:mode};
    const textOnly={...terms,choice:null,reviewText:message,reviewConsent:true};
    const current=async()=>(await call(author,'status')).items.find(row=>row.id===id);
    const catalog=async()=>(await call(viewer,'catalog')).clinics.flatMap(c=>c.entries);
    const direct=fields=>rpc('feedback',{scope,session:hash(author),...fields});
    if(mode!=='individual'){
      // 통계용·비공개 설정에는 문장 번호를 함께 보내도 직접 쓴 후기가 저장되면 안 된다.
      phase=mode+' 개별 후기 차단';
      const fields={...textOnly,choice:1};
      await call(author,'feedback',fields,400);
      assert.equal(direct(fields).error,'invalid');
      assert.equal((await current()).state,'private');
      await call(author,'feedback',{...terms,choice:1});
      assert.ok(!JSON.stringify(await call(viewer,'catalog')).includes(message));
      assert.ok(!(await current()).reviewText);
      console.log('PASS',mode,'직접 쓴 후기 차단 및 기존 선택 문장 접수');
      return;
    }

    // 동의하지 않은 글, 길거나 비어 있는 글, 연락처가 든 글은 접수 전에 차단한다.
    phase='후기 입력 확인';
    for(const fields of [{reviewConsent:undefined},{reviewConsent:false},{reviewConsent:'true'},
      {reviewText:'   '},{reviewText:'가'.repeat(301)},{reviewText:'test@example.invalid'},
      {reviewText:'000-0000-0000'},{reviewText:'https://example.invalid'},{reviewText:'문장\u0001사이'}]){
      await call(author,'feedback',{...textOnly,...fields},400);
    }
    assert.equal(direct({...textOnly,choice:1,reviewConsent:false}).error,'invalid');
    assert.equal((await current()).state,'private');
    const staff=await reviewer(),draft='가'.repeat(300);
    await call(author,'feedback',{...textOnly,reviewText:draft});
    const pending=await current();
    assert.equal(pending.state,'pending');
    assert.equal(pending.choice,null);
    assert.equal(pending.reviewText,draft);
    assert.deepEqual((await call(viewer,'status')).items,[]);
    assert.deepEqual(await catalog(),[]);
    await call(viewer,'queue',{},403);
    await call(viewer,'inspect',{id},403);
    // 검수자도 사진을 열기 전에는 대기 목록에서 후기 내용을 가져갈 수 없다.
    const [listed]=(await call(staff,'queue')).items;
    assert.equal(listed.written,true);
    assert.equal(Object.hasOwn(listed,'reviewText'),false);
    assert.equal(Object.hasOwn(listed,'choice'),false);
    const first=await call(staff,'inspect',{id});
    assert.equal(first.reviewText,draft);
    console.log('PASS 후기 동의, 300자 경계값, 검수 전 작성자·검수자 외 확인 차단');

    // 수정하기 전에 연 검수 화면으로는 바뀐 글을 승인할 수 없다.
    phase='검수 취소와 수정';
    await call(author,'revise',{id});
    const edited=await current();
    assert.equal(edited.state,'private');
    assert.equal(edited.reviewText,draft);
    assert.deepEqual((await call(staff,'queue')).items,[]);
    await call(author,'feedback',{...textOnly,reviewText:'  '+message+'  '});
    const approve=(ticket,status)=>call(staff,'decide',{id,ticket,state:'approved',checked:true,reason:null,clinic:1,
      month:'2026-01',total:12000,costs:{visit:10000,test:2000,drug:null,other:null}},status);
    await approve(first.ticket,403);
    const last=await call(staff,'inspect',{id});
    assert.equal(last.reviewText,message);
    await approve(last.ticket,200);
    phase='승인 후 공개';
    const rows=await catalog();
    assert.equal(rows.length,1);
    assert.equal(rows[0].choice,null);
    assert.equal(rows[0].reviewText,message);
    assert.equal(rows[0].total,12000);
    assert.ok(!JSON.stringify(rows).includes(id));
    await call(viewer,'report',{id:rows[0].ref,reason:1});
    assert.equal((await call(staff,'issues')).issues[0].reviewText,message);
    await call(author,'unshare',{id});
    assert.equal((await current()).reviewText,message);
    assert.deepEqual(await catalog(),[]);
    assert.deepEqual((await call(staff,'issues')).issues,[]);
    await call(author,'remove',{id});
    assert.equal(await current(),undefined);
    console.log('PASS 이전 검수표 무효화, 수정한 글만 승인 및 표시, 신고·공개 철회·삭제');

    // 선택 문장과 직접 쓴 후기를 함께 보낸 경우도 반려하면 글을 남기지 않는다.
    phase='반려 후 정리';
    const second=await upload(165);
    await call(author,'feedback',{...textOnly,id:second,choice:3});
    const photo=await call(staff,'inspect',{id:second});
    assert.equal(photo.reviewText,message);
    await call(staff,'decide',{id:second,ticket:photo.ticket,state:'rejected',reason:4,checked:true});
    const rejected=(await call(author,'status')).items[0];
    assert.equal(rejected.state,'rejected');
    assert.ok(!rejected.reviewText);
    assert.deepEqual(await catalog(),[]);
    console.log('PASS 반려한 글은 미공개 및 정리');

    // 검수 대기 중 보관 기한이 지나면 다음 정리 시각까지도 본문을 보여 주지 않는다.
    phase='만료 전후 정리';
    const third=await upload(134);
    await call(author,'feedback',{...textOnly,id:third});
    db.exec("update ht_care.receipts set expires=clock_timestamp() where id='"+third+"';");
    const checkExpired=async()=>{
      const expired=(await call(author,'status')).items.find(item=>item.id===third);
      assert.equal(expired.state,'expired');
      assert.ok(!expired.reviewText);
      assert.deepEqual((await call(staff,'queue')).items,[]);
    };
    await checkExpired();
    db.exec('select ht_care_ops.cleanup();');
    await checkExpired();
    console.log('PASS 만료된 글은 자동 정리 전후 모두 미표시');
  }finally{db.close()}
}

// 간편 검수 검사도 같은 임시 서버를 사용한다. 이 파일을 직접 실행할 때만 후기 검사를 시작한다.
module.exports={setup};
// 실패했을 때도 후기 본문이나 로그인 정보는 기록하지 않는다.
if(require.main===module)(async()=>{for(const mode of ['individual','grouped','private'])await check(mode)})().catch(error=>{
  console.error('후기 검사 실패',phase,error.name,error.code||'',String(error.stack).match(/check-review-text\.cjs:\d+/g));
  process.exitCode=1;
});
