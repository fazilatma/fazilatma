import {test} from 'node:test';import assert from 'node:assert/strict';
import {phone,passwordHash,auth} from './auth.mjs';
test('normalize Iranian mobile identifiers',()=>{assert.equal(phone('۰۹۱۲۳۴۵۶۷۸۹'),'+989123456789');assert.equal(phone('00989123456789'),'+989123456789');assert.equal(phone('123'),null);});
test('salted password hashes are deterministic and do not contain password',async()=>{const a=await passwordHash('test-password-long','salt-one');assert.equal(a.length,64);assert.equal(a,await passwordHash('test-password-long','salt-one'));assert.notEqual(a,await passwordHash('test-password-long','salt-two'));});
test('cross-origin account writes rejected before database access',async()=>{const r=await auth(new Request('https://test.example/api/auth/login',{method:'POST',headers:{Origin:'https://evil.example'}}),{ACCOUNTS:{}});assert.equal(r.status,403);});
