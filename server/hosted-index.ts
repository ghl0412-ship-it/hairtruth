import {hosted} from './hosted-member.mjs';

// 조립 시 확인한 전용 프로젝트와 실제 서버의 프로젝트가 다르면 요청을 받지 않는다.
// 이 원본을 그대로 실행해도 서버에 연결하지 않는다. 아래 표시는 준비 도구가 채운다.
const targetProject='__HT_PROJECT__';
Deno.serve(hosted((name:string)=>{
  const value=Deno.env.get(name);
  if(name==='HT_PROJECT'&&value!==targetProject)return undefined;
  return value;
}));
