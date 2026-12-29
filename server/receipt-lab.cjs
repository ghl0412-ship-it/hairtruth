'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');

// PC에 이미 설치된 Chrome과 기존 판독 모듈만 쓴다. 검사할 사진은 Node로 전달하지 않는다.
function build(){
  const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replaceAll('\r\n','\n');
  const source=['care-photo.mjs','care-samples.mjs','care-ocr.mjs'].map(name=>
    read(name).replace(/^import \{careText\} from '\.\/care-samples\.mjs';/m,'')
      .replace(/^export (?=(async )?function )/gm,'')).join('\n');
  if(/<\/script|^import |^export /im.test(source))throw Error('판독 모듈 구성을 확인하세요.');
  const html=read('receipt-lab.html').replace('/*LOCAL_ONLY*/',()=>source);
  const script=html.match(/<script>([^]*?)<\/script>/)[1];
  const hash=createHash('sha256').update(script).digest('base64');
  // 파일 자체를 사이트에서 열면 독립 실행할 수 없다. 조립한 스크립트만 허용한다.
  return html.replace("script-src 'none'","script-src 'sha256-"+hash+"'");
}
async function openLab({headless=true,viewport=null}={}){
  const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
  const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
  const html=build();
  const browser=await chromium.launch({channel:'chrome',headless});
  try{
    // 기존 창·쿠키·캐시와 분리한다. 브라우저의 요청도 전부 거부하고 서버 없이 빈 탭에 표시한다.
    const context=await browser.newContext({offline:true,serviceWorkers:'block',acceptDownloads:false,
      locale:'ko-KR',viewport,permissions:[]});
    let attempted=0;
    await context.route('**/*',route=>{attempted++;return route.abort()});
    const page=await context.newPage();
    context.on('page',extra=>extra.close().catch(()=>{}));
    await page.setContent(html);
    await page.waitForSelector('#entry:enabled',{timeout:8000});
    return {browser,page,attempted:()=>attempted};
  }catch(e){await browser.close();throw e}
}
module.exports={build,openLab};
if(require.main===module){
  openLab({headless:false}).then(({browser,page})=>{
    console.log('헤어트루스 오프라인 판독 검사 · 미리 개인정보를 지운 사본만 선택하세요.');
    console.log('검사 탭을 닫으면 종료됩니다. 검사한 파일이나 결과는 따로 저장하지 않습니다.');
    page.once('close',()=>browser.close().catch(()=>{}));
    process.once('SIGINT',()=>browser.close().catch(()=>{}));
  }).catch(()=>{
    console.error('도구를 열지 못했어요. 이 PC의 Chrome, Node.js, Playwright 설치를 확인하세요.');
    process.exitCode=1;
  });
}
