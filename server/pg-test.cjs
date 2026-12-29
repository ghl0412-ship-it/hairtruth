'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {spawnSync}=require('node:child_process');

// 기존 서비스에 접속하지 않고, 시험마다 독립된 PostgreSQL을 단일 사용자 모드로 실행한다.
function pgTest({storage}={}){
  const bin='C:/Program Files/PostgreSQL/19/bin';
  // 저장 위치를 넘긴 STEP 3만 재실행 후에도 남긴다. 나머지는 매번 새 시험 폴더를 쓴다.
  const root=storage||fs.mkdtempSync(path.join(os.tmpdir(),'ht-trial-'));
  const data=path.join(root,'db'),secret=path.join(root,'password');
  let closed=false;
  function close(){
    if(closed)return;
    if(!storage)fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
    closed=true;
  }
  function run(program,args,input=''){
    if(closed)throw Error('종료된 시험 DB입니다.');
    const output=spawnSync(path.join(bin,program+'.exe'),args,{
      input,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024*1024,
      env:{...process.env,LC_ALL:'C',LANGUAGE:'C'}
    });
    // 단일 사용자 모드는 SQL 오류에도 정상 종료할 수 있다. 쿼리와 인수 대신 오류 코드만 남긴다.
    const error=output.stderr?.match(/\b(ERROR|FATAL|PANIC):\s*(?:([0-9A-Z]{5}):)?/);
    if(output.status!==0||error){
      throw Error('시험 DB 실행 실패 ('+program+', '+(output.error?.code||error?.[2]||error?.[1]||output.status)+')');
    }
    return output.stdout;
  }
  function exec(sql){
    // -j가 함수 본문의 세미콜론과 빈 줄을 입력 종료로 해석하지 않도록 한다.
    const input=sql.replace(/\r\n/g,'\n').replace(/;(?=\n\n)/g,'; ');
    return run('postgres',['--single','-D',data,'-j','-c','lc_messages=C',
      '-c','log_min_error_statement=panic','-c','log_error_verbosity=verbose','postgres'],input+'\n;\n\n');
  }
  function rpc(op,args={},cloud=false){
    // 따옴표·한글·개행이 포함된 값도 SQL 구문과 섞이지 않게 전송한다.
    const param=value=>"convert_from(decode('"+Buffer.from(value).toString('hex')+"','hex'),'UTF8')";
    const fn=cloud==='care'?'public.ht_care_call':cloud?'public.ht_cloud_call':'public.ht_trial';
    const call=fn+'('+param(op)+','+param(JSON.stringify(args))+'::jsonb)';
    const output=exec("SET ROLE service_role; SELECT encode(convert_to("+call+"::text,'UTF8'),'hex') AS answer;");
    const hex=output.match(/answer = "([a-f0-9]+)"/)?.[1];
    if(!hex)throw Error('시험 DB가 JSON 응답을 반환하지 않았습니다.');
    return JSON.parse(Buffer.from(hex,'hex').toString('utf8'));
  }
  try{
    // 이미 자료가 있는 디렉터리는 초기화하지 않는다. 설치 도중 중단된 경우에도 덮어쓰지 않는다.
    if(storage&&fs.existsSync(data)){
      if(fs.readFileSync(path.join(data,'PG_VERSION'),'utf8').trim()!=='19')throw Error('저장소 버전 확인 필요');
      return {exec,rpc,close,reopened:true};
    }
    fs.writeFileSync(secret,randomUUID(),{flag:'wx',mode:0o600});
    try{
      run('initdb',['-D',data,'-U','htdemo','--no-locale',...(storage?[]:['--no-sync']),'-E','UTF8',
        '-A','scram-sha-256','--pwfile='+secret]);
    }finally{fs.unlinkSync(secret)}
    exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;');
    return {exec,rpc,close};
  }catch(e){close();throw e}
}
module.exports={pgTest};
