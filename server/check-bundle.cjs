'use strict';
// 공개용 폴더에 서버 코드나 시험 데이터가 섞이지 않았는지 실제 조립 결과를 다시 읽어 확인한다.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {prepare,readiness,schema,releaseSettings,releaseFiles,reviewForm,reviewFiles,seoulDay}=require('./prepare-release.cjs');
const {verifySnapshot,selectPublic}=require('./export-public.cjs');
const {projectURL}=require('./hosted-member.mjs');
const {sitePages}=require('./care-site.cjs');
const {documents}=require('./member-notices.cjs');
const actual=releaseSettings();
// 저장소에 연락처나 운영용 주소가 들어가면 외부에 올리기 전에 멈춘다.
const sharedSettings=JSON.parse(fs.readFileSync(path.join(__dirname,'release-settings.json'),'utf8'));
for(const field of ['project','operator','privacyOfficer','contact']){
  assert.equal(sharedSettings[field]===null,true,'개인 설정을 비공개 폴더로 옮겨 주세요. '+field);
}
// 아래는 형식 검사용 가상 값이다. 외부로 연결하거나 설정 파일을 바꾸지 않는다.
const settings={
  operator:'가상 담당자',contact:'preview@example.invalid',effectiveDate:'2026-12-26',age:14,
  privacyOfficer:'가상 담당자',visibility:'grouped',backupPolicy:'모의 파기 안내',transfers:'모의 이전 안내',processingPartners:'가상 업체 안내',
  project:'aaaaaaaaaaaaaaaaaaaa',verified:{policy:true,intake:true,infrastructure:true,recovery:true,operations:true,field:true}
};
const docs=documents(settings),draft=docs[0];
// 문서 완성도와 실제 공개 조건을 따로 확인한다. 가상 값 하나 때문에 다른 검사가 거짓 통과하면 안 된다.
assert.deepEqual(reviewForm(settings),[]);
assert.ok(readiness(settings).some(item=>item.includes('예시 문구')));
// 개별 모의 값도 하나씩 걸러야 한다. 이 값들은 메모리 안에서 비교할 뿐 연락하거나 저장하지 않는다.
const form={...settings,operator:'운영 담당',privacyOfficer:'정보 담당',contact:'contact@hairtruth.kr',
  project:'abcdefghij0123456789',effectiveDate:seoulDay(),processingPartners:'관리 업체 안내',
  transfers:'이전 절차 안내',backupPolicy:'파기 절차 안내'};
assert.deepEqual(readiness(form),[]);
for(const field of ['operator','privacyOfficer','contact','project','processingPartners','transfers','backupPolicy']){
  assert.ok(readiness({...form,[field]:settings[field]}).some(item=>item.includes('예시 문구')),field);
}
for(const change of [{exercise:true},{mock:true},{demo:true},{contact:'tester@example.org'}])
  assert.ok(readiness({...form,...change}).some(item=>item.includes('예시 문구')));
