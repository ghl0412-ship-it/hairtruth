'use strict';
// 모두 이 PC에서 검증한다. 실제 서버를 지정하는 옵션이나 외부 알림 명령은 받지 않는다.
const path=require('node:path');
const {spawn}=require('node:child_process');
const root=path.join(__dirname,'..');
const checks=[
  ['scripts/static-check.mjs'],['--check','shared.js'],['scripts/check-pages.mjs'],
  ['scripts/check-directory.cjs'],['scripts/check-service.cjs'],
  // 기존 지도와 자가진단이 다른 화면 변경 뒤에도 실제 브라우저에서 열리는지 봅니다.
  ['scripts/check-national.cjs'],['scripts/check-self-check.cjs'],
  ...['check-site-journey','check-step3','check-upgrade','check-service-db','check-comparison','check-moderation',
      'check-photo-privacy','check-care-photo','check-care-preview','check-care','check-care-db',
      'check-care-operations','check-restore','check-monitor','check-receipt-lab','care-ocr-test']
    .map(name=>['server/'+name+'.cjs']),
  ['server/check-care-print.cjs','--cross'],['server/check-care-holdout.cjs'],['server/check-care-variants.cjs'],
  ...['check','check-stage','check-free','check-cloud','check-site-mode','check-hosted','check-bundle',
      'check-archive','check-ops-loop','check-field-lab','check-display',
      // 실제 회원을 받지 않고도 신고·철회 복원, 경보 재전송, 두 사람 확인표를 다시 검증한다.
      'check-hosted-restore','check-delivery','check-field-report',
      // 예약 작업이 켜지는 과정과 실제 표시될 약관·처리방침의 일치 여부도 확인한다.
      'check-schedule','check-notices',
      // 직접 쓴 후기가 동의와 승인 없이 공개되지 않는지 확인한다.
      'check-review-text',
      // 금액 한 칸만으로 승인하고, 비교할 수 있는 진료 건만 평균에 쓰는지 확인한다.
      'check-simple-price',
      // 요청 처리 순서가 바뀌거나 응답만 사라져도 중복 승인되지 않는지 연습용 창까지 검사한다.
      'check-review-races','check-user-test',
      // 작성자와 다른 회원의 창을 분리해 승인 전부터 등록·공개 철회까지 확인한다.
      // 처음 가입한 회원의 한 건과 두 병원의 후기를 함께 읽는 경우를 모두 확인한다.
      'check-registration','check-compare-reviews',
      // 연습용 질문과 답변은 다른 회원의 글을 바꾸지 못하는지 서버와 화면 양쪽에서 검사합니다.
      'check-questions-db','check-questions',
      // 고친 금액·결제 월을 검수자가 다시 확인해야만 승인 요청이 전달되는지 검사한다.
      'check-review-difference',
      // 화면을 가렸다가 돌아온 회원과 오래된 목록을 보고 있던 검수자도 같은 결과를 보는지 확인한다.
      'check-member-usability','check-queue-refresh','check-reading',
      // 학습된 한글 모델과 브라우저의 재판독을 함께 확인한다. 외부 로그인은 모두 가상 응답만 사용한다.
      // 오프라인 실물 확인 창은 자동으로 만든 입력으로 검사한다. 공개 비용표는 별도 검사에만 사용한다.
      'check-pretrained','check-reader-ui','check-real-receipt','check-social-provider','check-social-login','check-social-screen']
    .map(name=>['server/'+name+'.cjs']),
  // 연습 실행 파일과 같은 동작을 창 없이 검사한다. 별도로 보관하는 공개 비용표는 필요 없다.
  ['server/try-member.cjs','--check'],['server/preview-reviewer.cjs','--check'],
  // 배포 전 안내에서 두 연습 탭으로 전환하고 실제 미확인 항목을 확인할 수 있어야 한다.
  ['server/owner-check.cjs','--check'],
  // 예전 PC·인증서·임시 DB 화면도 공통 메뉴를 공유한다. 운영 서버 연결 옵션은 사용하지 않는다.
  ['server/browser-check.cjs'],['server/browser-check.cjs','--stage'],['server/browser-check.cjs','--pg']
];
// 오래 걸리는 브라우저와 DB가 한꺼번에 몰리지 않도록 두 줄로만 나눠 검사한다.
let next=0;
const failed=[];
async function run(){
  while(next<checks.length){
    const args=checks[next++],label=args.join(' ');
    console.log('시작',label);
    const ok=await new Promise(resolve=>{
      const child=spawn(process.execPath,args,{cwd:root,windowsHide:true,stdio:'inherit'});
      child.once('error',()=>resolve(false));
      child.once('close',code=>resolve(code===0));
    });
    console.log(ok?'통과':'실패',label);
    if(!ok)failed.push(label);
  }
}
// 하나가 실패해도 나머지 검사까지 마친 뒤, 실패한 항목과 전체 결과를 한 번에 보여준다.
Promise.all([run(),run()]).then(()=>{
  console.log('로컬 사전 검사',checks.length-failed.length+'/'+checks.length,'통과');
  if(failed.length){
    console.error('재확인할 항목',failed);
    process.exitCode=1;
  }
});
