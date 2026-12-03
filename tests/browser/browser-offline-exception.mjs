import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright';
import {createAppServer} from '../../src/server/app-server.mjs';
import {readRuntimeConfig} from '../../src/server/runtime-config.mjs';
import {provisionOwner} from '../../scripts/owner-account.mjs';
import {findChrome} from './browser-session.mjs';

const root=path.resolve('.');
const directory=await mkdtemp(path.join(tmpdir(),'offline-exception-'));
const databasePath=path.join(directory,'accounts.sqlite');
const app=await createAppServer({root,logger:()=>{},config:readRuntimeConfig({PORT:'0',LIVE_RELOAD:'0',ACCOUNTS_DATABASE_PATH:databasePath},{root})});
let browser;
try {
  const base='http://127.0.0.1:'+await app.listen();
  await provisionOwner({databasePath,username:'offline-owner',password:'Owner1234'});
  const owner=await app.accountStore.authenticate('offline-owner','Owner1234');
  const {account}=await app.accountStore.createAccount({username:'offline-student',password:'Student123',curriculum:'gaza',path:'scientific'});
  browser=await chromium.launch({executablePath:await findChrome(),args:['--no-sandbox']});
  const ownerContext=await browser.newContext();
  await ownerContext.addCookies([{name:'tawjihi_session',value:app.accountStore.createSession(owner.id).token,url:base}]);
  const student=await browser.newContext();
  await student.addCookies([{name:'tawjihi_session',value:app.accountStore.createSession(account.id).token,url:base}]);
  const endpoint=base+'/api/owner/students/'+account.id+'/subscription';
  assert.equal((await student.request.post(endpoint,{data:{action:'offline-exception',enabled:true,version:0}})).status(),403);
  const admin=await ownerContext.newPage();
  await admin.goto(base+'/students');
  await admin.getByRole('button',{name:'Open offline-student’s profile'}).click();
  await admin.getByRole('tab',{name:'Subscription'}).click();
  await admin.getByRole('button',{name:'Waive weekly reconnect'}).click();
  await admin.getByRole('button',{name:'Require weekly reconnect'}).waitFor();
  const learner=await student.newPage();
  await learner.goto(base+'/?page=learn');
  await learner.waitForFunction(()=>JSON.parse(localStorage.getItem('tawjihi:offline-access:v1'))?.account.offlineReconnectExempt===true);
  await student.route('**/api/auth/session',route=>route.abort());
  await student.addInitScript(()=>{const now=Date.now;Date.now=()=>now()+90*86400000;});
  await learner.reload();
  await learner.locator('[data-learner-dashboard]').waitFor();
  assert.equal(await learner.evaluate(async()=>{
    const {createOfflineAccess}=await import('/src/services/offline-access.js');
    return createOfflineAccess({storage:localStorage}).inspect().allowed;
  }),true);
  await admin.setViewportSize({width:390,height:844});
  await admin.getByRole('button',{name:'Require weekly reconnect'}).click();
  await admin.getByRole('button',{name:'Waive weekly reconnect'}).waitFor();
  await student.unroute('**/api/auth/session');
  await learner.reload();
  await learner.waitForFunction(()=>JSON.parse(localStorage.getItem('tawjihi:offline-access:v1'))?.account.offlineReconnectExempt!==true);
  assert.equal((await (await student.request.get(base+'/api/auth/session')).json()).account.accountType,'free');
  console.log('Owner grant, offline restart after 90 days, and online revocation passed.');
} finally {
  await browser?.close();await app.close();await rm(directory,{recursive:true,force:true});
}
