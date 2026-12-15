import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import { accessSummary, accessRoleLabel } from '../src/utils/accessSummary.ts';
import { supportDiagnosticSummary } from '../src/utils/supportDiagnostics.ts';
import { otaEligibility, otaSelectionReview } from '../src/utils/otaSelection.ts';
import { buildHomeInvitationUrl, parseHomeInvitationCode } from '../src/utils/homeInvitation.ts';
import { notificationSnapshot } from '../src/utils/notificationState.ts';

const sources = new Map(await Promise.all(['PermissionEditor','InviteMemberModal','JoinHomeDialog','HomeInviteQrScanner','ExploreScreen','MenuTabContent','HelpCenter','NotificationCenter','OtaScreen','OtaDatabaseBrowser','OtaDatabasePanel'].map(async name => {
  const source = await readFile(new URL('../src/components/'+name+'.tsx',import.meta.url),'utf8');
  const code = (await transformWithOxc(source,name+'.tsx',{jsx:{runtime:'classic',pragma:'fixtureJsx',pragmaFrag:'Fragment'}})).code.replace(/^import [^\n]*\n/gm,'').replace(/^export default /gm,'').replace(/^export /gm,'');
  return [name,{code,source}];
})));
const flattenText = node => Array.isArray(node) ? node.map(flattenText).join(' ') : node && typeof node === 'object' ? flattenText(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
const settle = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject}; };

