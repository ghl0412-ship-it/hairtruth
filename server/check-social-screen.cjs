'use strict';
// 사용자에게 창을 띄우지 않는다. 테스트 브라우저의 인증 요청을 내부에서 처리하고 실제 사이트에는 보내지 않는다.
const assert=require('node:assert/strict');
const {practice}=require('./user-test.cjs');
const endpoints={naver:'https://nid.naver.com/oauth2.0/authorize',google:'https://accounts.google.com/o/oauth2/v2/auth',
  kakao:'https://kauth.kakao.com/oauth/authorize'};
let mode='link',visited=0,confirmed=0,phase='준비';
const socialMock={
  factory:()=>({
    providers:Object.keys(endpoints),clientId:name=>name+'-test',
    start:async({provider,state})=>endpoints[provider]+'?state='+state,
    finish:async({provider,code})=>{
      assert.equal(code,'sample-'+provider);
      confirmed++;
      return provider+'-sample';
    }
  }),
  async redirect(route,url,origin){
    const provider=Object.keys(endpoints).find(name=>url.origin+url.pathname===endpoints[name]);
    if(!provider)return route.abort();
    visited++;
    // 인증창만 닫아 버려도 원래 화면에서 기다리기를 그만둘 수 있어야 한다.
    if(mode==='closed')return route.fulfill({contentType:'text/html',body:'<title>연습</title>'});
    // 인증 제공자가 원래 사이트로 돌려보내는 성공과 취소 응답을 각각 재현한다.
    const target=new URL('/account.html',origin);
    target.searchParams.set('state',url.searchParams.get('state'));
    target.searchParams.set('provider',provider);
    if(mode==='cancel')target.searchParams.set('error','access_denied');
    else target.searchParams.set('code','sample-'+provider);
    return route.fulfill({status:302,headers:{location:target.href}});
  }
};
async function check(){
  const t=await practice({headless:true,socialMock,viewport:{width:390,height:840}});
  const m=t.member;
  const press=async selector=>{
    await m.click(selector);
    await m.waitForSelector('#controls:not([inert])',{timeout:38000});
    if(await m.isVisible('#message.error'))throw Error('화면 응답 확인 필요');
  };
  const service=(name,op)=>'[data-provider="'+name+'"][data-operation="'+op+'"]';
  try{
    phase='기본 가입';
    assert.equal(await m.isVisible('#socialLogin'),false);
    await press('#practiceFill');
    const secret=await m.inputValue('#password');
    await m.selectOption('#ageBand','adult');
    for(const id of ['terms','privacy'])await m.check('#'+id);
    await press('#submit');await press('#saved');
    for(const name of Object.keys(endpoints)){
      phase=name+' 연결';
      await press('#manage');
      await m.fill('#linkPassword',secret);
      m.once('dialog',d=>d.accept());
      await press(service(name,'link'));
      assert.equal(await m.isVisible(service(name,'unlink')),true);
      assert.equal(await m.inputValue('#linkPassword'),'');
      await press('#logout');
      phase=name+' 로그인';
      await m.waitForSelector('#socialLogin');
      if(name==='naver'){
        mode='cancel';
        await m.click(service(name,'login'));
        await m.waitForSelector('#controls:not([inert])');
        assert.match(await m.innerText('#message'),/취소/);
        assert.equal(await m.isVisible('#member'),false);
        mode='closed';
        const opened=m.waitForEvent('popup');
        await m.click(service(name,'login'));
        const window=await opened;
        await window.waitForURL(/nid\.naver\.com/);
        await window.close();
        await m.click('#cancelSocial');
        await m.waitForSelector('#controls:not([inert])');
        assert.equal(await m.isVisible('#member'),false);
        assert.equal(await m.isVisible('#cancelSocial'),false);
        mode='login';
      }
      for(const width of [320,390,1366]){
        await m.setViewportSize({width,height:845});
        assert.ok(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      await press(service(name,'login'));
      assert.ok(await m.isVisible('#member'));
      assert.equal(await m.isVisible('#toReview'),false);
      phase=name+' 해제';
      await press('#manage');
      await m.fill('#linkPassword',secret);
      m.once('dialog',d=>d.accept());
      await press(service(name,'unlink'));
      assert.equal(await m.isVisible(service(name,'link')),true);
      await press('#manage');
      console.log('PASS',name,'계정 연결·모의 인증창 복귀·로그인·연결 해제·검수 권한 없음');
    }
    assert.equal(visited,8);assert.equal(confirmed,6);
    assert.equal(m.context().pages().length,2);
    assert.deepEqual(t.errors,[]);
    console.log('PASS 취소 시 세션 발급 없음, 추가 창 정리, 실제 제공자 통신 없음');
  }finally{await t.close()}
}
check().catch(error=>{
  console.error('간편 로그인 검사 실패',phase,error.name,error.stack?.match(/check-social-screen\.cjs:\d+/)?.[0]);
  process.exitCode=1;
});
