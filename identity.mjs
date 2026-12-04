import {createPrivateKey,createPublicKey,createHash,randomBytes} from 'node:crypto';
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58(buf) {
 let n=BigInt('0x'+Buffer.from(buf).toString('hex')),s='';
 while(n){s=alphabet[Number(n%58n)]+s;n/=58n;}
 for(const b of buf){if(b!==0)break;s='1'+s;} return s;
}
export function ed25519Did(publicKey) {
  return 'did:key:z' + base58(Buffer.concat([Buffer.from([0xed, 0x01]), publicKey]));
}
export function identity(seed=randomBytes(32)) {
 if(seed.length!==32) throw Error('Expected 32-byte Ed25519 seed');
 const priv=createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),seed]),format:'der',type:'pkcs8'});
 const pub=createPublicKey(priv).export({type:'spki',format:'der'}).subarray(-32);
 const payload=Buffer.concat([Buffer.from([42]),pub]);
 const checksum=createHash('blake2b512').update('SS58PRE').update(payload).digest().subarray(0,2);
 return {did:ed25519Did(pub),address:base58(Buffer.concat([payload,checksum])),seed:seed.toString('hex')};
}