// Actual transformed components, inert JSX and mocked platform APIs. Nothing here
// can publish MQTT, redeem a real invitation, open a camera, or contact providers.
function fixture(name,props={},overrides={}) {
  let cursor=0,tree,effects=[],identity='session-a',now=Date.now(),reduced=!!overrides.reduced;
  const hooks=[],timers=new Map(),events=new Map(),storage=new Map([['ota-token','admin-token']]);let timerId=0;
  const calls={clipboard:[],requests:[],fetch:[],browser:[],focus:[],scrollIntoView:0};
  class Element {isConnected=true;focus(options){calls.focus.push(options);}select(){}showModal(){}close(){}querySelector(){return null;}querySelectorAll(){return [];}pause(){}play(){return Promise.resolve();}scrollIntoView(){calls.scrollIntoView++;}closest(selector){return selector==='main'?overrides.main||null:null;}}
  class Clock extends Date {constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
  const addEventListener=(name,fn)=>{const items=events.get(name)||new Set();items.add(fn);events.set(name,items);};
  const removeEventListener=(name,fn)=>events.get(name)?.delete(fn);
  const setTimer=fn=>{const id=++timerId;timers.set(id,fn);return id;};
  const useState=initial=>{const i=cursor++;if(!(i in hooks))hooks[i]=typeof initial==='function'?initial():initial;return[hooks[i],value=>{hooks[i]=typeof value==='function'?value(hooks[i]):value;}];};
  const useRef=initial=>{const i=cursor++;return hooks[i]||={current:initial};};
  const useEffect=(effect,deps)=>{const i=cursor++,old=hooks[i];if(!old||!deps||deps.some((value,key)=>value!==old.deps[key]))effects.push(()=>{old?.cleanup?.();hooks[i]={deps,cleanup:effect()};});};
  const useCallback=(fn,deps)=>{const i=cursor++,old=hooks[i];if(!old||deps.some((value,key)=>value!==old.deps[key]))hooks[i]={deps,value:fn};return hooks[i].value;};
  const icons=Object.fromEntries((sources.get(name).source.match(/import \{([^}]+)\} from 'lucide-react'/)?.[1]||'').split(',').filter(Boolean).map(value=>{const key=value.trim().split(/\s+as\s+/).at(-1);return[key,key];}));
  const context=vm.createContext({Date:Clock,console,URL,URLSearchParams,AbortController,HTMLElement:Element,...icons,useState,useRef,useEffect,useLayoutEffect:useEffect,useCallback,Fragment:'Fragment',
    fixtureJsx:(type,attributes,...children)=>{if(attributes?.ref&&!attributes.ref.current)attributes.ref.current=new Element();return{type,props:{...attributes,children:children.length===1?children[0]:children}};},
    accessSummary,accessRoleLabel,supportDiagnosticSummary,otaEligibility:(device,model,jobs,time=now)=>otaEligibility(device,model,jobs,time),otaSelectionReview:(ids,devices,model,jobs,time=now)=>otaSelectionReview(ids,devices,model,jobs,time),buildHomeInvitationUrl,parseHomeInvitationCode,
    Modal:'Modal',PermissionEditor:'PermissionEditor',HomeInviteQrScanner:'HomeInviteQrScanner',OtaDatabasePanel:'OtaDatabasePanel',
    authStorage:{getSessionIdentity:()=>identity,isCurrentSession:value=>value===identity},
    homeApi:{getInvitations:async()=>[],getMembers:async()=>[],getHomes:async()=>[],...overrides.homeApi},
    Capacitor:{isNativePlatform:()=>!!overrides.native},Camera:overrides.Camera||{},QRCode:{toDataURL:async()=> 'data:image/png;fixture'},
    Browser:{open:async payload=>calls.browser.push(payload)},getAssetUrl:value=>value,
    VoiceIntegrationPanel:'VoiceIntegrationPanel',getAlexaSkillLink:()=>null,openAlexaSkillLink:async()=>{},
    navigator:{clipboard:{writeText:async value=>calls.clipboard.push(value)},...overrides.navigator},
    document:{documentElement:{dataset:{kiosk:overrides.kiosk?'true':undefined}},activeElement:null,hidden:false,visibilityState:'visible',addEventListener,removeEventListener,getElementById:()=>new Element()},
    window:{setInterval:setTimer,clearInterval:id=>timers.delete(id),setTimeout:setTimer,clearTimeout:id=>timers.delete(id),addEventListener,removeEventListener,matchMedia:()=>({matches:reduced})},
    setInterval:setTimer,clearInterval:id=>timers.delete(id),setTimeout:setTimer,clearTimeout:id=>timers.delete(id),
    sessionStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    OTA_TOKEN:'ota-token',API_BASE_URL:'https://invalid.local/api',WEBSOCKET_URL:'wss://invalid.local',
    WebSocket:class{send(){}close(){}},
    otaApi:{request:async(path,body)=>{calls.requests.push({path,body});return overrides.otaRequest?.(path,body)??{devices:[],jobs:[]};}},
    fetch:async(...args)=>{calls.fetch.push(args);if(!overrides.fetch)throw new Error('Network disabled in fixture');return overrides.fetch(...args);},
  });
  vm.runInContext(sources.get(name).code+'\nglobalThis.Component='+(overrides.component||name)+';',context);
  const render=()=>{cursor=0;effects=[];tree=context.Component(props);const pending=effects;effects=[];pending.forEach(fn=>fn());};
  const nodes=()=>{const out=[];const walk=node=>{if(Array.isArray(node))return node.forEach(walk);if(!node||typeof node!=='object')return;if(node.type)out.push(node);walk(node.props?.children);};walk(tree);return out;};
  render();
  return{props,calls,timers,render,nodes,text:()=>flattenText(tree).replace(/\s+/g,' ').trim(),button:label=>nodes().find(node=>node.type==='button'&&flattenText(node).replace(/\s+/g,' ').trim()===label),
    unmount:()=>hooks.forEach(hook=>hook?.cleanup?.()),invalidate:()=>{identity='session-b';},advance:ms=>{now+=ms;[...timers.values()].forEach(fn=>fn());},setReduced:value=>{reduced=value;}};
}
const home={id:'home-a',owner_id:'owner',name:'Family home',property_type:'House'};
const rooms=[{id:'r1',name:'Office',home_id:'home-a'},{id:'r2',name:'Bedroom',home_id:'home-a'}];
const devices=[{id:'d1',custom_name:'Desk light',room_id:'r1'},{id:'d2',custom_name:'Bedside light',room_id:'r2'},{id:'d3',custom_name:'Hall light',room_id:null}];

