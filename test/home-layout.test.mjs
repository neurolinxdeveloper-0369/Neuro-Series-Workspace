import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import { transformWithOxc } from 'vite';
import { isDeviceOnline } from '../src/utils/deviceFreshness.ts';
import { connectionStatusLabel } from '../src/utils/commandStatus.ts';
import { HOME_ARTWORK_PATH, getRoomArtworkCandidates } from '../src/utils/roomArtwork.ts';
const HARDWARE_ICONS = [...(await readFile(new URL('../src/utils/icons.ts', import.meta.url), 'utf8')).matchAll(/"([^"\n]+\.png)"/g)].map(match => match[1]);

const sources=new Map(await Promise.all(['HomeDeviceCard','RoomOverviewCard','SmartHomeOverview','MenuTabContent'].map(async name=>[name,(await transformWithOxc(await readFile(new URL('../src/components/'+name+'.tsx',import.meta.url),'utf8'),name+'.tsx',{jsx:{runtime:'classic',pragma:'fixtureJsx'}})).code.replace(/^import [^\n]*\n/gm,'').replace(/^export /gm,'')])));
const text=node=>Array.isArray(node)?node.map(text).join(' '):node&&typeof node==='object'?text(node.props?.children):typeof node==='string'||typeof node==='number'?String(node):'';
function component(name,props){
  let cursor=0,tree;const hooks=[];
  const icons=Object.fromEntries(['ArrowRight','Cpu','House','Sparkles','Zap','Bell','ChevronRight','Grid2X2','Headset','Layers','Power','Settings','UserRound'].map(value=>[value,value]));
  const context=vm.createContext({...icons,HARDWARE_ICONS,ApplianceIcon:'ApplianceIcon',isDeviceOnline,connectionStatusLabel,HOME_ARTWORK_PATH,getRoomArtworkCandidates,getAssetUrl:value=>value,getRoomEmoji:()=>'🏠',Modal:'Modal',useState:initial=>{const index=cursor++;if(!(index in hooks))hooks[index]=typeof initial==='function'?initial():initial;return[hooks[index],value=>{hooks[index]=typeof value==='function'?value(hooks[index]):value;}];},fixtureJsx:(type,props,...children)=>({type,props:{...props,children}})});
  vm.runInContext(sources.get(name)+'\nglobalThis.Component='+name+';',context);
  const render=()=>{cursor=0;tree=context.Component(props);};
  const nodes=()=>{const result=[];const walk=node=>{if(Array.isArray(node))return node.forEach(walk);if(!node||typeof node!=='object')return;result.push(node);walk(node.props?.children);};walk(tree);return result;};
  render();return{render,nodes,text:()=>text(tree).replace(/\s+/g,' ').trim(),button:label=>nodes().find(node=>node.type==='button'&&text(node).replace(/\s+/g,' ').trim()===label)};
}
const device={id:'record-a',home_id:'home-a',device_id:'hardware-a-very-long-registered-identifier',custom_name:'Bedroom ceiling lights and bedside switches',model_code:'TP8',is_online:true,last_seen_at:new Date().toISOString()};

test('populated Home summary keeps actual device navigation and omits onboarding and assistant cards',()=>{
  let opens=0,explore=0;const f=component('SmartHomeOverview',{devices:[device],rooms:[{id:'room-a'}],homeName:'Long family home name that remains available',onOpenDevices:()=>opens++,onExplore:()=>explore++,onAssistant(){}});
  assert.match(f.text(),/Long family home name/);assert.match(f.text(),/1 device/);assert.doesNotMatch(f.text(),/Explore devices|AI assistant|Touch panels/);
  assert.equal(f.nodes().find(node=>node.type==='img').props.src,HOME_ARTWORK_PATH);
  assert.equal(f.button('All devices').props['aria-label'],'Open all devices');
  f.button('All devices').props.onClick();assert.equal(opens,1);assert.equal(explore,0);
  const empty=component('SmartHomeOverview',{devices:[],rooms:[],homeName:'Empty home',onOpenDevices(){},onExplore:()=>explore++});
  assert.match(empty.text(),/Explore devices/);assert.equal(empty.button('Open assistant').props.disabled,true);empty.button('See all').props.onClick();assert.equal(explore,1);
  const ownerEmpty=component('SmartHomeOverview',{devices:[],rooms:[],homeName:'Ready home',onOpenDevices(){},onExplore(){},onAddDevice:()=>opens++});
  assert.equal(ownerEmpty.nodes().filter(node=>node.type==='button'&&text(node)==='Add device').length,1);assert.doesNotMatch(ownerEmpty.text(),/AI assistant|All Off/);ownerEmpty.button('Add device').props.onClick();assert.equal(opens,2);
});

