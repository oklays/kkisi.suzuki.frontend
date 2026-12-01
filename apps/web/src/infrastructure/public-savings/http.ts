import {isPublicSavingsType} from '@koperasi/domain/kosipa/savings-policy';
import {randomUUID} from 'node:crypto';
import {createPublicSavingsService,PublicSavingsServiceError} from './service.ts';
import {authorizePublicSavingsOperator,loadPublicSavingsOperatorPolicy,type PublicSavingsOperatorActor} from './operator-authorization.ts';
import type { PssAction } from '@koperasi/domain/kosipa/savings-access';
import {keyedDigest,secretMatches,loadStagingConfig} from './security.ts';
import type {IssueChannel} from './production/service.ts';

export type PublicSavingsOperation='validate'|'challenge'|'verify'|'submit'|'receipt'|'pdf'|'members'|'links-list'|'links-create'|'links-revoke'|'applications'|'application-pdf';
let servicePromise:Promise<ReturnType<typeof createPublicSavingsService>>|undefined;
const budget=new Map<string,{until:number;count:number}>();
const common={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:common});
const fail=(code:string,status:number)=>json({error:{code}},status);
async function bounded(request:Request,max:number){
 if(Number(request.headers.get('content-length')??0)>max)throw new PublicSavingsServiceError('REQUEST_TOO_LARGE');
 if(!request.body)return new Uint8Array();const reader=request.body.getReader(),chunks:Uint8Array[]=[];let count=0;
 while(true){const next=await reader.read();if(next.done)break;count+=next.value.length;if(count>max){await reader.cancel();throw new PublicSavingsServiceError('REQUEST_TOO_LARGE');}chunks.push(next.value);}
 const bytes=new Uint8Array(count);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}
function strictObject(input:unknown,fields:string[]):Record<string,unknown>{if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==fields.length||!fields.every(k=>Object.hasOwn(input,k)))throw new PublicSavingsServiceError('INVALID_INPUT');return input as Record<string,unknown>;}
const listQuery=(url:URL)=>{const p=url.searchParams,q=p.get('q'),status=p.get('status');return {...(q!==null?{q}:{}),...(status!==null?{status}:{}),page:Number(p.get('page')??1),pageSize:Number(p.get('pageSize')??10)};};
const string=(value:unknown,max=128)=>{if(typeof value!=='string'||value.length===0||value.length>max)throw new PublicSavingsServiceError('INVALID_INPUT');return value;};
/** Production secure link (spec 22): same routes and response shapes as staging, Simpanan Wajib only, operators from the console session. */
async function handleProduction(request:Request,operation:PublicSavingsOperation,bytes:Uint8Array<ArrayBuffer>,operator:(PublicSavingsOperatorActor & {action:PssAction})|undefined,revokeReason:string|undefined,recordId:string|undefined,url:URL):Promise<Response>{
 // Loaded on demand: local modes never load the production wiring.
 const {productionSecureLinkService}=await import('./production/runtime.ts');
 const service=productionSecureLinkService();
 const token=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]??'';
 const proof=request.headers.get('x-public-proof')??'';
 const decode=()=>JSON.parse(new TextDecoder().decode(bytes)) as unknown;
 let result:unknown;
 if(operation==='validate')result=await service.validate(token,proof||undefined);
 else if(operation==='challenge')result=await service.requestChallenge(token);
 else if(operation==='verify'){const input=strictObject(decode(),['challengeRef','code']);result=await service.verifyChallenge(token,string(input.challengeRef),string(input.code,6));}
 else if(operation==='submit'){
  const parsed=await new Request(request.url,{method:'POST',headers:{'Content-Type':request.headers.get('content-type')??''},body:bytes}).formData();
  const fields=['amountRupiah','sectionId','startMonth','startYear','consentVersion','formVersion','reviewFingerprint','consent','signature'];
  if(Array.from(parsed.keys()).length!==fields.length||!fields.every(k=>parsed.has(k)))return fail('INVALID_INPUT',400);
  const signature=parsed.get('signature');if(!(signature instanceof File)||signature.type!=='image/png'||signature.size>1048576)return fail('SIGNATURE_INVALID',422);
  result=await service.submit(token,proof,{amountRupiah:string(parsed.get('amountRupiah'),20),sectionId:string(parsed.get('sectionId')),startMonth:string(parsed.get('startMonth'),2),startYear:string(parsed.get('startYear'),4),consentVersion:string(parsed.get('consentVersion')),formVersion:string(parsed.get('formVersion')),reviewFingerprint:string(parsed.get('reviewFingerprint')),consent:parsed.get('consent')==='true',signature:new Uint8Array(await signature.arrayBuffer()),idempotencyKey:string(request.headers.get('idempotency-key'))});
 }else if(operation==='receipt')result=await service.receipt(token,proof);
 else if(operation==='pdf'||operation==='application-pdf'){
  const pdf=operation==='pdf'?await service.pdf(token,proof):await service.operatorPdf(string(recordId,50));
  return new Response(Buffer.from(pdf),{headers:{...common,'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="pengajuan-simpanan-wajib.pdf"'}});
 }else if(operation==='members')result=await service.listMembers(url.searchParams.get('query')??'');
 else if(operation==='links-list')result=await service.listLinks(operator,listQuery(url));
 else if(operation==='links-create'){
  const raw=decode();const keys=raw&&typeof raw==='object'?Object.keys(raw):[];
  const input=strictObject(raw,['memberRef',...(['savingsType','channel'].filter(k=>keys.includes(k)))]);
  if(input.savingsType!==undefined&&input.savingsType!=='SIMPANAN WAJIB')return fail('SAVINGS_TYPE_UNSUPPORTED',422);
  const channel=(input.channel??'WHATSAPP') as IssueChannel;
  result=await service.issueLink(string(input.memberRef,20),operator,channel);
 }else if(operation==='links-revoke'){await service.revokeLink(string(recordId),revokeReason!,operator);result={state:'REVOKED'};}
 else if(operation==='applications')result=await service.listApplications(operator,listQuery(url));
 else return fail('NOT_FOUND',404);
 return json(result);
}