test('actual permission editor previews the union of room and device scope and keeps empty scope restricted',()=>{
  const props={value:{role:'view',roomIds:['r1'],deviceIds:['d3']},rooms,devices,onChange:value=>{props.value=value;}};
  const f=fixture('PermissionEditor',props);const preview=()=>f.nodes().find(node=>node.props['aria-label']==='Access preview');
  assert.match(flattenText(preview()),/View only.*1 rooms \+ 1 individual devices.*Office.*Desk light.*Hall light/);
  assert.doesNotMatch(flattenText(preview()),/Bedside light/);
  f.nodes().find(node=>node.type==='select'&&node.props.value==='selected').props.onChange({target:{value:'all'}});f.render();assert.match(flattenText(preview()),/All rooms and devices/);
  f.nodes().find(node=>node.type==='select'&&node.props.value==='all').props.onChange({target:{value:'selected'}});f.render();assert.equal(props.value.roomIds.length,0);assert.match(flattenText(preview()),/No rooms or devices selected/);assert.doesNotMatch(flattenText(preview()),/All rooms and devices/);
});

test('generated invitation keeps its stored grant and blocks sharing after expiry without a new invite',async()=>{
  let creates=0;const copied=[];const f=fixture('InviteMemberModal',{home,rooms,devices,onClose(){}},{native:true,homeApi:{createInvitation:async(_id,_email,access)=>{creates++;assert.equal(access.role,'view');return{success:true,id:'invite-a',code:'a'.repeat(32),expiresAt:new Date(Date.now()+30000).toISOString()};}},navigator:{clipboard:{writeText:async value=>copied.push(value)}}});
  await settle();f.render();assert.match(f.text(),/View only · All rooms and devices/);
  await f.nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});f.render();assert.equal(creates,1);assert.match(f.text(),/Single use · Expires/);
  const copy=f.nodes().find(node=>node.props['aria-label']==='Copy invitation link');await copy.props.onClick();assert.equal(copied.length,1);
  f.button('Create another invitation').props.onClick();f.render();f.nodes().find(node=>node.type==='input'&&node.props.name==='share-access'&&node.props.value==='control').props.onChange();f.render();
  const result=f.nodes().find(node=>node.props['aria-labelledby']==='generated-invite-title');assert.match(flattenText(result),/View only/);assert.equal(creates,1);
  f.advance(31000);f.render();assert.equal(f.nodes().find(node=>node.props['aria-label']==='Copy invitation link').props.disabled,true);await copy.props.onClick();assert.equal(copied.length,1);
  let prevented=false;await f.nodes().find(node=>node.type==='a'&&node.props.className==='share-home-whatsapp').props.onClick({preventDefault(){prevented=true;},currentTarget:{href:'https://wa.me/fixture'}});assert.equal(prevented,true);assert.equal(f.calls.browser.length,0);f.unmount();
});

test('direct member management exposes actual scoped targets without an invitation creation form',async()=>{
  const f=fixture('InviteMemberModal',{home,rooms,devices,onClose(){},managementOnly:true},{homeApi:{getMembers:async()=>[{id:'member',full_name:'Household member',role:'view',room_ids:['r1'],device_ids:['d3']}],getInvitations:async()=>[]}});
  await settle();f.render();assert.match(f.text(),/Manage home access.*Household member.*View only.*Office.*Desk light.*Hall light/);assert.doesNotMatch(f.text(),/Generate invitation/);assert.equal(f.nodes().some(node=>node.type==='form'),false);assert.ok(f.button('Edit access'));assert.ok(f.button('Remove access'));f.unmount();
});

test('join redeems once, reviews authorized identity/access, and retries opening without consuming again',async()=>{
  let joins=0,opens=0;const f=fixture('JoinHomeDialog',{initialCode:'a'.repeat(32),onClose(){},onJoined:async id=>{assert.equal(id,'home-a');if(++opens===1)throw new Error('mock refresh unavailable');}},{homeApi:{joinLocation:async()=>{joins++;return'home-a';},getHomes:async()=>[{...home,access_role:'view',access_room_ids:['r1'],access_device_ids:[]}]}});
  await f.nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});f.render();assert.equal(joins,1);assert.equal(opens,0);assert.match(f.text(),/You joined Family home.*View only.*1 rooms \+ 0 individual devices/);assert.ok(f.button('Open home'));
  await f.nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});f.render();assert.ok(f.button('Try loading home'));
  await f.nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});assert.equal(joins,1);assert.equal(opens,2);f.unmount();
});

