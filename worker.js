const origin = 'https://dylanevans00-coder.github.io';
export default { async fetch(request, env) {
 const headers = {'Content-Type':'application/json','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Cache-Control':'no-store','Vary':'Origin'};
 const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
 if(request.method==='OPTIONS') return new Response(null,{status:204,headers});
 if(request.method==='GET') return json({ok:true,service:'climb-os',providerConnected:false});
 if(request.method!=='POST') return json({error:'Method not allowed'},405);
 if(!env.COACH_ACCESS_TOKEN) return json({error:'Endpoint authentication not configured'},503);
 if(request.headers.get('Authorization')!==`Bearer ${env.COACH_ACCESS_TOKEN}`) return json({error:'Unauthorized'},401);
 return json({error:'AI provider not connected yet'},503);
}};
