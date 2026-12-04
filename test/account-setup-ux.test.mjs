import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import vm from 'node:vm';
import {transformWithOxc} from 'vite';

const sources=new Map(await Promise.all(['SetupHomeScreen','HomeWifiSettings','SettingsScreen','NeuroLoader','LockedScreen'].map(async name=>[name,(await transformWithOxc(await readFile(new URL('../src/components/'+name+'.tsx',import.meta.url),'utf8'),name+'.tsx',{jsx:{runtime:'classic',pragma:'fixtureJsx',pragmaFrag:'fixtureFragment'}})).code.replace(/^import [^\n]*\n/gm,'').replace(/^export /gm,'')])));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(name,props={},deps={}){
  let cursor=0,tree,dirty=false,effects=[],valid=true;const hooks=[],timers=new Map(),calls={create:[],wifi:[],saved:[],success:[],permissions:[]};
  const setState=(index,value)=>{const next=typeof value==='function'?value(hooks[index]):value;if(!Object.is(next,hooks[index])){hooks[index]=next;dirty=true;}};
  const useState=initial=>{const index=cursor++;if(!(index in hooks))hooks[index]=typeof initial==='function'?initial():initial;return[hooks[index],value=>setState(index,value)];};
  const useEffect=(effect,dependencies=[])=>{const index=cursor++,previous=hooks[index];if(!previous||dependencies.some((value,i)=>value!==previous.dependencies[i]))effects.push(()=>{previous?.cleanup?.();hooks[index]={dependencies,cleanup:effect()};});};
  class Element{};const dialog={open:false,showModal(){this.open=true;},close(){this.open=false;}};
  const icons=Object.fromEntries(['Building2','HomeIcon','Building','MapPin','Wifi','Eye','EyeOff','ArrowLeft','X','Plus','Minus','Navigation','Sparkles','AlertCircle','LogOut','LockKeyhole'].map(icon=>[icon,icon]));
  const context=vm.createContext({...icons,useState,useEffect,useLayoutEffect:()=>{},useRef:initial=>hooks[cursor++]||={current:initial},TextEncoder,Date,Symbol,HTMLElement:Element,
    createPortal:node=>node,fixtureJsx:(type,attrs,...children)=>{if(type==='dialog'&&attrs.ref)attrs.ref.current=dialog;return{type,props:{...attrs,children:children.length===1?children[0]:children}};},fixtureFragment:'Fragment',
    setTimeout:(handler,delay)=>{const id=timers.size+1;timers.set(id,{handler,delay});return id;},clearTimeout:id=>timers.delete(id),
    window:{},document:{activeElement:null,body:{}},navigator:deps.navigator??{},isNativeDevice:!!deps.native,Camera:{checkPermissions:async()=>{calls.permissions.push('camera');return{camera:'granted'};}},
    authStorage:{getSessionIdentity:()=> 'fixture-session',isCurrentSession:()=>valid},NeuroLoader:'NeuroLoader',HomeWifiSettings:'HomeWifiSettings',ProfileEditor:'ProfileEditor',AccountDeletion:'AccountDeletion',
    homeApi:{createHome:async input=>{calls.create.push(input);return deps.create?deps.create(input):{id:'home-a',name:input.name};},updateHomeWifi:async(...args)=>{calls.wifi.push(args);return deps.wifi?deps.wifi(...args):{...props.home,default_wifi_ssid:args[1]};}},
  });
  const actualProps={isOpen:true,onSuccess:home=>calls.success.push(home),onSaved:home=>calls.saved.push(home),onClose(){},onCheckHomes(){},onHomeSaved(){},onNotifications(){},onOpenSignIn(){},lock:{supported:true,enabled:true,busy:false,error:'',unlock(){},cancelUnlock(){},setEnabled(){}},notifications:{permission:'denied',enabled:false,systemBusy:false,setSystemEnabled(){}},...props};
  vm.runInContext(sources.get(name)+'\nglobalThis.Component='+name+';',context);
  const render=()=>{let passes=0;do{dirty=false;cursor=0;effects=[];tree=context.Component(actualProps);const pending=effects;effects=[];pending.forEach(effect=>effect());if(++passes>20)throw Error('Unstable fixture render');}while(dirty);};
  const textOf=node=>Array.isArray(node)?node.map(textOf).join(' '):node&&typeof node==='object'?textOf(node.props?.children):typeof node==='string'||typeof node==='number'?String(node):'';
  const nodes=()=>{const found=[];const visit=node=>{if(Array.isArray(node))return node.forEach(visit);if(!node||typeof node!=='object')return;if(node.type)found.push(node);visit(node.props?.children);};visit(tree);return found;};
  const button=label=>nodes().find(node=>node.type==='button'&&(node.props['aria-label']===label||textOf(node).replace(/\s+/g,' ').trim()===label));
  render();return{props:actualProps,render,nodes,button,calls,timers,text:()=>textOf(tree),invalidate(){valid=false;},async flush(){await settle();render();},unmount(){hooks.forEach(hook=>hook?.cleanup?.());},submit:()=>nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}})};
}