test('join summary from an old session cannot update the current account',async()=>{
  const read=deferred();let opens=0;const f=fixture('JoinHomeDialog',{initialCode:'a'.repeat(32),onClose(){},onJoined:async()=>opens++},{homeApi:{joinLocation:async()=> 'home-a',getHomes:()=>read.promise}});
  const pending=f.nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});await settle();f.invalidate();read.resolve([{...home,name:'Private old account home',access_role:'control'}]);await pending;f.render();assert.doesNotMatch(f.text(),/Private old account home/);assert.equal(opens,0);f.unmount();
});

test('native denied-camera path offers paste without opening a media stream or redeeming',async()=>{
  let media=0,paste=0,detected=0;const f=fixture('HomeInviteQrScanner',{onDetected:()=>detected++,onPaste:()=>paste++},{native:true,Camera:{checkPermissions:async()=>({camera:'denied'}),requestPermissions:async()=>({camera:'denied'})},navigator:{mediaDevices:{getUserMedia:async()=>{media++;throw new Error('disabled');}}}});
  f.nodes().find(node=>node.props['data-scan-start']!==undefined).props.onClick();await settle();f.render();assert.match(f.text(),/Camera permission was denied/);f.button('Paste invitation link instead').props.onClick();assert.equal(paste,1);assert.equal(media,0);assert.equal(detected,0);f.unmount();
});

test('late camera permission success after closing stops every track and cannot detect or join',async()=>{
  const media=deferred();let stops=0,detected=0;const f=fixture('HomeInviteQrScanner',{onDetected:()=>detected++,onPaste(){}},{navigator:{mediaDevices:{getUserMedia:()=>media.promise}}});
  f.nodes().find(node=>node.props['data-scan-start']!==undefined).props.onClick();f.unmount();media.resolve({getTracks:()=>[{stop:()=>stops++},{stop:()=>stops++}]});await settle();assert.equal(stops,2);assert.equal(detected,0);
});

test('Explore View all opens real full collections, catalog navigation is real, and rotation can pause',()=>{
  let catalog=0;const f=fixture('ExploreScreen',{onBrowseDevices:()=>catalog++});assert.equal(f.timers.size,1);f.button('Pause inspiration slides').props.onClick();f.render();assert.equal(f.timers.size,0);
  f.nodes().filter(node=>node.type==='button'&&flattenText(node).startsWith('View all'))[0].props.onClick();f.render();assert.match(f.text(),/Scene inspiration.*No installable templates.*Away from home.*Welcome home.*Quiet evening/);
  f.button('← Back to Explore').props.onClick();f.render();f.nodes().filter(node=>node.type==='button'&&flattenText(node).startsWith('View all'))[2].props.onClick();f.render();f.button('Open supported device catalog').props.onClick();assert.equal(catalog,1);f.unmount();
  const reduced=fixture('ExploreScreen',{}, {reduced:true});assert.equal(reduced.timers.size,0);reduced.unmount();
});

test('Explore collection transitions reset only their containing main and do not scroll the heading behind the header',()=>{
  const main={scrollTop:56},unrelatedMain={scrollTop:123};const f=fixture('ExploreScreen',{}, {main});
  const links=f.nodes().filter(node=>node.type==='button'&&node.props['aria-label']?.startsWith('View all '));
  assert.deepEqual(links.map(node=>node.props['aria-label']),['View all scene inspiration','View all automation concepts','View all device models']);
  main.scrollTop=56;links[0].props.onClick();f.render();assert.equal(main.scrollTop,0);assert.equal(unrelatedMain.scrollTop,123);assert.equal(f.calls.scrollIntoView,0);assert.equal(f.calls.focus.at(-1).preventScroll,true);assert.ok(f.button('← Back to Explore'));
  main.scrollTop=280;f.render();assert.equal(main.scrollTop,280,'An ordinary render must preserve collection scrolling');
  f.button('← Back to Explore').props.onClick();f.render();assert.equal(main.scrollTop,0);assert.equal(unrelatedMain.scrollTop,123);assert.equal(f.calls.scrollIntoView,0);f.unmount();
});

