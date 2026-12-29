'use strict';
// 사용자가 실행할 연습판을 그대로 열어 가입부터 탈퇴까지 확인한다. 로그인 비밀값은 출력하지 않는다.
const assert=require('node:assert/strict');
const {practice}=require('./user-test.cjs');

async function idle(page){
  await page.waitForSelector('#controls:not([inert])');
}
async function press(page,selector,problem=false){
  await page.click(selector);
  await idle(page);
  const error=await page.isVisible('#message.error');
  if(error!==problem)throw Error(selector+' 처리 안내 확인 필요');
}
async function agree(page){
  for(const id of ['masked','consent','sensitive'])await page.check('#'+id);
}
async function fits(page){
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'옆으로 화면 넘침');
}
async function check(){
  let phase='검수자 준비',lose='',uploads=0,decisions=0;
  const test=await practice({
    viewport:{width:1366,height:900},startHome:true,
    // 두 번째는 문구와 숫자가 붙어 있어 판독하기 어려운 원래 사진으로 검사한다.
    compactSample:()=>uploads>0,
    afterReply:({action,reply})=>{
      if(action==='upload')uploads++;
      if(action==='decide')decisions++;
      // 처리 전에 막힌 요청은 성공 후 응답 유실로 세지 않는다.
      if(action!==lose||!reply.ok)return false;
      lose='';
      return true;
    }
  });
  const {member:m,staff:s}=test;
  try{
    // 공개 홈에서 재어 본 로고, 제목과 버튼의 시작점이 서로 다르면 알려 준다.
    const widths=[320,390,768,850,1024,1366,1920];
    phase='홈 글꼴과 버튼 위치';
    // 예시를 바꿔도 연습 사진의 날짜와 총액이 첫 화면에 맞게 채워져야 한다.
    assert.match(await m.innerText('.rc-meta'),/2026\. 01\. 15\./);
    assert.equal(await m.innerText('.rc-total>span:last-child'),'10,000원');
    for(const width of widths){
      await m.setViewportSize({width,height:844});
      await fits(m);
      const home=await m.evaluate(()=>{
        const box=q=>document.querySelector(q).getBoundingClientRect();
        const title=getComputedStyle(document.querySelector('.hero h1'));
        const edges=['header .logo','.hero h1','.hero .primary'].map(q=>box(q).left);
        const stamp=box('.rc-stamp'),total=box('.rc-total>span:last-child');
        return {edges,serif:title.fontFamily,size:title.fontSize,header:box('header').height,
          gap:box('#homeLogin').left-box('header .logo').right,stampGap:total.left-stamp.right};
      });
      assert.equal(home.header,64);
      const start=await m.locator('.receipt-start').boundingBox();
      assert.ok(start&&start.y>0&&start.y+start.height<=844,'홈에서 영수증 접수를 바로 찾을 수 있어야 합니다.');
      assert.match(home.serif,/Noto Serif KR/);
      assert.ok(home.edges.every(x=>Math.abs(x-width*.05)<1),'홈 왼쪽 정렬 확인 필요');
      assert.ok(home.gap>0&&home.stampGap>0,width+'px 홈에서 글자나 도장이 겹칩니다.');
      if(width===1366)assert.equal(home.size,'44.8px');
      if(width===390)assert.equal(home.size,'32px');
    }
    // 가입과 로그인으로 들어가는 길, 휴대폰 메뉴와 홈으로 복귀하는 동작을 실제로 누른다.
    phase='홈 메뉴와 로그인 이동';
    await m.setViewportSize({width:390,height:844});
    // 홈에서 접수를 선택해도 로그인 전에는 사진 입력창이 열리지 않는다.
    await m.click('.receipt-start');
    await m.waitForSelector('#practiceFill');
    assert.ok(await m.isVisible('#guest')&&!await m.isVisible('#file'));
    await m.click('#closeAccount');
    await m.click('header .toggle');
    await m.click('#menu a[href="hospitals.html"]');
    await m.click('[data-area="상동"]');
    assert.equal(await m.locator('[data-clinic]:visible').count(),3);
    await m.click('header .logo');
    await m.click('.strip a[href="price.html#compare"]');
    await m.waitForSelector('#compare');
    await m.click('header .logo');
    await m.click('#homeLogin');
    await m.waitForSelector('#practiceFill');
    assert.equal(await m.getAttribute('#login','aria-pressed'),'true');
    assert.ok(await m.isVisible('#reset'));
    await m.keyboard.press('Escape');
    await m.waitForSelector('#homeSignup');
    await m.click('#homeSignup');
    await m.click('#closeAccount');
    await m.click('#homeSignup');
    await m.waitForSelector('#practiceFill');
    assert.equal(await m.getAttribute('#signup','aria-pressed'),'true');
    assert.equal(await m.isVisible('#reset'),false);
    console.log('PASS 홈 정렬, 명조체, 병원 찾기·비용 비교, 로그인·가입·닫기');
    phase='화면 너비별 가입창';
    for(const width of widths){
      await m.setViewportSize({width,height:844});
      await fits(m);
      const read=await m.evaluate(()=>{
        const box=q=>document.querySelector(q).getBoundingClientRect();
        const labels=Array.from(document.querySelectorAll('#guest .fieldTitle'));
        return {first:box('#username').top,top:box('#guest').top,width:box('main').width,
          center:box('main').left+box('main').width/2,submit:box('#submit').width,input:box('#username').width,
          terms:box('#joinStorage').height,help:labels.every(n=>n.scrollWidth<=n.clientWidth+1)};
      });
      assert.ok(read.terms>0&&read.help,'가입 조건과 보관 안내가 필요합니다.');
      assert.ok(read.first<290&&read.top<160,'회원가입 첫 입력칸이 너무 아래에 있습니다.');
      assert.equal(read.width,width<=600?width:440);
      assert.ok(Math.abs(read.center-width/2)<1,'가입창이 가운데에 있지 않습니다.');
      assert.equal(read.submit,read.input);
    }
    console.log('PASS 가입창 320~1920px 7가지 폭, 입력칸·가입 버튼 위치와 수집 안내 확인');
    for(const [index,width] of [1366,390].entries()){
      const loss=index===1;
      phase=width+'px 가입';
      await m.setViewportSize({width,height:860});
      await m.bringToFront();
      await m.click('#signup');
      if(!loss){
        // 약관과 개인정보 처리방침도 허용된 두 연습 문서로만 열린다.
        for(const href of ['terms','privacy']){
          const popup=m.context().waitForEvent('page');
          await m.click('a[href="/'+href+'.html"]');
          const notice=await popup;
          await notice.waitForSelector('main[data-notice="member-2"]');
          assert.equal(notice.url(),'https://hairtruth.invalid/'+href+'.html');
          await notice.close();
        }
      }
      await m.click('#practiceFill');
      await m.check('#terms');
      await m.check('#privacy');
      await m.selectOption('#ageBand','teen');
      assert.equal(await m.locator('#auth').evaluate(form=>form.checkValidity()),false);
      await m.selectOption('#ageBand','adult');
      assert.equal(await m.isVisible('#guardianDeclared'),false);
      await fits(m);
      await press(m,'#submit');
      assert.equal((await m.textContent('#savedCode')).length,64);
      await press(m,'#saved');
      assert.equal(await m.locator('#items article').count(),0);
      assert.equal(await m.isVisible('#file'),false);
      assert.equal(await m.isVisible('#review'),false);
      // 새로 만든 회원 연습판에서도 전국 19곳과 기존 6곳을 비교할 수 있다.
      assert.equal(await m.locator('[data-compare-id]').count(),25);
      await fits(m);
      phase=width+'px 동의 초기화';
      await press(m,'#toUpload');
      // 세 화면이 겹치지 않고 현재 메뉴만 보이는지 확인한다.
      assert.equal(await m.getAttribute('#toUpload','aria-current'),'page');
      assert.equal(await m.isVisible('#history'),false);
      assert.equal(await m.isVisible('#comparison'),false);
      await m.click('#practiceSample');
      await m.waitForSelector('#upload');
      await idle(m);
      await m.selectOption('#clinic','1');
      await agree(m);
      // 다른 메뉴로 이동을 취소하면 전송 전의 선택이 유지되고, 확인하면 사진과 동의가 지워져야 한다.
      m.once('dialog',dialog=>dialog.dismiss());
      await m.click('#toHistory');
      assert.ok(await m.isVisible('#upload'));
      assert.ok(await m.isChecked('#consent'));
      m.once('dialog',dialog=>dialog.accept());
      await press(m,'#toHistory');
      assert.ok(await m.isVisible('#history'));
      await press(m,'#toUpload');
      assert.equal(await m.isVisible('#upload'),false);
      for(const id of ['masked','consent','sensitive'])assert.equal(await m.isChecked('#'+id),false);
      await m.click('#practiceSample');
      await m.waitForSelector('#upload');
      await idle(m);
      await m.selectOption('#clinic','1');
      await agree(m);
      await m.selectOption('#clinic','2');
      for(const id of ['masked','consent','sensitive'])assert.equal(await m.isChecked('#'+id),false);
      await agree(m);
      await fits(m);
      phase=width+'px 두 번 접수 및 응답 유실';
      if(loss)lose='upload';
      // 같은 순간에 두 번 눌러도 한 번만 접수되고, 답이 없어도 자동으로 재전송되지 않아야 한다.
      await m.evaluate(()=>{const b=document.getElementById('send');b.click();b.click()});
      await idle(m);
      assert.equal(lose,'');
      assert.equal(uploads,index+1);
      if(loss){
        assert.match(await m.textContent('#message'),/확인하지 못했어요/);
        await press(m,'#refresh');
      }
      assert.equal(await m.locator('#items article').count(),1);
      assert.equal(await m.isVisible('#history'),true);
      assert.equal(await m.isVisible('#submission'),false);
      assert.equal(await m.locator('#recentReceipts .recentLine').count(),1);
      await fits(m);
      // 직접 해 볼 순서대로 검수 요청 전에는 검수자도 이 사진을 볼 수 없는지 확인한다.
      phase=width+'px 비공개 접수';
      await m.click('#switchRole');
      // 이전에 비용을 비교하고 있었어도 검수 메뉴로 돌아오면 대기 건만 보여야 한다.
      await press(s,'#toReview');
      await press(s,'#queueRefresh');
      assert.equal(await s.isVisible('#comparison'),false);
      assert.equal(await s.locator('#queue .inspect').count(),0);
      await s.click('#switchRole');
      await press(m,'#toHistory');
      const row='#items [data-state="private"] ';
      assert.equal(await m.locator(row+'.choice').count(),1);
      // 비공개 내역은 검수 요청을 펼치기 전까지 선택과 동의를 묻지 않는다.
      assert.equal(await m.isVisible(row+'.choice'),false);
      await m.click(row+'details.reviewDraft summary');
      // 글 없이 요청하면 쓰던 칸으로, 동의를 누락하면 해당 체크박스로 돌아온다.
      await press(m,row+'.feedback',true);
      assert.equal(await m.locator(row+'.reviewText:focus[aria-invalid=true]').count(),1);
      await m.selectOption(row+'.choice','1');
      await m.check(row+'.share');
      await press(m,row+'.feedback',true);
      assert.equal(await m.locator(row+'.choice').count(),1);
      assert.equal(await m.locator(row+'.priceConsent:focus[aria-invalid=true]').count(),1);
      assert.equal(await m.locator(row+'.reviewError').count(),1);
      await m.check(row+'.priceConsent');
      assert.equal(await m.locator(row+'.reviewError').count(),0);
      await press(m,row+'.feedback');
      assert.equal(await m.locator('#items [data-state="pending"]').count(),1);
      phase=width+'px 승인 전후';
      await m.click('#switchRole');
      if(loss){
        // 첫 회의 검수가 끝나고 잠그면 추가 인증 전에는 대기 사진이 보이지 않는다.
        phase=width+'px 검수 잠금';
        await press(s,'#lockReview');
        assert.equal(await s.isVisible('#review'),false);
        phase=width+'px 검수 다시 열기';
        await s.click('#practiceVerify');
        // 빠른 PC에서는 앞서 쓴 30초 번호의 유효 구간 안에 돌아올 수도 있다.
        await s.waitForFunction(()=>!document.getElementById('practiceVerify').disabled);
        if((await s.textContent('#practiceVerify')).includes('30초')){
          await new Promise(resolve=>setTimeout(resolve,30100-Date.now()%30000));
          await s.click('#practiceVerify');
        }
        await s.waitForSelector('#review');
        await idle(s);
      }
      phase=width+'px 검수 사진 열기';
      await press(s,'#queueRefresh');
      assert.equal(await s.locator('#queue .inspect').count(),1);
      await press(s,'#toCompare');
      assert.doesNotMatch(await s.innerText('#comparison'),/10,000원/);
      await press(s,'#toReview');
      await press(s,'#queue .inspect');
      // 좁은 화면에서도 월과 총액을 직접 고칠 수 있어야 한다.
      if(loss){
        for(const width of [320,390,850]){
          await s.setViewportSize({width,height:844});
          await fits(s);
          assert.ok(await s.isVisible('#reviewMonth')&&await s.isVisible('#total'));
        }
        await s.setViewportSize({width:390,height:844});
      }
      assert.equal(await s.inputValue('#reviewClinic'),'2');
      // 자동 판독이 실패한 경우에도 금액을 짐작해서 승인하지 않고 사진을 직접 대조한다.
      if(loss){
        const month=await s.inputValue('#reviewMonth'),amount=await s.inputValue('#total');
        if(!month)await s.fill('#reviewMonth','2026-01');
        if(!amount)await s.fill('#total','10000');
        console.log('간격이 좁은 사진에서 직접 확인한 값',!month?'결제 월':'',!amount?'총액':'');
      }
      assert.equal(await s.inputValue('#reviewMonth'),'2026-01');
      assert.equal(await s.inputValue('#total'),'10000');
      // 선택 항목에 이번 결제액보다 1원을 더 쓴 경우 막히고, 전부 비워도 등록되는지 확인한다.
      phase=width+'px 잘못된 비용 차단과 승인';
      assert.equal(await s.isVisible('#visit'),false);
      await s.selectOption('#visitType','consult');
      await press(s,'#extraCosts summary');
      await s.fill('#visit','10001');
      await s.check('#checked');
      await press(s,'#approve',true);
      assert.equal(decisions,index);
      assert.match(await s.textContent('#costSummary'),/1원/);
      await s.fill('#visit','');
      assert.equal(await s.isChecked('#checked'),false);
      await s.check('#checked');
      await press(s,'#approve');
      assert.equal(decisions,index+1);
      await press(s,'#toCompare');
      assert.match(await s.innerText('#comparison'),/10,000원/);
      await s.click('#switchRole');
      await press(m,'#toHistory');
      assert.equal(await m.locator('#items .showPhoto').count(),0);
      await press(m,'#toCompare');
      assert.match(await m.innerText('#comparison'),/10,000원/);
      await fits(m);
      // 두 번째 병원을 선택하면 같은 표에서 두 곳을 비교할 수 있다.
      assert.equal(await m.isVisible('#history'),false);
      assert.equal(await m.getAttribute('#toCompare','aria-current'),'page');
      await m.click('.cp-choice[aria-pressed="false"]');
      assert.equal(await m.locator('.cp-table thead th').count(),3);
      if(width===390){
        // 휴대폰에서 결과로 바로 내려가면 표 제목이 화면 안에 보여야 한다.
        await m.click('.cp-jump');
        assert.ok(await m.locator('.cp-table caption').evaluate(n=>n.getBoundingClientRect().top<innerHeight));
      }
      await fits(m);
      phase=width+'px 공개 철회·기록 삭제';
      await press(m,'#toHistory');
      m.once('dialog',dialog=>dialog.dismiss());
      await press(m,'#items .unshare');
      await press(m,'#toCompare');
      assert.match(await m.innerText('#comparison'),/10,000원/);
      await press(m,'#toHistory');
      m.once('dialog',dialog=>dialog.accept());
      await press(m,'#items .unshare');
      assert.match(await m.innerText('#items'),/10,000원/);
      await press(m,'#toCompare');
      assert.doesNotMatch(await m.innerText('#comparison'),/10,000원/);
      await m.click('#switchRole');
      await press(s,'#toCompare');
      assert.doesNotMatch(await s.innerText('#comparison'),/10,000원/);
      await s.click('#switchRole');
      m.once('dialog',dialog=>dialog.accept());
      await press(m,'#toHistory');
      await press(m,'#items .remove');
      assert.equal(await m.locator('#recentReceipts .recentLine').count(),0);
      assert.equal(await m.locator('#items article').count(),0);
      phase=width+'px 탈퇴';
      await m.click('#manage');
      await m.click('#practicePassword');
      if(loss)lose='withdraw';
      m.once('dialog',dialog=>dialog.accept());
      await press(m,'#withdraw',loss);
      assert.equal(lose,'');
      assert.ok(await m.isVisible('#guest'));
      assert.equal(await m.textContent('#account'),'');
      if(loss)assert.match(await m.textContent('#message'),/탈퇴 결과/);
      await m.click('#practiceFill');
      await press(m,'#submit',true);
      assert.equal(await m.isVisible('#member'),false);
      console.log('PASS',width+'px 가입·이중 클릭·공개 동의·1원 초과 차단·총액만 승인·철회·삭제·탈퇴',loss?'접수 및 탈퇴 응답 유실 포함':'정상 연결');
    }
    assert.deepEqual(test.errors,[]);
  }catch(e){
    const line=e.stack?.match(/check-user-test\.cjs:\d+/)?.[0];
    console.error('연습 확인 실패',phase,line,e.name,e.name==='TimeoutError'?'화면 대기 시간 초과':e.message.slice(0,110));
    throw e;
  }finally{await test.close()}
}
module.exports={check};
if(require.main===module)check().catch(()=>{process.exitCode=1});
