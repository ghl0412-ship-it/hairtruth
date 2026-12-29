'use strict';
// 사용자가 직접 고른 영수증은 이 프로그램이 읽지 않는다. 인터넷을 끊은 새 Chrome 화면에서만 다룬다.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const {buildOcr}=require('./ocr-bundle.cjs');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replaceAll('\r\n','\n');
function build(){
  // 회원판과 같은 가리기, 회전, 사진 다시 읽기를 쓴다. 계정·서버·전송 모듈은 넣지 않는다.
  const photos=read('care-photo.mjs').replace(/^export (?=(async )?function )/gm,'');
  const core=Buffer.from(buildOcr(),'utf8').toString('base64');
  const script=[photos,read('review-reader.js'),"const offlineSource='"+core+"';",read('real-receipt.js')].join('\n');
  if(/<\/script|^import |^export /im.test(script))throw Error('로컬 판독기 구성 확인 필요');
  const hash=createHash('sha256').update(script).digest('base64');
  return read('real-receipt.html')
    .replace("script-src 'none'","script-src 'sha256-"+hash+"' 'wasm-unsafe-eval'")
    .replace('/*OFFLINE*/',()=>script);
}
async function openReal({headless=true,viewport=null}={}){
  const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
  const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
  const html=build();
  const browser=await chromium.launch({channel:'chrome',headless,args:['--disable-background-networking','--disable-sync']});
  try{
    // 기존 계정과 분리한 임시 창이다. 실수로 링크나 다운로드 기능이 들어가도 전송하지 못한다.
    const context=await browser.newContext({locale:'ko-KR',offline:true,serviceWorkers:'block',acceptDownloads:false,
      permissions:[],viewport});
    let attempted=0;
    await context.route('**/*',route=>{attempted++;return route.abort()});
    const page=await context.newPage();
    context.on('page',extra=>extra.close().catch(()=>{}));
    await page.setContent(html);
    await page.waitForSelector('#choose:enabled',{timeout:18000});
    return {browser,page,attempted:()=>attempted};
  }catch{await browser.close();throw Error('창을 준비하지 못했어요.')}
}
module.exports={openReal};
if(require.main===module){
  openReal({headless:false}).then(({browser,page})=>{
    console.log('영수증 확인 창을 닫으면 종료됩니다. PC에 있는 원본 파일은 바뀌지 않습니다.');
    page.once('close',()=>browser.close().catch(()=>{}));
    process.once('SIGINT',()=>browser.close().catch(()=>{}));
  }).catch(()=>{
    console.error('영수증 확인 창을 열지 못했어요. Chrome과 Node, Playwright 설치를 확인하세요.');
    process.exitCode=1;
  });
}