test('kiosk Explore does not start automatic rotation but manual slides and full collections still work',()=>{
  const f=fixture('ExploreScreen',{}, {kiosk:true});assert.equal(f.timers.size,0);assert.match(f.text(),/Slides stay still on this display/);assert.equal(f.button('Pause inspiration slides'),undefined);
  f.nodes().find(node=>node.props['aria-label']==='Show slide 2').props.onClick();f.render();assert.equal(f.nodes().find(node=>node.props.className==='explore-hero-track').props.style.transform,'translateX(-100%)');assert.equal(f.timers.size,0);
  f.nodes().find(node=>node.props['aria-label']==='View all automation concepts').props.onClick();f.render();assert.match(f.text(),/Automation concepts.*No installable templates/);f.button('← Back to Explore').props.onClick();f.render();assert.equal(f.timers.size,0);f.unmount();
});

test('Menu shows both voice brands and opens setup without claiming a linked account',()=>{
  for(const [provider,icon] of [['Alexa','brands/alexa.svg'],['Google Home','brands/google-home.svg']]){
    const f=fixture('MenuTabContent',{isSignedIn:true,onBrowse(){},onJoin(){},onSettings(){},onHelp(){}});
    const row=f.nodes().find(node=>node.type==='button'&&flattenText(node).includes(provider));assert.ok(row);
    assert.ok(f.nodes().some(node=>node.type==='img'&&node.props.src===icon));assert.match(f.text(),/Google Home Not yet available/);
    row.props.onClick();f.render();assert.ok(f.nodes().some(node=>node.type==='Modal'&&node.props.title==='Voice Integration'));
    const panel=f.nodes().find(node=>node.type==='VoiceIntegrationPanel');assert.ok(panel);assert.equal(panel.props.skillUrl,null);assert.equal(typeof panel.props.onOpenSkill,'function');
    assert.match(f.text(),/Available in Neuro Touch/);assert.doesNotMatch(f.text(),/account connected|account linked|coming soon/i);assert.equal(f.nodes().some(node=>node.type==='button'&&flattenText(node)==='Connect'),false);f.unmount();
  }
});

test('support summary is allowlisted and copying needs review plus a user gesture',async()=>{
  const input={appVersion:'1.2.3',errorCode:'WIFI_DISABLED',topic:'pairing',email:'private@example.test',password:'TOP_SECRET',rawError:'https://secret.invalid?token=secret'};
  const summary=supportDiagnosticSummary(input);assert.match(summary,/1\.2\.3.*\nHelp topic: pairing.*\nError code: WIFI_DISABLED/);assert.doesNotMatch(summary,/private@|TOP_SECRET|secret.invalid/);assert.match(supportDiagnosticSummary({errorCode:'TOP_SECRET'}),/Not provided/);
  const f=fixture('HelpCenter',{topic:'contact',diagnostics:input,onSelect(){},onClose(){}});assert.equal(f.nodes().some(node=>node.type==='textarea'),false);assert.equal(f.calls.clipboard.length,0);f.button('Review diagnostic summary').props.onClick();f.render();assert.equal(f.calls.clipboard.length,0);await f.button('Copy reviewed summary').props.onClick();await settle();assert.equal(f.calls.clipboard[0],summary);f.unmount();
});

test('support copy fallback leaves reviewed text available when the clipboard API is absent',async()=>{
  const f=fixture('HelpCenter',{topic:'contact',onSelect(){},onClose(){}},{navigator:{clipboard:undefined}});f.button('Review diagnostic summary').props.onClick();f.render();await f.button('Copy reviewed summary').props.onClick();await settle();f.render();assert.match(f.text(),/Copy the reviewed text from the field/);assert.equal(f.calls.clipboard.length,0);assert.equal(f.nodes().find(node=>node.type==='textarea').props.readOnly,true);f.unmount();
});

