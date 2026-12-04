import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import { isDeviceOnline } from '../src/utils/deviceFreshness.ts';
import { connectionStatusLabel } from '../src/utils/commandStatus.ts';

const code=new Map(await Promise.all(['DevicesToolbar','HomeDeviceCard','DeviceRecovery'].map(async name=>[name,(await transformWithOxc(await readFile(new URL('../src/components/'+name+'.tsx',import.meta.url),'utf8'),name+'.tsx',{jsx:{runtime:'classic',pragma:'jsx',pragmaFrag:'fragment'}})).code.replace(/^import [^\n]*\n/gm,'').replace(/^export /gm,'')])));
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(name,props){
  let cursor=0,effects=[],tree,valid=true;const hooks=[];
  const context=vm.createContext({Date,isDeviceOnline,connectionStatusLabel,ApiError:class extends Error{},Modal:'Modal',getAssetUrl:value=>value,getRoomEmoji:()=> 'Room',
    ...Object.fromEntries(['Filter','LayoutGrid','List','Search','X','ArrowRight','Cpu'].map(value=>[value,value])),
    authStorage:{getSessionIdentity:()=> 'fixture-session',isCurrentSession:()=>valid},jsx:(type,attributes,...children)=>({type,props:{...attributes,children:children.length===1?children[0]:children}}),fragment:'Fragment',
    useState(initial){const i=cursor++;if(!(i in hooks))hooks[i]=typeof initial==='function'?initial():initial;return[hooks[i],value=>{hooks[i]=typeof value==='function'?value(hooks[i]):value;}];},
    useRef(value){return hooks[cursor++]||=( {current:value} );},
    useEffect(effect,deps){const i=cursor++,old=hooks[i];if(!old||deps.some((value,j)=>value!==old.deps[j]))effects.push(()=>{old?.cleanup?.();hooks[i]={deps,cleanup:effect()};});}
  });
  vm.runInContext(code.get(name)+'\nglobalThis.Component='+name+';',context);
  const render=()=>{cursor=0;effects=[];tree=context.Component(props);effects.forEach(effect=>effect());};
  const textOf=node=>Array.isArray(node)?node.map(textOf).join(' '):node&&typeof node==='object'?textOf(node.props?.children):typeof node==='string'||typeof node==='number'?String(node):'';
  const nodes=()=>{const all=[];const visit=node=>{if(Array.isArray(node))return node.forEach(visit);if(!node||typeof node!=='object')return;all.push(node);visit(node.props?.children);};visit(tree);return all;};
  render();return{props,render,nodes,textOf,text:()=>textOf(tree),invalidate:()=>{valid=false;},unmount:()=>hooks.forEach(hook=>hook?.cleanup?.())};
}

test('device filters show the active room/status/search and actual reset clears only filters, preserving layout',()=>{
  const props={rooms:[{id:'one',name:'Same name'},{id:'two',name:'Same name'}],room:'two',search:'Lamp',status:'offline',view:'list',onRoom:value=>{props.room=value;},onSearch:value=>{props.search=value;},onStatus:value=>{props.status=value;},onView:value=>{props.view=value;}};
  const f=fixture('DevicesToolbar',props);assert.match(f.text(),/Same name.*Offline only.*Search: Lamp/);assert.match(f.text(),/in this home/);
  assert.equal(f.nodes().find(node=>node.type==='button'&&node.props['aria-pressed']&&node.props.children==='Same name').props['aria-pressed'],true);
  f.nodes().find(node=>node.type==='button'&&node.props.children==='Reset filters').props.onClick();f.render();
  assert.equal(props.room,'all');assert.equal(props.status,'all');assert.equal(props.search,'');assert.equal(props.view,'list');assert.doesNotMatch(f.text(),/Reset filters/);
});
test('device cards open details without a command and stale remembered connectivity stays Offline with no visible hardware ID',()=>{
  let opened=0;const props={device:{custom_name:'Long living room panel name',model_code:'TP8',device_id:'private-hardware-id',is_online:true,last_seen_at:new Date(Date.now()-60000).toISOString()},roomName:'Living room',list:false,onOpen:()=>{opened++;}};
  const f=fixture('HomeDeviceCard',props);assert.match(f.text(),/Long living room panel name/);assert.match(f.text(),/Offline/);assert.match(f.text(),/Open device controls/);assert.doesNotMatch(f.text(),/private-hardware-id/);
  f.nodes().find(node=>node.type==='button').props.onClick();assert.equal(opened,1);
});
test('connection recovery starts with one non-destructive next step and preserves context; refresh coalesces without claiming device online',async()=>{
  let calls=0,resolve;const promise=new Promise(done=>{resolve=done;});const f=fixture('DeviceRecovery',{name:'Fixture gate',online:false,lastSeen:'invalid-date',onClose(){},onRefresh:()=>{calls++;return promise;}});
  assert.match(f.text(),/No reset needed yet/);assert.match(f.text(),/preserve its name, room and routine links/);assert.doesNotMatch(f.text(),/Invalid Date/);
  const button=f.nodes().find(node=>node.type==='button');button.props.onClick();button.props.onClick();assert.equal(calls,1);resolve();await settle();f.render();
  assert.match(f.text(),/Connection status refreshed/);assert.match(f.text(),/Offline/);assert.doesNotMatch(f.text(),/device is online|recovery complete/i);
});
