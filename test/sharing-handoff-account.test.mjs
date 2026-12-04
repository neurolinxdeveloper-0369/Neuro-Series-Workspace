import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import { buildHomeInvitationUrl, buildNativeHomeInvitationUrl, parseHomeInvitationCode } from '../src/utils/homeInvitation.ts';

const code='a'.repeat(32), other='b'.repeat(32), settle=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const clean=source=>stripTypeScriptTypes(source).replace(/^import [^\n]*\r?\n/gm,'').replace(/^export /gm,'');
const handoffSource=clean(await readFile(new URL('../src/services/homeInvitationHandoff.ts',import.meta.url),'utf8'));
const homeSource=clean(await readFile(new URL('../src/services/home.ts',import.meta.url),'utf8'));
const accountSource=clean(await readFile(new URL('../src/services/account.ts',import.meta.url),'utf8'));

function handoffFixture(){
  const launch=deferred(), codes=[], listeners=new Map(), stored=new Map();let handler,removals=0,launchReads=0;
  const context=vm.createContext({parseHomeInvitationCode,Date,window:{location:{href:'https://neurolinx.in/neuro-series/'},addEventListener:(key,fn)=>listeners.set(key,fn),removeEventListener:(key,fn)=>{if(listeners.get(key)===fn)listeners.delete(key);}},sessionStorage:{getItem:key=>stored.get(key)??null,setItem:(key,value)=>stored.set(key,value),removeItem:key=>stored.delete(key)},Capacitor:{isNativePlatform:()=>true},App:{getLaunchUrl:()=>{launchReads++;return launch.promise;},addListener:async(_event,fn)=>{handler=fn;return{remove:async()=>{removals++;}};}}});
  vm.runInContext(handoffSource+'\nglobalThis.subject={startHomeInvitationHandoff,pendingHomeInvitation,clearPendingHomeInvitation};',context);
  return{...context.subject,codes,stored,launch,start(){return context.subject.startHomeInvitationHandoff(value=>codes.push(value));},open:url=>handler({url}),get launchReads(){return launchReads;},get removals(){return removals;},window:context.window};
}
test('invitation URL parsing accepts only exact HTTPS links, native invite handoffs or raw codes',()=>{
  assert.equal(parseHomeInvitationCode(buildHomeInvitationUrl(code)),code);assert.equal(parseHomeInvitationCode(buildNativeHomeInvitationUrl(code)),code);
  for(const value of ['https://evil.example/neuro-series/#invite='+code,'in.neurolinx.neuroseries://google-auth?code='+code,'in.neurolinx.neuroseries://invite?code='+code+'&role=control','in.neurolinx.neuroseries://invite?code='+code+'&code='+other,'https://neurolinx.in/neuro-series/?role=control#invite='+code,'https://neurolinx.in.evil.example/neuro-series/#invite='+code])assert.equal(parseHomeInvitationCode(value),null,value);
});
test('native cold and warm invitation handoff survives StrictMode cleanup, deduplicates delivery and never redeems',async()=>{
  const f=handoffFixture(),first=f.start();first();const second=f.start();f.launch.resolve({url:buildNativeHomeInvitationUrl(code)});await settle();
  assert.deepEqual(f.codes,[code]);assert.equal(f.launchReads,1);f.open(buildNativeHomeInvitationUrl(code));assert.deepEqual(f.codes,[code]);
  f.open(buildNativeHomeInvitationUrl(other));assert.deepEqual(f.codes,[code,other]);f.open('in.neurolinx.neuroseries://invite?code='+code+'&role=control');assert.deepEqual(f.codes,[code,other]);
  second();await settle();f.open(buildNativeHomeInvitationUrl(code));assert.deepEqual(f.codes,[code,other]);assert.ok(f.removals>=2);
});
test('invitation survives an auth redirect in session storage and clearing or stale storage removes it',()=>{
  const f=handoffFixture();assert.equal(f.pendingHomeInvitation(buildHomeInvitationUrl(code)),code);
  assert.equal(f.pendingHomeInvitation('https://neurolinx.in/neuro-series/#state=google'),code);
  f.clearPendingHomeInvitation();assert.equal(f.pendingHomeInvitation(), '');
  f.stored.set('neuro_pending_home_invitation',JSON.stringify({code,time:Date.now()-3600001}));assert.equal(f.pendingHomeInvitation(),'');
});
test('sharing and account services reject false or mismatched acknowledgements before reporting success',async()=>{
  let reply;const calls=[];const api=Object.fromEntries(['get','post','patch','del'].map(method=>[method,async(...args)=>{calls.push({method,args});return reply;}]));
  const context=vm.createContext({api});vm.runInContext(homeSource+'\n'+accountSource+'\nglobalThis.subject={homeApi,accountApi};',context);const{homeApi,accountApi}=context.subject;
  for(const value of [null,{}, {success:false},{success:true}]){reply=value;await assert.rejects(homeApi.joinLocation(code));await assert.rejects(accountApi.previewDeletion('me'));}
  reply={success:false};for(const operation of [()=>homeApi.removeMember('home','member'),()=>homeApi.updateMember('home','member',{role:'view',roomIds:null,deviceIds:null}),()=>homeApi.revokeInvitation('home','invite')])await assert.rejects(operation());
  reply={success:true,deleted:{kind:'users',id:'other'}};await assert.rejects(accountApi.deleteAccount('me','preview','me'));
  reply={success:true,deleted:{kind:'users',id:'me'}};await accountApi.deleteAccount('me','preview','me');assert.equal(calls.at(-1).args[0],'/auth/me');assert.deepEqual(JSON.parse(calls.at(-1).args[1].body),{confirmation:'me',previewToken:'preview'});
});

