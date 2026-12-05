import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isKioskMode, initializeKioskMode, KIOSK_STORAGE_KEY } from '../src/utils/kiosk.ts';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('only the explicit browser kiosk flag selects the lighter presentation', () => {
  assert.equal(isKioskMode('?kiosk=1'), true);
  assert.equal(isKioskMode('?room=all&kiosk=1'), true);
  for (const search of ['', '?kiosk=0', '?kiosk=false', '?kiosk=11', '?mode=kiosk']) assert.equal(isKioskMode(search), false);
});

test('native builds retain their presentation even when handed a kiosk link', () => {
  assert.equal(isKioskMode('?kiosk=1', true), false);
});

const memoryStorage = () => {
  const values = new Map(), calls = [];
  return {values,calls,getItem(key){calls.push(['get',key]);return values.get(key)??null;},setItem(key,value){calls.push(['set',key,value]);values.set(key,value);},removeItem(key){calls.push(['remove',key]);values.delete(key);}};
};

test('explicit kiosk mode survives a same-tab OAuth return without changing unrelated session values',()=>{
  const storage=memoryStorage();storage.values.set('unrelated-session-value','unchanged');
  assert.equal(initializeKioskMode('',false,()=>storage),false);
  assert.equal(initializeKioskMode('?kiosk=1',false,()=>storage),true);assert.equal(storage.values.get(KIOSK_STORAGE_KEY),'1');
  assert.equal(initializeKioskMode('',false,()=>storage),true,'The canonical same-origin OAuth return has no kiosk query');
  assert.equal(storage.values.get('unrelated-session-value'),'unchanged');assert.ok(storage.calls.every(call=>call[1]===KIOSK_STORAGE_KEY));
  for(const value of ['true','0','garbage'])assert.equal(isKioskMode('',false,value),false);
  assert.equal(isKioskMode('?kiosk=false',false,'1'),false);
});

test('explicit kiosk=0 clears the per-tab preference and wins over an earlier enabled mode',()=>{
  const storage=memoryStorage();storage.values.set(KIOSK_STORAGE_KEY,'1');
  assert.equal(initializeKioskMode('?kiosk=0',false,()=>storage),false);assert.equal(storage.values.has(KIOSK_STORAGE_KEY),false);
  assert.equal(initializeKioskMode('',false,()=>storage),false);
});

test('blocked storage cannot prevent startup or defeat an explicit current-page preference',()=>{
  for(const getStorage of [()=>{throw new Error('Blocked getter');},()=>({getItem(){throw new Error('Blocked read');},setItem(){throw new Error('Blocked write');},removeItem(){throw new Error('Blocked remove');}})]){
    assert.equal(initializeKioskMode('?kiosk=1',false,getStorage),true);
    assert.equal(initializeKioskMode('?kiosk=0',false,getStorage),false);
    assert.equal(initializeKioskMode('',false,getStorage),false);
  }
});

test('native initialization ignores stored browser mode without even opening storage',()=>{
  let reads=0;const storage=()=>{reads++;throw new Error('Native must not read this');};
  for(const query of ['','?kiosk=1','?kiosk=0'])assert.equal(initializeKioskMode(query,true,storage),false);
  assert.equal(reads,0);
});

test('actual main initialization applies or removes the marker before OAuth bootstrap and tolerates blocked browser storage',async()=>{
  const source=await readFile(new URL('../src/main.tsx',import.meta.url),'utf8');
  const start=source.indexOf('const kiosk = initializeKioskMode('),end=source.indexOf('async function mount()');
  assert.ok(start>=0&&end>start);assert.ok(source.indexOf('await bootstrapGoogleSignIn()')>end);
  const block=source.slice(start,end),storage=memoryStorage(),dataset={};
  const run=(search,native=false,blocked=false)=>{
    const window={location:{search},get sessionStorage(){if(blocked)throw new Error('Blocked browser getter');return storage;}};
    vm.runInNewContext(block,{initializeKioskMode,window,Capacitor:{isNativePlatform:()=>native},document:{documentElement:{dataset}}});
  };
  run('?kiosk=1');assert.equal(dataset.kiosk,'true');run('');assert.equal(dataset.kiosk,'true');
  run('?kiosk=0');assert.equal(dataset.kiosk,undefined);run('');assert.equal(dataset.kiosk,undefined);
  run('?kiosk=1',false,true);assert.equal(dataset.kiosk,'true');run('?kiosk=1',true,true);assert.equal(dataset.kiosk,undefined);
});
