import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';

// Compile the actual App callback bodies, rather than recreating their decisions
// in a parallel controller. The inert environment records their observable work.
const source=await readFile(new URL('../src/App.tsx',import.meta.url),'utf8');
function bodyAfter(marker){
  const at=source.indexOf(marker);assert.ok(at>=0,'App callback marker: '+marker);
  const begin=at+marker.length-1;assert.equal(source[begin],'{');let depth=1,quote;
  for(let index=begin+1;index<source.length;index++){
    const char=source[index];if(quote){if(char==='\\')index++;else if(char===quote)quote=undefined;continue;}
    if(char==='"'||char==="'"||char==='`'){quote=char;continue;}
    if(char==='{')depth++;if(char==='}'&&!--depth)return source.slice(begin+1,index);
  }
  throw new Error('Unclosed App callback '+marker);
}
const accepted=bodyAfter('startHomeInvitationHandoff(code => {');
const cleared=bodyAfter('const clearInvitation = () => {');
const joined=bodyAfter('onJoined={async id => {');
const key=/<JoinHomeDialog\s+key=\{([^\r\n]+)\}/.exec(source)?.[1];assert.ok(key,'Join dialog must have an explicit scope key');
const compiled=(await transformWithOxc(`const clearInvitation=()=>{${cleared}};globalThis.handlers={accept:code=>{${accepted}},clear:clearInvitation,joined:async id=>{${joined}},key:${key}};`,'invitation-handlers.ts',{})).code;
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};

function fixture(){
  const state={checkpoint:0,code:'',open:false,signin:false,token:'token-a',identity:'session-a',homeId:'home-a',homeGeneration:0};
  const refs={invitationGeneration:{current:0},initialInviteCode:{current:''},deniedHomes:{current:new Set()},homesFetch:{current:0},homesRef:{current:[]}};
  const events=[];let homes=Promise.resolve([{id:'joined-home'}]),getHomes=0;
  const window={location:{href:'https://neurolinx.in/neuro-series/?keep=1&invite=old#invite=old&other=ok'},history:{state:null,replaceState(_state,_unused,url){events.push(['url',url]);window.location.href=new URL(url,window.location.href).href;}}};
  const render=()=>{
    const expectedIdentity=state.identity;
    const context=vm.createContext({...refs,URL,URLSearchParams,window,sessionIdentity:state.identity,invitationCheckpoint:state.checkpoint,inviteCode:state.code,homeCheckpoint:{homeId:state.homeId,generation:state.homeGeneration},
      authStorage:{getToken:()=>state.token},setInvitationCheckpoint:value=>{state.checkpoint=value;events.push(['checkpoint',value]);},setInviteCode:value=>{state.code=value;},setIsJoinOpen:value=>{state.open=value;},setIsSignInOpen:value=>{state.signin=value;},clearPendingHomeInvitation:()=>events.push(['cleared']),
      homeApi:{getHomes:()=>{getHomes++;return homes;}},inCurrentHome:snapshot=>expectedIdentity===state.identity&&snapshot.homeId===state.homeId&&snapshot.generation===state.homeGeneration,
      setHomes:value=>events.push(['homes',value.map(home=>home.id)]),activateHome:value=>events.push(['activate',value.id]),setHomesLoadFailed:value=>events.push(['load-failed',value]),setIsSetupHomeOpen:value=>events.push(['setup',value]),homeStorage:{setActiveHomeId:value=>events.push(['stored',value])},setActiveTab:value=>events.push(['tab',value]),
    });vm.runInContext(compiled,context);return context.handlers;
  };
  return{state,refs,events,render,respond:value=>{homes=value;},get getHomes(){return getHomes;}};
}

test('same-code App handoff advances render state and remounts the dialog instead of stranding its completion',async()=>{
  const f=fixture(),initial=f.render();initial.accept('same-code');const first=f.render();
  first.accept('same-code');const second=f.render();assert.equal(f.state.code,'same-code');assert.equal(f.state.open,true);assert.notEqual(first.key,second.key);assert.equal(f.state.checkpoint,f.refs.invitationGeneration.current);
  await assert.rejects(first.joined('joined-home'),/current invitation/);assert.equal(f.getHomes,0);
  await second.joined('joined-home');assert.deepEqual(f.events.filter(event=>event[0]==='activate'),[['activate','joined-home']]);assert.equal(f.state.open,false);assert.equal(f.state.code,'');
});
test('a newer invitation arriving during old getHomes cannot activate or clear the newer link',async()=>{
  const f=fixture(),pending=deferred();f.render().accept('first');const first=f.render();f.respond(pending.promise);const work=first.joined('joined-home');assert.equal(f.getHomes,1);
  first.accept('second');const second=f.render();pending.resolve([{id:'joined-home'}]);await assert.rejects(work,/Refresh your home list/);
  assert.equal(f.state.code,'second');assert.equal(f.state.open,true);assert.equal(f.events.some(event=>event[0]==='activate'),false);assert.notEqual(first.key,second.key);
});
test('closing and reopening the same link invalidates the old completion and preserves unrelated URL state',async()=>{
  const f=fixture();f.render().accept('same');const old=f.render();old.clear();assert.equal(f.state.open,false);assert.equal(f.refs.initialInviteCode.current,'');assert.equal(f.events.at(-1)[1],'/neuro-series/?keep=1#other=ok');
  f.render().accept('same');const reopened=f.render();assert.notEqual(old.key,reopened.key);await assert.rejects(old.joined('joined-home'),/current invitation/);assert.equal(f.getHomes,0);
});
test('session replacement and home A→B→A invalidate an already joined home-list response',async()=>{
  for(const transition of ['new-token','new-identity','new-home','return-home']){
    const f=fixture(),pending=deferred();f.render().accept('link');const active=f.render();f.respond(pending.promise);const work=active.joined('joined-home');
    if(transition==='new-token')f.state.token='token-b';else if(transition==='new-identity')f.state.identity='session-b';else{f.state.homeId='home-b';f.state.homeGeneration++;if(transition==='return-home'){f.state.homeId='home-a';f.state.homeGeneration++;}}
    pending.resolve([{id:'joined-home'}]);await assert.rejects(work,/Refresh your home list/,transition);assert.equal(f.events.some(event=>event[0]==='activate'||event[0]==='homes'),false,transition);
  }
});
test('captured native invitation opens sign-in when no current account exists',()=>{
  const f=fixture();f.state.token=null;f.render().accept('pending-link');assert.equal(f.state.signin,true);assert.equal(f.state.open,true);assert.equal(f.state.code,'pending-link');assert.equal(f.refs.initialInviteCode.current,'pending-link');assert.equal(f.getHomes,0);
});
