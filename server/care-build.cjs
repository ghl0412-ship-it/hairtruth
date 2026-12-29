'use strict';
const fs=require('node:fs'),path=require('node:path');
// 서드파티 스크립트를 내려받지 않는다. 임시 브라우저 파일에 인증 정보는 넣지 않는다.
module.exports=function build({files=false,local=false,service=false,examples=true}={}){
  if(service&&!local)throw Error('개발판은 이 PC에서만 열 수 있어요.');
  const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
  // 영수증을 만들어 주는 도구와 버튼은 PC 실습 화면에서만 필요하다.
  // 회원 화면에서는 버튼을 숨겨 두는 것만으로 끝내지 않고 생성 코드까지 제외한다.
  const modules=['care-photo.mjs'];
  if(examples)modules.push('care-samples.mjs');
  modules.push('care-client.mjs');
  const libs=modules.map(name=>
    read(name).replace(/^export (?=(async )?function )/gm,'')).join('\n');
  if(/<\/script|^import /im.test(libs))throw Error('검사 화면 모듈 확인 필요');
  const fields=(examples?'sample, ':'')+'preparePhoto, drawPhoto, maskPhoto, exportPhoto';
  const bundle='const {api, '+fields+'}=(()=>{\n'+libs+
    '\nreturn {api:makeClient(), '+fields+'};})();';
  let html=read('care-page.html').replace('/*BUNDLE*/',()=>bundle);
  if(!examples)html=html
    .replace(/<div class="row samples">[^\r\n]*?<\/div>/,'')
    .replace("$('sample').onclick=()=>preview(sample(0));",'')
    .replace("$('pharmacy').onclick=()=>preview(sample(1));",'');
  // 병원별 가격 모듈은 이 PC에만 연결한 개발판에서만 켠다. 별도 인터넷 요청은 없다.
  if(service){
    const comparison=read('care-comparison.mjs').replace(/^export function /gm,'function ');
    if(/<\/script|^import /im.test(comparison)||!html.includes('const serviceMode=false;'))throw Error('가격 화면 확인 필요');
    html=html.replace('const serviceMode=false;',()=>comparison+'\nconst serviceMode=true;');
  }
  if(!html.includes('api:makeClient()'))throw Error('검사 화면 연결 실패');
  if(local)html=html.replace('api:makeClient()','api:makeClient(true)')
    .replace('connect-src https://czvwbhureqzcdbobtmfz.supabase.co',"connect-src 'self'")
    .replaceAll('서울 시험 서버','PC 미리보기').replaceAll('서울 서버','이 PC의 임시 저장소')
    .replace('가상 계정과 자료는 시험 시작 후 최대 24시간 안에 정리돼요.',
      '시험 계정과 자료는 미리보기 시작 후 최대 24시간 동안 사용할 수 있어요. 검은 실행 창에서 Ctrl+C를 누르면 더 일찍 정리돼요.');
  return files?html.replace('const allowFiles=false;','const allowFiles=true;'):html;
};