test('notifications keep date/home grouping and route only explicit authorized target IDs',()=>{
  const homeId='11111111-1111-4111-8111-111111111111',deviceId='22222222-2222-4222-8222-222222222222',opened=[];
  const items=notificationSnapshot([{id:'1',home_id:homeId,device_id:deviceId,device_name:'Office meter',home_name:'Family home',kind:'offline',created_at:'2026-12-03T16:00:00Z',read:false},{id:'2',home_id:homeId,device_id:null,device_name:'Removed device',home_name:'Family home',kind:'alert',created_at:'2026-12-04T04:00:00Z',read:true}]);
  const f=fixture('NotificationCenter',{notifications:{items,permission:'denied',enabled:true,markingRead:[],refresh(){},markRead(){}},onClose(){},onOpenDevice:target=>opened.push(target),onOpenSettings(){}});assert.match(f.text(),/Blocked or unavailable in system settings.*in-app inbox remains available/);assert.equal(f.nodes().filter(node=>node.type==='h3').length,2);assert.equal(f.nodes().filter(node=>node.type==='button'&&flattenText(node)==='Open device').length,1);f.button('Open device').props.onClick();assert.equal(JSON.stringify(opened),JSON.stringify([{homeId,deviceId}]));
  assert.throws(()=>notificationSnapshot([{...items[0],device_id:'other-user-id'}]));
});

test('OTA review rejects missing, stale, incompatible, duplicate and active targets without guessing eligibility',()=>{
  const now=Date.now(),device={id:'d1',device_id:'fixture-TP4',custom_name:'Fixture panel',model_code:'TP4',is_online:true,last_seen_at:new Date(now).toISOString(),home_name:'Fixture home',room_name:null};
  assert.equal(otaSelectionReview(['d1'],[device],'TP4',[],now).valid,true);
  for(const [ids,rows,model,jobs] of [[['gone'],[device],'TP4',[]],[['d1','d1'],[device],'TP4',[]],[['d1'],[{...device,last_seen_at:null}],'TP4',[]],[['d1'],[{...device,last_seen_at:new Date(now-12001).toISOString()}],'TP4',[]],[['d1'],[{...device,last_seen_at:new Date(now+6000).toISOString()}],'TP4',[]],[['d1'],[device],'TP8',[]],[['d1'],[device],'TP4',[{device_id:'d1',status:'queued'}]]])assert.equal(otaSelectionReview(ids,rows,model,jobs,now).valid,false);
});

test('actual OTA handlers keep offline selections removable and block stale submission after confirmation',async()=>{
  let rows=[{id:'d1',device_id:'fixture-TP4',custom_name:'Fixture panel',model_code:'TP4',is_online:true,last_seen_at:new Date(Date.now()+1000).toISOString(),home_name:'Fixture home',room_name:null}];
  const firmware={id:'firmware',filename:'fixture.bin',model_code:'TP4',version:'1.1.0',sha256:'a'.repeat(64),byte_size:100};
  const f=fixture('OtaScreen',{}, {otaRequest:async path=>path==='/ota/devices'?{devices:rows}:path==='/ota/jobs'?{jobs:[]}:null,fetch:async()=>({ok:true,json:async()=>({firmware})})});await settle();f.render();
  f.nodes().find(node=>node.type==='select').props.onChange({target:{value:'TP4'}});f.render();f.nodes().find(node=>node.type==='input'&&node.props.placeholder==='e.g. 1.1.0').props.onChange({target:{value:'1.1.0'}});f.nodes().find(node=>node.type==='input'&&node.props.type==='file').props.onChange({target:{files:[{name:'fixture.bin',size:100}]}});f.render();await f.button('Upload firmware').props.onClick();f.render();f.render();
  f.nodes().find(node=>node.props['aria-label']==='Select fixture-TP4').props.onChange({target:{checked:true}});f.render();f.render();assert.match(f.text(),/Exact targets for this submission.*Fixture panel.*fixture-TP4.*Fixture home/);
  f.nodes().find(node=>node.type==='input'&&node.props.type==='checkbox'&&!node.props['aria-label']).props.onChange({target:{checked:true}});f.render();const submit=f.button('Submit firmware update').props.onClick;assert.equal(f.button('Submit firmware update').props.disabled,false);
  f.advance(15000);await submit();f.render();assert.equal(f.calls.requests.filter(call=>call.path==='/ota/jobs'&&call.body).length,0);assert.match(f.text(),/no longer all eligible/);
  rows=[{...rows[0],is_online:false}];await f.button('Refresh list').props.onClick();await settle();f.render();assert.equal(f.nodes().find(node=>node.props['aria-label']==='Select fixture-TP4').props.disabled,false);f.button('Remove target').props.onClick();f.render();assert.match(f.text(),/0 devices selected/);f.unmount();
});

