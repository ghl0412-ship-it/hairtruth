// 한 번에 한 장만 읽고 끝나는 별도 작업이다. 서버·저장소·외부 인식 API를 사용하지 않는다.
self.onmessage=async({data})=>{
  let core,api,answer={failed:true};
  try{
    const {image,today,field}=data;
    const focus=field==='amount'||field==='day';
    const images=focus?image:[image];
    // 작은 금액은 원본, 밝기 보정, 여백 추가 사본을 각각 세 배율로 비교할 수 있다.
    // 날짜는 표 선을 옅게 만든 사본을 한 번 더 비교할 수 있다.
    const counts=field==='amount'?[3,6,9]:field==='day'?[3,6]:[1];
    if(!Array.isArray(images)||!counts.includes(images.length))throw Error();
    for(const [index,buffer] of images.entries()){
      // 화면 전체와 직접 선택한 한 줄의 크기 제한을 각각 확인한다.
      if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<32||buffer.byteLength>(focus?2400000:18000000))throw Error();
      const header=new DataView(buffer);
      if(header.getUint32(0)!==0x89504e47||header.getUint32(16)>1600||header.getUint32(20)>(focus?320:2800))throw Error();
      // 추가 비교는 작은 글자에만 허용해 큰 사진 여러 장을 읽는 부담을 막는다.
      if(index>=3&&header.getUint32(20)>304)throw Error();
    }
    core=await TesseractCore({print:()=>{},printErr:()=>{}});
    core.FS.writeFile('/kor.traineddata',Uint8Array.from(atob(koreanData),ch=>ch.charCodeAt(0)));
    api=new core.TessBaseAPI();
    if(api.Init(null,'kor',1,null)!==0)throw Error();
    // 줄별로 글자와 숫자를 함께 인식한 뒤, 정확하게 읽은 결제 항목만 돌려준다.
    api.SetVariable('tessedit_pageseg_mode',focus?'7':'6');
    // 글자 종류를 강제하면 ‘원’이나 다른 기호가 숫자로 바뀔 수 있다. 읽은 뒤 형식을 검사한다.
    api.SetVariable('user_defined_dpi','220');
    const readings=[];
    for(const buffer of images){
      core.FS.writeFile('/input',new Uint8Array(buffer));
      new Uint8Array(buffer).fill(0);
      if(api.SetImageFile(1,0)!==0||api.Recognize(null)!==0)throw Error();
      readings.push(api.GetTSVText(0));
    }
    answer=focus?selectedCandidate(readings,field,today):receiptCandidates(readings[0],today);
  }catch{/* 모델을 읽지 못한 경우에도 검수자는 사진을 보고 수동으로 입력할 수 있다. */}
  finally{
    try{api?.End();core?.FS.unlink('/input')}catch{/* 초기화 전 오류는 작업 종료로 정리한다. */}
    self.postMessage(answer);
    self.close();
  }
};
