'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
// OCR 원문은 저장하거나 응답에 넣지 않고, 검수에 필요한 후보만 추린다.
function extract(text){
  const compact=text.replace(/\s/g,'');
  const kind=/가상|시험용/.test(compact)?'가상 영수증':/약제비|약국/.test(compact)?'약제비':/진료비|외래|입원/.test(compact)?'진료비':/승인번호|카드매출/.test(compact)?'카드 전표':'종류 불명';
  // 열 순서가 바뀌어 금액이 다음 줄로 분리된 경우, 원 단위 후보가 하나일 때만 사용한다.
  const values=compact.match(/(?:\d{1,3}(?:,\d{3})+|\d+)원/g)||[];
  const single=values.length===1&&/금액|합계/.test(compact)&&values[0].length<=13?values[0].slice(0,-1):null;
  const amount=compact.match(/(?:가상금액|결제금액|납부한금액|수납금액|합계)[:₩]?([0-9,]{1,12})원/)?.[1]||single;
  const date=compact.match(/20\d\d[./-](?:0?[1-9]|1[012])[./-](?:[12]\d|3[01]|0?[1-9])(?!\d)/)?.[0];
  return [kind,amount?amount+'원':'금액 미확인',date||'날짜 미확인'].join(' · ');
}
function analyze(photo){
  return new Promise(resolve=>{
    const fallback='자동 판독 불가 · 사진을 직접 확인하세요.';
    if(process.platform!=='win32')return resolve(fallback);
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',require('node:fs').readFileSync(path.join(__dirname,'read.ps1'),'utf8')],{timeout:12000,windowsHide:true,stdio:['pipe','pipe','ignore']});
    const out=[];
    child.stdout.on('data',chunk=>out.push(chunk));
    child.on('error',()=>resolve(fallback));
    child.stdin.on('error',()=>resolve(fallback));
    child.on('close',code=>resolve(code===0?extract(Buffer.concat(out).toString()):fallback));
    child.stdin.end(photo);
  });
}
module.exports={analyze,extract};