test('room overview recovers missing metadata and failed pictures without hiding names or navigation',()=>{
  for(const name of ['Living Room','Hall']){
    let opens=0;const f=component('RoomOverviewCard',{room:{id:'room-a',name,image_path:null},devices:[{...device,room_id:'room-a'}],onOpen:()=>opens++});
    assert.equal(f.nodes().find(node=>node.type==='img').props.src,'Rooms%20Images/Living%20Room.png');
    assert.match(f.text(),/1 device/);f.nodes().find(node=>node.type==='img').props.onError();f.render();
    assert.equal(f.nodes().find(node=>node.type==='img').props.src,HOME_ARTWORK_PATH);
    f.nodes().find(node=>node.type==='img').props.onError();f.render();assert.equal(f.nodes().some(node=>node.type==='img'),false);
    assert.ok(f.text().includes(name));f.nodes().find(node=>node.type==='button').props.onClick();assert.equal(opens,1);
  }
});

test('device cards retain complete names and open offline read-only details without exposing diagnostic identifiers',()=>{
  let opens=0;const props={device:{...device,can_control:false,last_seen_at:new Date(Date.now()-60000).toISOString()},roomName:'A long upstairs bedroom room name',list:true,onOpen:()=>opens++};
  const f=component('HomeDeviceCard',props);assert.match(f.text(),/Offline/);assert.ok(f.text().includes(props.roomName));assert.ok(f.text().includes(device.custom_name));assert.equal(f.text().includes(device.device_id),false);assert.match(f.text(),/Open device controls/);
  f.nodes().find(node=>node.type==='button').props.onClick();assert.equal(opens,1);f.nodes().find(node=>node.type==='img').props.onError();f.render();assert.equal(f.nodes().some(node=>node.type==='img'),false);assert.ok(f.text().includes(device.custom_name));
});

test('Home device cards show approved saved artwork and retain model defaults for cleared or untrusted icons',()=>{
  const props={device:{...device,icon:HARDWARE_ICONS[0]},roomName:'Living room',list:false,onOpen(){}};
  const f=component('HomeDeviceCard',props);
  const artwork=f.nodes().find(node=>node.type==='ApplianceIcon');assert.equal(artwork.props.filename,HARDWARE_ICONS[0]);assert.equal(artwork.props.white,false);
  assert.equal(f.nodes().some(node=>node.type==='img'),false,'the saved device icon replaces the touch-panel picture');
  for(const invalid of ['', 'https://untrusted.example.test/icon.png', '../outside.png', 'unregistered.png']){
    props.device={...device,icon:invalid};f.render();assert.equal(f.nodes().some(node=>node.type==='ApplianceIcon'),false);assert.equal(f.nodes().find(node=>node.type==='img').props.src,'8S.png');
  }
  props.device={...device,model_code:'EM1',icon:'https://untrusted.example.test/icon.png'};f.render();assert.equal(f.nodes().some(node=>node.type==='img'||node.type==='ApplianceIcon'),false);assert.ok(f.nodes().find(node=>node.type==='Cpu'));
});

test('Menu routes owners to real management and join flows and asks guests to sign in first',()=>{
  const actions=[];const props={isSignedIn:true,user:{full_name:'A long full profile name',email:'a-long-profile-address@example.test'},onBrowse(){},onJoin:()=>actions.push('join'),onSettings:()=>actions.push('settings'),onHelp(){},onHomeManagement:()=>actions.push('management')};
  const f=component('MenuTabContent',props);
  f.nodes().find(node=>node.type==='button'&&text(node).includes('Home Management')).props.onClick();f.nodes().find(node=>node.type==='button'&&text(node).includes('Join a home')).props.onClick();assert.deepEqual(actions,['management','join']);assert.equal(f.nodes().some(node=>node.type==='Modal'),false);
  const guest=component('MenuTabContent',{...props,isSignedIn:false});guest.nodes().find(node=>node.type==='button'&&text(node).includes('Home Management')).props.onClick();guest.nodes().find(node=>node.type==='button'&&text(node).includes('Join a home')).props.onClick();assert.deepEqual(actions,['management','join','settings','settings']);assert.doesNotMatch(guest.text(),/Logout/);
});
