'use strict';
// 점검한 준비본에서 홈페이지 파일만 새 폴더로 분리한다. 인터넷 연결이나 게시 기능은 없다.
const fs=require('node:fs'),path=require('node:path');
const {releaseFiles}=require('./prepare-release.cjs');
const work=path.resolve(__dirname,'..','..','work');
// 조립 단계에서 실수로 파일을 더 넣더라도 아래에 없는 파일은 공개 대상이 될 수 없다.
const allowed=['index.html','guide.html','hospitals.html','price.html','qa.html','ranking.html','reviews.html',
  'privacy.html','terms.html','account.html','shared.js','price-data-status.js','analytics-events.js','site.css',
  'CNAME','robots.txt','sitemap.xml','receipt-korean-v1.js'];

// 완료 표시만 고쳐도 통과할 수 없도록 현재 설정과 소스에서 다시 만든 원본 전체와 대조한다.
function verifySnapshot(folder,files){
  const fail=()=>{throw Error('준비본 파일이 달라졌어요. 새 준비본으로 다시 검사하세요.')};
  function check(dir,prefix){
    const stat=fs.lstatSync(dir);
    if(stat.isSymbolicLink()||!stat.isDirectory())fail();
    const children=new Set();
    for(const name of files.keys()){
      if(name.startsWith(prefix))children.add(name.slice(prefix.length).split('/')[0]);
    }
    const actual=fs.readdirSync(dir);
    if(actual.length!==children.size)fail();
    for(const name of actual){
      if(!children.has(name))fail();
      const full=path.join(dir,name),key=prefix+name;
      if(!files.has(key)){check(full,key+'/');continue}
      const item=fs.lstatSync(full);
      if(!item.isFile()||item.isSymbolicLink())fail();
      const expected=Buffer.from(files.get(key),'utf8');
      if(item.size!==expected.length||!fs.readFileSync(full).equals(expected))fail();
    }
  }
  check(folder,'');
}
// 경로가 다른 파일이나 연습용 상태표는 공개 대상에서 제외한다. 일치하지 않으면 내보내기를 멈춘다.
function selectPublic(files){
  const status=JSON.parse(files.get('status.json'));
  if(Object.hasOwn(status,'exercise')||status.deployed!==false||status.memberPageIncluded!==true||
      !Array.isArray(status.missing)||status.missing.length)throw Error('미확인 항목이나 연습용 자료가 있어요.');
  // 소셜 로그인 연결 파일은 회원 서버에만 둔다. 빠지거나 공개 폴더에 섞인 경우 중단한다.
  if(!files.has('private/supabase/functions/ht-member/social-provider.mjs'))
    throw Error('회원 서버의 소셜 로그인 연결 파일이 빠졌어요.');
  const names=[...files.keys()].filter(name=>name.startsWith('public/'));
  if(names.length!==allowed.length||!allowed.every(file=>files.has('public/'+file)))
    throw Error('공개 파일 목록을 확인하세요.');
  const output=new Map();
  for(const file of allowed){
    const body=files.get('public/'+file);
    // 비밀번호나 서버 비밀값 원문은 경고 문구에도 남기지 않는다.
    if(!body||/sb_secret_|HT_SCOPE_KEY|SUPABASE_SECRET_KEYS|__HT_PROJECT__|example\.invalid|czvwbhureqzcdbobtmfz/i.test(body))
      throw Error('시험용 주소나 비공개 정보가 섞이지 않았는지 확인하세요.');
    output.set(file,body);
  }
  return output;
}

function extract(args){
  if(args.length!==1||!/^ht-preflight-[a-zA-Z0-9]{6}$/.test(args[0]))
    throw Error('검사할 준비본의 폴더 이름 한 개를 지정하세요.');
  if(fs.lstatSync(work).isSymbolicLink())throw Error('작업 폴더의 위치를 확인하세요.');
  const {files,missing}=releaseFiles();
  if(missing.length)throw Error('운영 확인이 '+missing.length+'개 남아 새 공개 폴더를 만들지 않았어요.');
  const output=selectPublic(files);
  verifySnapshot(path.join(work,args[0]),files);
  // 대조가 끝난 뒤 파일이 바뀌어도 영향을 받지 않게 이미 검사한 메모리 속 내용만 쓴다.
  const temp=fs.mkdtempSync(path.join(work,'ht-checking-'));
  for(const [file,body] of output)fs.writeFileSync(path.join(temp,file),body,{flag:'wx'});
  verifySnapshot(temp,output);
  // 모두 저장됐을 때만 최종 이름으로 바꾼다. 이전 사본을 덮어쓰지 않는다.
  const final=path.join(work,'ht-public-'+temp.slice(-6));
  if(fs.existsSync(final))throw Error('다른 사본이 있어요. 폴더 이름을 확인하세요.');
  fs.renameSync(temp,final);
  console.log('공개 후보',output.size,'개 확인 완료. 인터넷 게시 없음.',final);
}
module.exports={verifySnapshot,selectPublic};
if(require.main===module){
  try{extract(process.argv.slice(2))}
  catch(error){
    console.error(error.code?'준비본을 읽거나 분리하지 못했어요. 작업 폴더를 확인하세요.':error.message);
    process.exitCode=1;
  }
}