const componentCode=(await transformWithOxc(await readFile(new URL('../src/components/AccountDeletion.tsx',import.meta.url),'utf8'),'AccountDeletion.tsx',{jsx:{runtime:'classic',pragma:'fixtureJsx'}})).code.replace(/^import [^\n]*\n/gm,'').replace(/^export /gm,'');
function deletionFixture(operations={}){
  let cursor=0,tree,identity='session-a',writes=0;const hooks=[],effects=[],calls=[];const props={userId:'user-a',onDeleted:value=>calls.push(value)};
  const context=vm.createContext({useState:initial=>{const i=cursor++;if(!(i in hooks))hooks[i]=initial;return[hooks[i],value=>{writes++;hooks[i]=typeof value==='function'?value(hooks[i]):value;}];},useRef:initial=>{const i=cursor++;return hooks[i]||={current:initial};},useEffect:callback=>{const i=cursor++;if(!(i in hooks)){hooks[i]={};effects.push(()=>{hooks[i].cleanup=callback();});}},fixtureJsx:(type,props,...children)=>({type,props:{...props,children:children.length===1?children[0]:children}}),authStorage:{getSessionIdentity:()=>identity,isCurrentSession:expected=>expected===identity},ApiError:Error,accountApi:{previewDeletion:operations.preview||(async()=>({kind:'users',id:'user-a',token:'review',warnings:[],impact:[{label:'Owned homes deleted',count:2}]})),deleteAccount:operations.remove||(async()=>{})}});
  vm.runInContext(componentCode+'\nglobalThis.Component=AccountDeletion;',context);
  const render=()=>{cursor=0;tree=context.Component(props);effects.splice(0).forEach(fn=>fn());};
  const nodes=()=>{const out=[];const walk=node=>{if(Array.isArray(node))return node.forEach(walk);if(!node||typeof node!=='object')return;out.push(node);walk(node.props?.children);};walk(tree);return out;};
  const text=node=>Array.isArray(node)?node.map(text).join(' '):node&&typeof node==='object'?text(node.props?.children):typeof node==='string'||typeof node==='number'?String(node):'';
  render();return{render,nodes,text:()=>text(tree),calls,button:label=>nodes().find(node=>node.type==='button'&&text(node)===label),logout:()=>{identity='session-b';},unmount:()=>hooks.forEach(hook=>hook?.cleanup?.()),get writes(){return writes;}};
}
test('account deletion requires review and typed own ID, blocks duplicate submits and binds completion to its session',async()=>{
  for(const exit of ['finish','logout','unmount']){
    const save=deferred();let removes=0;const f=deletionFixture({remove:async()=>{removes++;return save.promise;}});
    f.button('Review account deletion').props.onClick();await settle();f.render();assert.match(f.text(),/Owned homes deleted/);
    const remove=f.button('Permanently delete my account');assert.equal(remove.props.disabled,true);remove.props.onClick();assert.equal(removes,0);
    f.nodes().find(node=>node.type==='input').props.onChange({target:{value:'user-a'}});f.render();const submit=f.button('Permanently delete my account').props.onClick;submit();submit();assert.equal(removes,1);
    if(exit!=='finish')f[exit]();const writes=f.writes;save.resolve();await settle();
    assert.deepEqual(f.calls,exit==='logout'?[]:['session-a']);if(exit!=='finish')assert.equal(f.writes,writes);f.unmount();
  }
});