test('owned-home database browser distinguishes an empty owner tree and ignores a previous user response',async()=>{
  const oldHomes=deferred();let deletions=0;const users=[{id:'user-a',full_name:'First owner',homes:1,devices:1},{id:'user-b',full_name:'Shared member only',homes:0,devices:0}];
  const f=fixture('OtaDatabaseBrowser',{isActive:true,revision:0,deletionBusy:false,onReviewDelete:()=>deletions++},{otaRequest:async path=>path.includes('/users?')?{users,total:2}:path.includes('/user-a/homes')?oldHomes.promise:path.includes('/user-b/homes')?{homes:[]}:assert.fail('Unexpected browse request '+path)});
  f.advance(0);await settle();f.render();f.nodes().find(node=>node.type==='button'&&flattenText(node).includes('First owner')).props.onClick();f.render();f.nodes().find(node=>node.type==='button'&&flattenText(node).includes('Shared member only')).props.onClick();f.render();await settle();f.render();assert.match(f.text(),/no owned homes.*may still be a member/);
  oldHomes.resolve({homes:[{id:'private-old-home',name:'Old owner private home',rooms:1,devices:1}]});await settle();f.render();assert.doesNotMatch(f.text(),/Old owner private home/);assert.equal(deletions,0);assert.equal(f.calls.requests.some(call=>call.body),false);f.unmount();
});

test('long OTA deletion review isolates scrolling content from cancellation and final action controls',()=>{
  let closed=0;const preview={kind:'rooms',id:'fixture-record',label:'Fixture room',summary:'Review only',confirmation:'fixture-record',expiresAt:new Date(Date.now()+60000).toISOString(),warnings:['Service records only'],impact:Array.from({length:30},(_,i)=>({label:'Fixture impact '+i,count:i})),token:'fixture-only'};
  const f=fixture('OtaDatabasePanel',{preview,onClose:()=>closed++,onDeleted(){assert.fail('No deletion is authorized in this review');}},{component:'DeleteRecordDialog'});
  const dialog=f.nodes().find(node=>node.type==='dialog'),children=dialog.props.children.filter(Boolean),body=children.find(node=>node.props?.className==='ota-db-dialog-body');
  assert.ok(children.find(node=>node.type==='header'));assert.ok(children.find(node=>node.type==='footer'));assert.ok(body);assert.match(flattenText(body),/Fixture impact 29/);assert.doesNotMatch(flattenText(body),/Permanently delete|Keep record/);assert.equal(f.button('Permanently delete').props.disabled,true);
  f.button('Keep record').props.onClick();assert.equal(closed,1);assert.equal(f.calls.requests.length,0);f.unmount();
});

test('public policy and deletion pages retain mobile viewport, intrinsic wrapping, and a separate real deletion path',async()=>{
  for(const path of ['privacypolicy','deleteaccount']){const html=await readFile(new URL('../public/'+path+'/index.html',import.meta.url),'utf8');assert.match(html,/name="viewport"/);assert.match(html,/overflow-wrap:anywhere/);assert.match(html,/@media\(max-width:400px\)/);assert.match(html,/Settings → Delete account/);assert.doesNotMatch(html,/overflow-x:hidden/);}
});