test('first-home setup requires only a home name and offers truthful optional setup without auto-scanning',async()=>{
  const f=fixture('SetupHomeScreen');assert.equal(f.nodes().find(node=>node.type==='input').props.id,'setup-home-name');assert.doesNotMatch(f.text(),/Step 1 of 1/);assert.match(f.text(),/Add rooms later in Home Management/);
  assert.ok(f.nodes().filter(node=>node.type==='details').every(node=>!node.props.open));
  f.nodes().find(node=>node.props.id==='setup-home-name').props.onChange({target:{value:'Test home'}});f.render();await f.submit();
  assert.equal(f.calls.create.length,1);assert.equal(f.calls.create[0].name,'Test home');assert.equal(f.calls.create[0].default_wifi_ssid,undefined);assert.equal(f.calls.create[0].wifi_password,undefined);assert.equal(f.calls.success.length,1);f.unmount();
});

test('a synchronous home-create guard prevents double taps and discards a late result after closure',async()=>{
  const pending=deferred(),f=fixture('SetupHomeScreen',{}, {create:()=>pending.promise});
  f.nodes().find(node=>node.props.id==='setup-home-name').props.onChange({target:{value:'Test home'}});f.render();const save=f.submit();await f.submit();assert.equal(f.calls.create.length,1);
  f.props.isOpen=false;f.render();pending.resolve({id:'home-a',name:'Test home'});await save;assert.equal(f.calls.success.length,0);
  f.props.isOpen=true;f.render();assert.equal(f.nodes().some(node=>node.type==='NeuroLoader'),false);f.unmount();
});

test('GPS is optional, late positions cannot change a closed draft, and no third-party reverse lookup is made',()=>{
  let result;const f=fixture('SetupHomeScreen',{}, {navigator:{geolocation:{getCurrentPosition:success=>{result=success;}}}});
  f.button('Detect GPS').props.onClick();f.props.isOpen=false;f.render();result({coords:{latitude:0,longitude:0}});f.props.isOpen=true;f.render();assert.doesNotMatch(f.text(),/Location detected/);f.unmount();
});

test('saved Wi-Fi edits are single-flight, clear another router password and ignore a stale-session completion',async()=>{
  const pending=deferred(),home={id:'home-a',name:'Fixture home',default_wifi_ssid:'Router',has_wifi_configured:true};
  const f=fixture('HomeWifiSettings',{home},{wifi:()=>pending.promise});assert.match(f.text(),/Existing devices need to be reconnected separately/);
  const inputs=()=>f.nodes().filter(node=>node.type==='input');inputs()[1].props.onChange({target:{value:'old-router-password'}});f.render();inputs()[0].props.onChange({target:{value:'Other router'}});f.render();assert.equal(inputs()[1].props.value,'');
  inputs()[1].props.onChange({target:{value:'new-router-password'}});f.render();const first=f.submit();await f.submit();assert.equal(f.calls.wifi.length,1);
  f.invalidate();pending.resolve({...home,default_wifi_ssid:'Other router'});await first;assert.equal(f.calls.saved.length,0);f.unmount();
});

test('prolonged loader exposes read-only retry/cancel recovery only after its bounded wait',()=>{
  let retries=0,cancels=0;const f=fixture('NeuroLoader',{onRetry:()=>retries++,onCancel:()=>cancels++});assert.equal(f.button('Retry connection'),undefined);
  const timer=[...f.timers.values()][0];assert.equal(timer.delay,15000);timer.handler();f.render();assert.match(f.text(),/taking longer/);f.button('Retry connection').props.onClick();f.button('Go back').props.onClick();assert.equal(retries,1);assert.equal(cancels,1);f.unmount();assert.equal(f.timers.size,0);
});

test('settings separates owner Wi-Fi from app preferences and permission reads never request access',async()=>{
  const queries=[],f=fixture('SettingsScreen',{isSignedIn:true,home:{id:'home-a',name:'Fixture'},canManageHome:false},{navigator:{permissions:{query:async input=>{queries.push(input.name);return{state:'denied'};}}}});
  await f.flush();assert.match(f.text(),/Only the home owner/);assert.equal(f.nodes().some(node=>node.type==='HomeWifiSettings'),false);assert.match(f.text(),/Blocked in system settings/);
  assert.deepEqual(queries.sort(),['camera','geolocation','microphone']);assert.match(f.text(),/Camera:.*Not allowed/);assert.match(f.text(),/Checking does not request access/);assert.equal(f.nodes().filter(node=>node.type==='a'&&node.props.href.startsWith('https://neurolinx.in/neuro-series/')).length,2);f.unmount();
});

test('locked recovery describes enrolled biometrics and never promises that sign-out disables the lock',()=>{
  let cancelled=0,signedOut=0;const f=fixture('LockedScreen',{lock:{error:'',busy:false,unlock(){},cancelUnlock(){cancelled++;}},onSignOut:()=>signedOut++});assert.match(f.text(),/enrolled face or fingerprint/);assert.match(f.text(),/does not turn off biometric lock/);f.button('Sign out').props.onClick();assert.equal(cancelled,1);assert.equal(signedOut,1);f.unmount();
});
