import http from 'node:http';
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {identity} from './identity.mjs';
if(existsSync('.env'))process.loadEnvFile('.env');
const PORT=4173, HOST='127.0.0.1';
const FAUCET='https://faucet.flop.network', GATEWAY='https://gateway.testnet.flop.network',RPC='https://testnet.flop.network';
const GENESIS='0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800';
const did=process.env.FLOP_DID||'',address=process.env.FLOP_ADDRESS||'',key=process.env.FLOP_API_KEY||'';
const csrf=randomBytes(32).toString('hex');
let busy=false, history=[];
const seed=process.env.FLOP_ED25519_SEED;
if(seed){if(!/^[a-f0-9]{64}$/i.test(seed))throw Error('Invalid seed');const derived=identity(Buffer.from(seed,'hex'));if(derived.did!==did||derived.address!==address)throw Error('Identity mismatch; fix local configuration.');}
async function request(url,options={}){const res=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(30000)});if(!res.ok)throw Error('Upstream HTTP '+res.status);return res.json();}
async function rpc(method,params=[]){const r=await request(RPC,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});if(r.error)throw Error('RPC error');return r.result;}
async function network(){const hash=await rpc('chain_getBlockHash',[0]);if(hash!==GENESIS)throw Error('Unexpected genesis');return hash;}
async function status(){const [chain,faucet,discovery,models]=await Promise.allSettled([network(),request(FAUCET+'/limits'),request(GATEWAY+'/v1'),request(GATEWAY+'/v1/models')]);return {did,address,credentialConfigured:!!key,chainVerified:chain.status==='fulfilled',faucet:faucet.status==='fulfilled'?{status:faucet.value.faucet?.status,agent:faucet.value.faucet?.agent,asOf:faucet.value.asOf}:null,enrollmentAdvertised:discovery.status==='fulfilled'&&discovery.value.wallet_enrollment===GATEWAY+'/v1/enroll/wallet/challenge',models:models.status==='fulfilled'?(models.value.data||[]).map(x=>x.id).filter(x=>typeof x==='string'):[],history,csrf};}
const page=readFileSync(fileURLToPath(new URL('./public/index.html',import.meta.url)));
const js=readFileSync(fileURLToPath(new URL('./public/app.js',import.meta.url)));
const css=readFileSync(fileURLToPath(new URL('./public/style.css',import.meta.url)));
function json(res,status,data){res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data));}
async function body(req){let s='';for await(const part of req){s+=part;if(s.length>16000)throw Error('Request too large');}return JSON.parse(s);}
http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
 if(![`${HOST}:${PORT}`,`localhost:${PORT}`].includes(req.headers.host)){json(res,403,{error:'Invalid host'});return;}
 try{
 if(req.method==='GET'&&req.url==='/'){res.setHeader('content-type','text/html; charset=utf-8');res.end(page);}
 else if(req.method==='GET'&&req.url==='/app.js'){res.setHeader('content-type','text/javascript');res.end(js);}
 else if(req.method==='GET'&&req.url==='/style.css'){res.setHeader('content-type','text/css');res.end(css);}
 else if(req.method==='GET'&&req.url==='/api/status')json(res,200,await status());
 else if(req.method==='POST'&&req.url==='/api/chat'){
 if(req.headers.origin!==`http://${req.headers.host}`||req.headers['x-csrf-token']!==csrf){json(res,403,{error:'Invalid local request'});return;}
 if(!key||!address||busy){json(res,409,{error:'Configure an existing supported credential and public wallet; wait for any active request.'});return;}
 const data=await body(req);
 if(typeof data.prompt!=='string'||!data.prompt.trim()||data.prompt.length>8000||typeof data.model!=='string'||data.confirm!==true){json(res,400,{error:'Invalid or unconfirmed request'});return;}
 busy=true;
 try{
 await network();
 const catalog=await request(GATEWAY+'/v1/models');
 if(!catalog.data?.some(x=>x.id===data.model))throw Error('Model not available');
 const result=await request(GATEWAY+'/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key},body:JSON.stringify({model:data.model,messages:[{role:'user',content:data.prompt}],max_tokens:128,stream:false})});
 const row={time:new Date().toISOString(),model:data.model,usage:result.usage||null,status:'Response received; settlement and voucher NOT verified'};
 history=[row,...history].slice(0,30);json(res,200,{text:result.choices?.[0]?.message?.content||'',record:row});
 }finally{busy=false;}
 }else json(res,404,{error:'Not found'});
 }catch(e){json(res,502,{error:'Request failed. Check upstream availability and credentials; do not blindly retry.'});}
}).listen(PORT,HOST,()=>console.log('FLOP Agent Starter: http://127.0.0.1:'+PORT));