/** All routes stay disabled outside explicitly configured loopback synthetic staging. No management cookie substitutes for public proof. */
export async function handlePublicSavingsRequest(request:Request,operation:PublicSavingsOperation,recordId?:string):Promise<Response>{
 const correlation=randomUUID();
 try{
  const url=new URL(request.url),origin=request.headers.get('origin');
  const host=request.headers.get('host')??url.host;
  // Production (spec 22): only the deployment's own public origin; local modes: loopback only, as before.
  const production=process.env.PSS_PRODUCTION==='1';
  let expectedOrigin=`${url.protocol}//${host}`;
  if(production){let publicOrigin:URL;try{publicOrigin=new URL(process.env.APP_ORIGIN??'');}catch{return fail('ACTIVATION_BLOCKED',503);}if(host!==publicOrigin.host)return fail('ACTIVATION_BLOCKED',503);expectedOrigin=publicOrigin.origin;}
  else if(!/^(127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?$/.test(host))return fail('ACTIVATION_BLOCKED',503);
  // Next may normalize request.url to localhost. Direct Host is validated above; forwarded host headers are never trusted.
  if(origin&&origin!==expectedOrigin||request.headers.get('sec-fetch-site')==='cross-site')return fail('ORIGIN_REJECTED',403);
  const bytes=await bounded(request,operation==='submit'?1150000:8192);
  const staff=['members','links-list','links-create','links-revoke','applications','application-pdf'].includes(operation);
  const actions:Partial<Record<PublicSavingsOperation,PssAction>>={members:'ISSUE_LINK','links-list':'VIEW_SUBMISSIONS','links-create':'ISSUE_LINK','links-revoke':'REVOKE_LINK',applications:'VIEW_SUBMISSIONS','application-pdf':'VIEW_SUBMISSIONS'};
  const action=actions[operation];
  const revokeInput=operation==='links-revoke'?strictObject(JSON.parse(new TextDecoder().decode(bytes)),['reason']):undefined;
  const revokeReason=revokeInput?string(revokeInput.reason,200):undefined;
  let operator:(PublicSavingsOperatorActor & {action:PssAction})|undefined;
  if(staff&&process.env.PSS_OPERATOR_AUTH==='CONSOLE'){
   let policy;try{policy=await loadPublicSavingsOperatorPolicy();}catch{return fail('OPERATOR_AUTHORIZATION_UNCONFIGURED',503);}
   const authorized=await authorizePublicSavingsOperator(request,action!,{reason:revokeReason},policy);
   if('response' in authorized)return authorized.response;
   operator={...authorized.actor,action:action!};
  }else if(staff&&(production||process.env.PSS_OPERATOR_AUTH&&process.env.PSS_OPERATOR_AUTH!=='LOCAL_SYNTHETIC'))return fail('OPERATOR_AUTHORIZATION_UNCONFIGURED',503);
  const current=Date.now(),key=operation,bucket=budget.get(key);
  if(production){
   if(!bucket||bucket.until<current)budget.set(key,{until:current+60000,count:1});else if(++bucket.count>120)return fail('RATE_LIMITED',429);
   return await handleProduction(request,operation,bytes,operator,revokeReason,recordId,url);
  }
  const config=await loadStagingConfig();
  if(!bucket||bucket.until<current)budget.set(key,{until:current+60000,count:1});else if(++bucket.count>120)return fail('RATE_LIMITED',429);
  servicePromise??=Promise.resolve(createPublicSavingsService(config,{intakeEnabled:()=>process.env.PSS_INTAKE_ENABLED!=='0'}));const service=await servicePromise;
  if(staff&&!operator&&(config.mode!=='LOCAL_SYNTHETIC'||!secretMatches(keyedDigest(config.hashKey,'operator',config.operatorKey),keyedDigest(config.hashKey,'operator',request.headers.get('x-pss-staging-operator')??''))))return fail('FORBIDDEN',403);
  const token=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]??'';
  const proof=request.headers.get('x-public-proof')??'';
  let result:unknown;
  if(operation==='validate')result=await service.validate(token,proof||undefined);
  else if(operation==='challenge')result=await service.requestChallenge(token);
  else if(operation==='verify'){const input=strictObject(JSON.parse(new TextDecoder().decode(bytes)),['challengeRef','code']);result=await service.verifyChallenge(token,string(input.challengeRef),string(input.code,6));}
  else if(operation==='submit'){
   const parsed=await new Request(request.url,{method:'POST',headers:{'Content-Type':request.headers.get('content-type')??''},body:bytes}).formData();
   const fields=['amountRupiah','sectionId','startMonth','startYear','consentVersion','formVersion','reviewFingerprint','consent','signature'];
   if(Array.from(parsed.keys()).length!==fields.length||!fields.every(k=>parsed.has(k)))return fail('INVALID_INPUT',400);
   const signature=parsed.get('signature');if(!(signature instanceof File)||signature.type!=='image/png'||signature.size>1048576)return fail('SIGNATURE_INVALID',422);
   result=await service.submit(token,proof,{amountRupiah:string(parsed.get('amountRupiah'),20),sectionId:string(parsed.get('sectionId')),startMonth:string(parsed.get('startMonth'),2),startYear:string(parsed.get('startYear'),4),consentVersion:string(parsed.get('consentVersion')),formVersion:string(parsed.get('formVersion')),reviewFingerprint:string(parsed.get('reviewFingerprint'),64),consent:parsed.get('consent')==='true',signature:new Uint8Array(await signature.arrayBuffer()),idempotencyKey:string(request.headers.get('idempotency-key'))});
  }else if(operation==='receipt')result=await service.receipt(token,proof);
  else if(operation==='pdf'||operation==='application-pdf'){
   const pdf=operation==='pdf'?await service.pdf(token,proof):await service.operatorPdf(string(recordId,50),operator);
   return new Response(Buffer.from(pdf),{headers:{...common,'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="pengajuan-simpanan.pdf"'}});
  }else if(operation==='members')result=await service.listMembers(url.searchParams.get('query')??'',operator);
  else if(operation==='links-list')result=await service.listLinks(operator,listQuery(url));
  else if(operation==='links-create'){const raw:unknown=JSON.parse(new TextDecoder().decode(bytes));const hasType=!!raw&&typeof raw==='object'&&Object.hasOwn(raw,'savingsType');const input=strictObject(raw,hasType?['memberRef','savingsType']:['memberRef']);const savingsType=hasType?input.savingsType:'SIMPANAN SUKARELA';if(!isPublicSavingsType(savingsType))throw new PublicSavingsServiceError('INVALID_INPUT');result=hasType?await service.issueLink(string(input.memberRef),operator,savingsType):await service.issueLink(string(input.memberRef),operator);}
  else if(operation==='links-revoke'){await service.revokeLink(string(recordId),revokeReason!,operator);result={state:'REVOKED'};}
  else if(operation==='applications')result=await service.listApplications(operator,listQuery(url));
  else return fail('NOT_FOUND',404);
  return json(result);
 }catch(error){
  const code=error instanceof PublicSavingsServiceError?error.code:error instanceof Error&&error.message==='ACTIVATION_BLOCKED'?'ACTIVATION_BLOCKED':error instanceof SyntaxError?'INVALID_INPUT':'DEPENDENCY_UNAVAILABLE';
  const status=code==='REQUEST_TOO_LARGE'?413:code==='ACTIVATION_BLOCKED'||code==='DEPENDENCY_UNAVAILABLE'||code==='DELIVERY_UNAVAILABLE'||code.startsWith('OPERATOR_AUTHORIZATION_')?503:/LIMIT|TOO_SOON|LOCKED/.test(code)?429:/EXPIRED|REVOKED/.test(code)?410:/INVALID_INPUT|CHALLENGE_INVALID/.test(code)?400:/FORM_CHANGED|CONFLICT|CONSUMED/.test(code)?409:/REQUIRED|PROOF|LINK_INVALID|FORBIDDEN/.test(code)?403:422;
  // No URL, token, OTP, contact, payload or database error is logged.
  console.info(JSON.stringify({feature:'public-savings',operation,correlation,code,status}));
  return fail(code,status);
 }
}
