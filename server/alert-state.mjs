// 마지막 수신 성공과 미전달 사유만 기억한다. 사용자 정보, 서버 키, 주소와 응답 원문은 저장하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

const empty=()=>({version:1,last:[],sentAt:0,pending:[]});

// 모르는 문구가 섞였거나 파일이 손상됐으면 해당 내용을 알림에 절대 쓰지 않는다.
function validate(record,labels){
  const known=list=>Array.isArray(list)&&new Set(list).size===list.length&&
    list.every(code=>typeof code==='string'&&Object.hasOwn(labels,code));
  if(!record||record.version!==1||Object.keys(record).length!==4||
     !known(record.last)||record.last.includes('recovered')||!known(record.pending)||
     !Number.isSafeInteger(record.sentAt)||record.sentAt<0)throw Error('점검 기록 확인 필요');
  return record;
}

// 한 운영 장소에 점검기를 하나만 실행한다. 점검 프로그램이 재시작돼도 같은 서버의 기록을 사용한다.
export function deliveryState(directory,project,labels){
  let data=empty(),file,problem=false;
  if(directory!==undefined){
    try{
      if(!path.isAbsolute(directory)||!/^[a-z0-9]{20}$/.test(project))throw Error();
      fs.mkdirSync(directory,{recursive:true,mode:0o700});
      if(fs.lstatSync(directory).isSymbolicLink())throw Error();
      file=path.join(directory,project+'.json');
      const stat=fs.lstatSync(file,{throwIfNoEntry:false});
      if(stat){
        if(!stat.isFile()||stat.size>2048)throw Error();
        data=validate(JSON.parse(fs.readFileSync(file,'utf8')),labels);
      }
    }catch{
      // 기존 파일은 보존하고 이번 실행에서는 메모리로만 감시한다. 담당자에게 기록 오류를 따로 알린다.
      problem=true;
    }
  }
  return {
    read:()=>data,
    failed:()=>problem,
    save(next){
      data=validate(next,labels);
      if(!file||problem)return;
      // 전원이 끊겨도 반쪽짜리 파일을 읽지 않도록 같은 폴더에 원본을 다 쓴 다음 한 번에 교체한다.
      const temp=file+'.'+randomUUID()+'.tmp';
      try{
        fs.writeFileSync(temp,JSON.stringify(data),{flag:'wx',mode:0o600,flush:true});
        fs.renameSync(temp,file);
      }catch{
        problem=true;
        try{fs.unlinkSync(temp)}catch{}
      }
    }
  };
}