assert.ok(reviewForm({...settings,privacyOfficer:null}).length);
assert.ok(reviewForm({...settings,visibility:null}).length);
// 설정에 단일 값 대신 목록이 잘못 들어오면 두 문서 모두 초안으로 남긴다.
assert.ok(documents({...settings,visibility:['grouped']}).every(html=>html.includes('비공개 검토안')));
assert.ok(reviewForm({...settings,transfers:null}).length);
assert.deepEqual(reviewForm(settings,docs),[]);
// 한국 날짜로 자정이 되기 전까지는 준비가 끝나도 접수를 열 수 없다.
assert.equal(seoulDay(new Date('2028-02-28T14:59:59Z')),'2028-02-28');
assert.equal(seoulDay(new Date('2028-02-28T15:00:00Z')),'2028-02-29');
assert.ok(readiness({...settings,effectiveDate:'9999-12-31'}).some(item=>item.includes('시행일 도래')));
assert.ok(!readiness({...settings,effectiveDate:seoulDay()}).some(item=>item.includes('시행일 도래')));
// 같은 날짜라도 문서 종류나 공개 방식이 바뀌면 회원 페이지를 열어선 안 된다.
assert.ok(reviewForm(settings,[docs[0],docs[0]]).length);
assert.ok(reviewForm({...settings,visibility:'individual'},docs).length);
assert.ok(reviewForm(settings,[docs[0],docs[1].replace('만 14세부터','만 12세부터')]).length);
assert.ok(reviewForm(settings,[draft,draft+'검토안']).length);
assert.ok(reviewForm({...settings,verified:{...settings.verified,policy:'false'}},docs).length);
assert.ok(reviewForm({...settings,age:null},docs).length);
assert.ok(reviewForm({...settings,age:13},docs).length);
assert.ok(reviewForm({...settings,age:19},docs).length);
assert.ok(reviewForm({...settings,effectiveDate:'2026-02-30'},docs).length);
assert.throws(()=>projectURL([settings.project]));
assert.throws(()=>projectURL('czvwbhureqzcdbobtmfz'));
const {folder,missing}=prepare();
const current=releaseFiles();
verifySnapshot(folder,current.files);
if(missing.length)assert.throws(()=>selectPublic(current.files),/미확인/);
else assert.equal(selectPublic(current.files).size,18);
// 준비 후 파일이 바뀌거나 한 개라도 많거나 적을 때 통과시키지 않는다. 원본은 수정하지 않는다.
for(const simulate of [
  files=>files.set('public/index.html','변경'),
  files=>files.delete('public/site.css'),
  files=>files.set('public/private.sql','예외 파일'),
  files=>files.set('private/initialize.sql','변경')
]){
  const copy=new Map(current.files);
  simulate(copy);
  assert.throws(()=>verifySnapshot(folder,copy),/준비본 파일/);
}
// 회원 화면이 열린 형태를 별도로 조립한다. 시험본은 메모리에만 두고 실제 추출 대상에서 차단한다.
const {files:demo,missing:incomplete}=reviewFiles();
assert.deepEqual(incomplete,[]);
assert.equal([...demo.keys()].filter(name=>name.startsWith('public/')).length,18);
assert.throws(()=>selectPublic(demo),/연습용/);
const {ocrName,buildOcr}=require('./ocr-bundle.cjs');
assert.equal(ocrName,'receipt-korean-v1.js');
assert.ok(demo.get('public/'+ocrName)===buildOcr());
const sampleAccount=demo.get('public/account.html');
// 실습용 생성기를 포함하지 않고 실제 회원이 선택할 사진 입력칸만 남긴다.
assert.doesNotMatch(sampleAccount,/id="(?:sample|pharmacy)"|function (?:sample|careText)\(|preview\(sample\(/);
assert.match(sampleAccount,/id="file" type="file"/);
assert.ok(sampleAccount.includes("connect-src 'none'"));
assert.ok(sampleAccount.includes("worker-src 'self'")&&sampleAccount.includes(ocrName),
  '검수 화면에서 판독 도구를 같은 사이트 주소로 불러와야 합니다.');
assert.match(demo.get('private/supabase/functions/ht-member/index.ts'),/__UNCONFIGURED__/);
for(const name of ['privacy.html','terms.html']){
  assert.ok(demo.get('public/'+name)===demo.get('private/notices/'+name));
  assert.match(demo.get('public/'+name),/직접 작성은 선택이며 최대 300자/);
}
for(const page of ['index','hospitals','guide','price','ranking','qa','reviews'])
  assert.match(demo.get('public/'+page+'.html'),/href="\/account\.html"/);
// 실제 배포가 없어도 추출기가 공개 목록만 허용하는지 내용 없는 모형으로 확인한다.
const model=new Map([...demo.keys()].map(name=>[name,'파일 종류 검사']));
model.set('status.json',JSON.stringify({deployed:false,memberPageIncluded:true,missing:[]}));
assert.equal(selectPublic(model).size,18);
assert.ok(!selectPublic(model).has('initialize.sql'));
assert.throws(()=>selectPublic(new Map(model).set('public/extra.txt','검사')),/공개 파일 목록/);
// 로그인 제공 업체와 통신하는 서버 파일을 공개 폴더로 옮겨도 내보내지 않는다.
assert.throws(()=>selectPublic(new Map(model).set('public/social-provider.mjs','검사')),/공개 파일 목록/);
assert.throws(()=>selectPublic(new Map(model).set('public/account.html','test@example.invalid')),/비공개 정보/);
console.log('PASS 시행일·모의 값 차단, 가상 18개 조립, 승인 전 추출 거절, 누락·추가·변경 차단');
const read=file=>fs.readFileSync(path.join(folder,file),'utf8');
const info=JSON.parse(read('status.json'));
assert.deepEqual(info,{deployed:false,memberPageIncluded:!missing.length,missing});
const pages=sitePages(missing.length?'closed':'member',actual.visibility??'private');
// 2개 문서는 회원이 열리기 전까지 비공개 사본과 공개 홈페이지를 구분한다.
for(const [i,file] of ['terms.html','privacy.html'].entries()){
  const generated=documents(actual)[i];
  assert.ok(read('private/notices/'+file)===generated);
  // 공개 전 검토본에는 설정한 연락처가 반영되어야 한다. 검사 로그에는 개인정보를 출력하지 않는다.
  if(actual.contact)assert.ok(generated.includes(actual.contact));
  if(!missing.length)pages.get(file).body=generated;
}
const expected=[...pages.keys()];
if(!missing.length)expected.push('account.html',ocrName);
assert.deepEqual(fs.readdirSync(path.join(folder,'public')).sort(),expected.sort());
for(const file of expected){
  const text=read('public/'+file);
  if(pages.has(file))assert.ok(text===pages.get(file).body);
  if(file===ocrName)assert.ok(text===buildOcr());
  // 잘못된 내용이 있더라도 운영자 연락처나 파일 전체를 실패 로그에 남기지 않는다.
  assert.ok(!/sb_secret_|HT_SCOPE_KEY|SUPABASE_SECRET_KEYS|czvwbhureqzcdbobtmfz|<script[^>]+src=["'](?:https?:)?\/\//i.test(text),file);
  if(missing.length)assert.ok(!/href=["']\/?account(?:\.html)?["']/i.test(text),file);
  if(missing.length&&actual.contact)assert.ok(!text.includes(actual.contact),'공개 전 연락처 포함 여부 확인 필요');
  if(missing.length&&actual.project)assert.ok(!text.includes(actual.project),'공개 전 프로젝트 주소 포함 여부 확인 필요');
}
// 사전 조회는 읽기만 허용한다. 서버 설치 파일과 섞인 경우에는 준비본을 거절한다.
const precheck=read('private/precheck-readonly.sql').replace(/--[^\n]*/g,'').trim();
assert.match(precheck,/^select\b[^;]+;$/i);
assert.doesNotMatch(precheck,/\b(?:create|delete|insert|update|alter|drop|truncate|grant|revoke|into|call)\b/i);
// 1개 설치본, 1개 예약, 필요한 모듈만 허용한다. 설치 자체는 실행하지 않는다.
const sql=read('private/initialize.sql');
assert.ok(sql===schema(actual.visibility??'private'));
assert.equal(sql.match(/cron\.schedule\(/g)?.length,1);
// 운영 후보 SQL은 새 DB 승인 확인 뒤에만 예약 기능을 준비하고, 자동 정리가 등록되지 않으면 중단한다.
assert.ok(sql.indexOf('ht.install_target')<sql.indexOf('create extension pg_cron'));
assert.match(sql,/from cron\.job where jobname='ht_care_purge_v1' and active/);
assert.match(sql,/ht\.install_target/);
assert.match(sql,/ht_care_ops\.cleanup\(\);/);
const base='private/supabase/functions/ht-member/';
const functions=fs.readdirSync(path.join(folder,base));
assert.deepEqual(functions.sort(),['care-handler.mjs','care-ocr.mjs','care-portal.mjs','care-samples.mjs','hosted-member.mjs','index.ts','social-provider.mjs']);
for(const item of functions){
  const body=read(base+item);
  for(const [,name] of body.matchAll(/from ['"]\.\/([^'"]+)['"]/g))assert.ok(functions.includes(name));
}
// 내보낸 서버 시작 파일까지 임시 실행한다. 웹서버 대신 처리 함수만 받고 실제 환경 변수는 읽지 않는다.
async function smoke(){
  const {pathToFileURL}=require('node:url');
  let handle,outbound=0;
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>{outbound++;throw Error('사전 검사 중 외부 요청 금지')};
  // 환경 변수를 실제로 읽지 않는다. 설정이 하나도 없거나 전용 서버가 바뀐 두 경우를 검사한다.
  const fake={};
  globalThis.Deno={env:{get:name=>fake[name]},serve:fn=>{handle=fn}};
  try{
    await import(pathToFileURL(path.join(folder,base,'index.ts')).href);
    assert.equal(typeof handle,'function');
    const reply=await handle(new Request('https://example.invalid/ht-member',{
      method:'POST',headers:{origin:'https://hairtruth.kr','content-type':'application/json'},body:'{}'
    }));
    assert.equal(reply.status,503);
    const other=actual.project==='b'.repeat(20)?'c'.repeat(20):'b'.repeat(20);
    Object.assign(fake,{HT_RELEASE:'approved-v1',HT_INTAKE:'open',HT_PROJECT:other,SB_REGION:'ap-northeast-2',
      SUPABASE_URL:projectURL(other),HT_TRUSTED_IP_HEADER:'x-test-ip',HT_SCOPE_KEY:'a'.repeat(64),
      SUPABASE_SECRET_KEYS:JSON.stringify({default:'sb_secret_'+'d'.repeat(30)})});
    const wrongTarget=await handle(new Request('https://example.invalid/ht-member',{
      method:'POST',headers:{origin:'https://hairtruth.kr','content-type':'application/json','x-test-ip':'192.0.2.123'},
      body:JSON.stringify({action:'status',token:'c'.repeat(64)})
    }));
    assert.equal(wrongTarget.status,503);
    assert.equal(outbound,0);
  }finally{
    delete globalThis.Deno;
    globalThis.fetch=originalFetch;
  }
  console.log('PASS 공개 파일',expected.length,'개와 서버 분리, 회원 화면 포함',info.memberPageIncluded,'미확인',missing.length,'개');
  console.log('PASS 조립된 시작 파일과 모듈을 Node에서 읽고 미설정·다른 프로젝트 연결을 거절함. 외부 요청 0건');
}
smoke().catch(error=>{console.error(error);process.exitCode=1});
