import {cloudHandler} from './cloud-handler.mjs';

// 시험 프로젝트 외에는 시작하지 않는다. API 키는 Supabase가 제공하는 서버 환경에서만 읽는다.
const url='https://czvwbhureqzcdbobtmfz.supabase.co';
const region=Deno.env.get('SB_REGION');
async function rpc(op:string,args:Record<string,unknown>){
  if(Deno.env.get('SUPABASE_URL')?.replace(/\/$/,'')!==url||region!=='ap-northeast-2')throw Error();
  const key=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')||'{}').default;
  if(typeof key!=='string'||!key.startsWith('sb_secret_'))throw Error();
  const reply=await fetch(url+'/rest/v1/rpc/ht_cloud_call',{
    method:'POST',headers:{apikey:key,'Content-Type':'application/json'},
    body:JSON.stringify({op,args}),redirect:'error',signal:AbortSignal.timeout(5000)
  });
  if(!reply.ok)throw Error();
  return reply.json();
}
Deno.serve(cloudHandler(region,rpc));
