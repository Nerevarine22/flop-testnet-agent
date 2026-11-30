import {test} from 'node:test';import assert from 'node:assert/strict';import {identity,base58} from '../identity.mjs';
test('base58 leading zeros',()=>assert.equal(base58(Buffer.from([0,0,1])),'112'));
test('identity deterministic and valid shape',()=>{const seed=Buffer.alloc(32,7);const x=identity(seed);assert.deepEqual(x,identity(seed));assert.match(x.did,/^did:key:z6Mk/);assert.match(x.address,/^5[1-9A-HJ-NP-Za-km-z]{47}$/);assert.notEqual(x.address,identity(Buffer.alloc(32,8)).address);});
test('reject invalid seed length',()=>assert.throws(()=>identity(Buffer.alloc(31))));
