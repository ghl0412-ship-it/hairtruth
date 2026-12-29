'use strict';
// 검수자가 요청할 때만 받을 파일 하나에 실행 엔진과 한국어 학습 자료를 함께 넣는다.
// 다른 회사의 서버로 사진을 보내거나 인터넷에서 추가 실행 파일을 받지 않는다.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ocrName='receipt-korean-v1.js';
function buildOcr(){
  // 저장소에 넣기 전 확인한 원본과 다르면 조립을 중지한다.
  const verified=(file,sha)=>{
    const data=fs.readFileSync(path.join(__dirname,'vendor','ocr',file));
    if(crypto.createHash('sha256').update(data).digest('hex')!==sha)throw Error('한글 판독 원본 확인 필요 '+file);
    return data;
  };
  const engine=verified('tesseract-core-lstm.wasm.js','eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680');
  const model=verified('kor.traineddata','6b85e11d9bbf07863b97b3523b1b112844c43e713df8b66418a081fd1060b3b2');
  const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8').replaceAll('\r\n','\n');
  const notice=read('vendor/ocr/NOTICE.txt')+'\n'+read('vendor/ocr/LICENSE.core.txt');
  const parser=read('ocr-evidence.cjs').split('// 브라우저 조립 경계')[0];
  return ['/*\n'+notice+'\n*/',engine.toString('utf8'),"const koreanData='"+model.toString('base64')+"';",
    parser,read('ocr-worker.js')].join('\n');
}
module.exports={ocrName,buildOcr};
