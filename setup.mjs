import {createInterface} from 'node:readline/promises';
import {existsSync,writeFileSync} from 'node:fs';
import {identity} from './identity.mjs';
const rl=createInterface({input:process.stdin,output:process.stdout});
try{
 if(existsSync('.env')) throw Error('Existing .env is preserved. Edit it locally; never print its contents.');
 console.log('FLOP Testnet setup\n1. Create a dedicated DID and linked Ed25519 SS58 wallet locally\n2. Use an existing DID/wallet\n3. Read-only demo');
 const choice=(await rl.question('Choose 1, 2 or 3: ')).trim();
 let did='',address='',seed='';
 if(choice==='1'){ const agree=await rl.question('Generate a new dedicated Testnet identity? Type YES: '); if(agree!=='YES')throw Error('Cancelled'); ({did,address,seed}=identity());}
 else if(choice==='2'){
 did=(await rl.question('Existing public DID (or leave blank): ')).trim();
 address=(await rl.question('Existing public SS58 address: ')).trim();
 if(!/^[1-9A-HJ-NP-Za-km-z]{45,50}$/.test(address) || (did && !/^did:key:z[1-9A-HJ-NP-Za-km-z]+$/.test(did)))throw Error('Invalid public identifier format');
 }else if(choice!=='3')throw Error('Cancelled');
 writeFileSync('.env',`FLOP_DID=${did}\nFLOP_ADDRESS=${address}\nFLOP_ED25519_SEED=${seed}\nFLOP_API_KEY=\n`,{mode:0o600,flag:'wx'});
 console.log('Saved local .env. Public DID:',did||'(none)','\nPublic address:',address||'(none)');
 console.log('This is local key creation, not network enrollment. Keep a secure offline backup. Obtain a supported credential separately and save it locally in FLOP_API_KEY. Run npm start.');
}finally{rl.close();}
