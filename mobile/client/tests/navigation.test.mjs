import { test } from 'node:test';
import assert from 'node:assert/strict';
import {PORTAL_HOME, PORTAL_ORIGIN, classifyNavigation, invitationUrl} from '../navigation.mjs';
const secret='a'.repeat(64);
test('existing portal, invitation and password reset',()=>{
  assert.equal(classifyNavigation(PORTAL_HOME),'internal');
  for(const kind of ['invite','reset']) {
    const u=PORTAL_HOME+'#'+kind+'/'+secret;
    assert.equal(invitationUrl(u),u);
    assert.equal(classifyNavigation(u),'internal');
  }
  assert.equal(classifyNavigation(PORTAL_HOME+'&portal-tab=discovery'),'internal');
});
test('same-origin staff and ambiguous routes denied',()=>{
  for(const url of [PORTAL_ORIGIN,PORTAL_HOME+'&staff-matter=123',PORTAL_HOME+'&client-portal=0',PORTAL_ORIGIN+'/api/client-portal',PORTAL_HOME+'&sign-agreement=abc',PORTAL_HOME+'#invite/short']) assert.equal(classifyNavigation(url),'blocked');
});
test('signing route accepted without staff flags',()=>{
  assert.equal(classifyNavigation(PORTAL_ORIGIN+'/?sign-agreement=abc#token'),'internal');
});
test('strict external payment and signed document handoff',()=>{
  assert.equal(classifyNavigation('https://secure.lawpay.com/pay/abc'),'payment');
  assert.equal(classifyNavigation('https://pay.affinipay.com/pay/abc'),'payment');
  assert.equal(classifyNavigation('https://abc123.supabase.co/storage/v1/object/sign/doc/a?token=abc'),'document');
  for (const url of ['https://lawpay.com.evil.example/pay','https://evil.example/','https://abc.supabase.co/rest/v1/data','http://lawpay.com','https://foo@lawpay.com','https://lawpay.com:444/','javascript:alert(1)','file:///etc/passwd','https://case-controller-mio.vercel.app.evil.com/?client-portal=1']) assert.equal(classifyNavigation(url),'blocked');
});
test('pasted invitation cannot point to staff, foreign or untrusted routes',()=>{
  for(const url of ['https://evil.example/?client-portal=1#invite/'+secret,PORTAL_HOME+'&staff-matter=123#invite/'+secret,PORTAL_HOME+'#reset/'+secret+'/extra',PORTAL_HOME+'#invite/short']) assert.equal(invitationUrl(url),null);
});