const settingsCode=(await transformWithOxc(await readFile(new URL('../src/components/SettingsScreen.tsx',import.meta.url),'utf8'),'SettingsScreen.tsx',{jsx:{runtime:'classic',pragma:'fixtureJsx',pragmaFrag:'Fragment'}})).code.replace(/^import [^\n]*\n/gm,'').replace(/^export /gm,'');
test('native Settings dialog opens/closes with its lifecycle and dismisses before notifications or sign-in',()=>{
  let cursor=0,tree;const hooks=[],effects=[],events=[];
  class Element {isConnected=true;focus(){events.push('focus');}}
  const trigger=new Element(),dialog={open:false,showModal(){this.open=true;events.push('show');},close(){this.open=false;events.push('dialog-close');}};
  const props={isOpen:false,onClose:()=>events.push('close'),onOpenSignIn:()=>events.push('sign-in'),onNotifications:()=>events.push('notifications'),onHomeSaved(){},isSignedIn:true,currentUser:{id:'user-a',full_name:'Account',email:'account@example.test'},notifications:{enabled:false,systemBusy:true,setSystemEnabled(){}},lock:{supported:false}};
  const context=vm.createContext({useState:initial=>{const i=cursor++;if(!(i in hooks))hooks[i]=typeof initial==='function'?initial():initial;return[hooks[i],value=>{hooks[i]=typeof value==='function'?value(hooks[i]):value;}];},navigator:{},window:{},isNativeDevice:false,useRef:value=>{const i=cursor++;return hooks[i]||={current:value};},useEffect:(effect,deps)=>{const i=cursor++,previous=hooks[i];if(!previous||deps.some((value,key)=>value!==previous.deps[key]))effects.push(()=>{previous?.cleanup?.();hooks[i]={deps,cleanup:effect()};});},fixtureJsx:(type,attrs,...children)=>{if(type==='dialog'&&attrs.ref)attrs.ref.current=dialog;return{type,props:{...attrs,children:children.length===1?children[0]:children}};},Fragment:'Fragment',document:{activeElement:trigger},HTMLElement:Element,ArrowLeft:'ArrowLeft',LogOut:'LogOut',ProfileEditor:'ProfileEditor',AccountDeletion:'AccountDeletion',HomeWifiSettings:'HomeWifiSettings'});
  vm.runInContext(settingsCode+'\nglobalThis.Component=SettingsScreen;',context);
  const render=()=>{cursor=0;tree=context.Component(props);effects.splice(0).forEach(fn=>fn());};
  const text=node=>Array.isArray(node)?node.map(text).join(' '):node&&typeof node==='object'?text(node.props?.children):typeof node==='string'?node:'';
  const nodes=()=>{const out=[];const walk=node=>{if(Array.isArray(node))return node.forEach(walk);if(!node||typeof node!=='object')return;out.push(node);walk(node.props?.children);};walk(tree);return out;};
  render();assert.equal(dialog.open,false);props.isOpen=true;render();assert.equal(dialog.open,true);
  nodes().find(node=>node.type==='button'&&text(node)==='View notifications').props.onClick();assert.deepEqual(events.slice(-2),['close','notifications']);
  assert.equal(nodes().find(node=>node.type==='button'&&text(node)==='Enable system alerts').props.disabled,true);
  let prevented=false;tree.props.onCancel({preventDefault(){prevented=true;}});assert.equal(prevented,true);assert.equal(events.at(-1),'close');
  props.isOpen=false;render();assert.equal(dialog.open,false);assert.equal(events.at(-1),'focus');
  props.isOpen=true;props.isSignedIn=false;render();nodes().find(node=>node.type==='button'&&text(node).trim()==='Sign in').props.onClick();assert.deepEqual(events.slice(-2),['close','sign-in']);
});
