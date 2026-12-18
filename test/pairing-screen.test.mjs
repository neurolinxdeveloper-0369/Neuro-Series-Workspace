import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {transformWithOxc} from 'vite';
import {DEVICE_MODELS,getDeviceModel} from '../server/src/config/device-models.ts';
import {ProvisioningFlow,ProvisioningFailure} from '../src/services/provisioningFlow.ts';
import {setupNetworkFromInput} from '../src/utils/pairingSetup.ts';
import {createWaterTankDraft,buildWaterTankConfig} from '../src/utils/waterTankDraft.ts';
import {waterTankConfigId} from '../server/src/config/water-tank.ts';

const compile=async(name,source)=>(await transformWithOxc(source,name+'.tsx',{jsx:{runtime:'classic',pragma:'fixtureJsx',pragmaFrag:'fixtureFragment'}})).code.replace(/^import [^\n]*\n/gm,'').replace(/^export /gm,'');
const screen=await compile('AddDeviceScreen',await readFile(new URL('../src/components/AddDeviceScreen.tsx',import.meta.url),'utf8'));
const HARDWARE_ICONS=[...(await readFile(new URL('../src/utils/icons.ts',import.meta.url),'utf8')).matchAll(/"([^"\n]+\.png)"/g)].map(match=>match[1]);
const layout=await readFile(new URL('../src/components/DynamicDeviceLayout.tsx',import.meta.url),'utf8');
const resolver=await compile('actualDeviceResolver',layout.slice(0,layout.indexOf('// 1. TOUCH PANEL')));
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve;const promise=new Promise(yes=>{resolve=yes;});return{promise,resolve};};

test('setup QR parsing preserves exact supported network names and never imports their passwords as home Wi-Fi',()=>{
  for(const [input,expected] of [
    ['NEURO-TP8-ABCD','NEURO-TP8-ABCD'],['neuro_pn_ab12','neuro_pn_ab12'],['GATE-D4C9','GATE-D4C9'],
    ['WIFI:T:WPA;S:NEURO-TP8-ABCD;P:device-password;;','NEURO-TP8-ABCD'],
    ['{"ssid":"NEURO-TP8-ABCD","password":"device-password"}','NEURO-TP8-ABCD'],
    ['{"modelCode":"TP8","mac4":"ABCD"}','NEURO-TP8-ABCD'],
    ['https://neurolinx.in/device?ssid=NEURO-TP8-ABCD','NEURO-TP8-ABCD'],
  ])assert.equal(setupNetworkFromInput(input),expected);
  for(const input of [null,{},'','TP8','NEURO-NOPE-ABCD','NEURO-TP8-ABCD-other','javascript:NEURO-TP8-ABCD',
    '{"ssid":{}}','https://foreign.example/device?ssid=NEURO-TP8-ABCD','https://neurolinx.in/device?ssid=NEURO-TP8-ABCD&ssid=NEURO-PN-AB12',
    'https://neurolinx.in/device?ssid=NEURO-TP8-ABCD&device_id=NEURO-PN-AB12','X'.repeat(2049)])assert.equal(setupNetworkFromInput(input),null);
});

function fixture(context,overrides={}){
  context.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:Date.parse('2026-12-04T10:00:00Z')});
  let cursor=0,effects=[],tree,dirty=false,approved=false,selected='',valid=true,report=()=>({online:false,lastSeenAt:null});
  const hooks=[],calls={joins:[],hardware:[],registrations:[],updates:[],added:[],opened:[]};
  const props={isOpen:true,refreshRevision:0,homeId:'home-a',activeHome:{id:'home-a',name:'Fixture home'},rooms:[{id:'room-a',home_id:'home-a',name:'Bedroom'}],onClose(){},onDeviceAdded:(...args)=>calls.added.push(args),onOpenDevice:device=>calls.opened.push(device),onRoomAdded(){}};
  const react={useState(initial){const index=cursor++;if(!(index in hooks))hooks[index]=typeof initial==='function'?initial():initial;return[hooks[index],value=>{const next=typeof value==='function'?value(hooks[index]):value;if(!Object.is(next,hooks[index])){hooks[index]=next;dirty=true;}}];},useRef(initial){return hooks[cursor++]||=( {current:initial});},useEffect(effect,deps){const index=cursor++,previous=hooks[index];if(!previous||deps.some((value,i)=>value!==previous.deps[i]))effects.push(()=>{previous?.cleanup?.();hooks[index]={deps,cleanup:effect()};});}};
  const icons=Object.fromEntries(['ChevronLeft','Search','MoreVertical','QrCode','Radar','Check','Wifi','X','ChevronRight','Sliders','ToggleRight','Cast','Gauge','Activity','Droplets','Power','Blinds','Waves','Router','Lightbulb','Cpu','HelpCircle','Flashlight','RefreshCw','ImageIcon'].map(name=>[name,name]));
  const bridge={getSetupScanResults:()=>JSON.stringify(overrides.scanResults??[{ssid:'NEURO-TP8-ABCD',level:-40},{ssid:'Home router',level:-60}]),getScanResults:()=>JSON.stringify([{ssid:'Home router',level:-60}]),
    connectToWifi(ssid,password){calls.joins.push({ssid,password});selected=ssid;},getConnectedSsid:()=>approved?selected:'Home router',getSetupConnectionState:()=>approved?'connected':'pending',unbindProcessFromNetwork(){approved=false;},
    httpPostForSsid(ssid,url,body){calls.hardware.push({ssid,url,body:JSON.parse(body)});return JSON.stringify({status:200,body:JSON.stringify({success:true})});}};
  const config={mqttHost:'broker.fixture.test',mqttPort:1883,mqttUsername:'fixture',mqttPassword:'fixture-only'};
  const environment=vm.createContext({...react,...icons,createWaterTankDraft,buildWaterTankConfig,waterTankConfigId,HARDWARE_ICONS,AssignmentIconPicker:'AssignmentIconPicker',WaterTankConfigFields:'WaterTankConfigFields',Date,Math,TextEncoder,URL,AbortSignal,setTimeout,clearTimeout,setInterval,clearInterval,DEVICE_MODELS,getDeviceModel,ProvisioningFlow,ProvisioningFailure,setupNetworkFromInput,
    fixtureJsx:(type,attributes,...children)=>({type,props:{...attributes,...(children.length?{children:children.length===1?children[0]:children}:{})}}),fixtureFragment:'Fragment',
    Capacitor:{isNativePlatform:()=>true,getPlatform:()=> 'android'},CapacitorHttp:{post(){throw Error('Unexpected non-bridge hardware request');}},Camera:overrides.camera??{requestPermissions(){throw Error('Unexpected camera request');}},
    navigator:{userAgent:'Android fixture',platform:'fixture',maxTouchPoints:1},window:{AndroidWifiBridge:bridge,addEventListener(){},removeEventListener(){}},document:{visibilityState:'visible',addEventListener(){},removeEventListener(){}},
    authStorage:{getSessionIdentity:()=> 'fixture-session',isCurrentSession:()=>valid},console:{warn(){},error(){}},
    deviceApi:{getPairingConfig:async()=>config,provisionDevice:async input=>{calls.registrations.push(input);return{success:true,deviceId:input.deviceId,verificationFrom:new Date().toISOString(),device:{id:'registration-a',device_id:input.deviceId,home_id:input.homeId,room_id:input.modelCode==='TNK'?null:'room-a',custom_name:input.customName,model_code:input.modelCode},endpoints:[]};},getPairingStatus:async()=>report(),updateDetails:async(id,name,roomId,icon)=>{calls.updates.push({id,name,roomId,icon});return{id,device_id:calls.registrations[0].deviceId,home_id:'home-a',room_id:roomId,custom_name:name,icon:icon||null};}},
    homeApi:{getHomeWifiCredentials:async()=>({ssid:'Home router',password:'fixture-password'}),getRooms:async()=>props.rooms},
  });
  vm.runInContext(resolver,environment);vm.runInContext(screen+'\nglobalThis.Component=AddDeviceScreen;',environment);
  const render=()=>{let count=0;do{dirty=false;cursor=0;effects=[];tree=environment.Component(props);const pending=effects;effects=[];pending.forEach(effect=>effect());if(++count>20)throw Error('Unstable fixture render');}while(dirty);};
  const textOf=node=>Array.isArray(node)?node.map(textOf).join(' '):node&&typeof node==='object'?textOf(node.props?.children):typeof node==='string'||typeof node==='number'?String(node):'';
  const nodes=()=>{const found=[];const visit=node=>{if(Array.isArray(node))return node.forEach(visit);if(!node||typeof node!=='object')return;if(node.type)found.push(node);visit(node.props?.children);};visit(tree);return found;};
  const button=label=>nodes().find(node=>node.type==='button'&&(node.props['aria-label']===label||textOf(node).trim().replace(/\s+/g,' ')===label));
  const input=label=>{const parent=nodes().find(node=>node.type==='label'&&textOf(node).trim().startsWith(label));const find=node=>Array.isArray(node)?node.map(find).find(Boolean):node?.type==='input'||node?.type==='select'?node:node?.props?find(node.props.children):undefined;return find(parent);};
  render();
  return{props,calls,render,nodes,button,input,text:()=>textOf(tree),approve(){approved=true;},setReport:value=>{report=value;},invalidate(){valid=false;},async advance(ms){context.mock.timers.tick(ms);await settle();render();await settle();render();},async flush(){await settle();render();},unmount(){hooks.forEach(hook=>hook?.cleanup?.());}};
}

test('ordinary networks remain in a collapsed reference list and never look like successful setup selection',async context=>{
  const f=fixture(context,{scanResults:[{ssid:'Home router',level:-20},{ssid:'NEURO-TP8-ABCD',level:-90},{ssid:'Guest router',level:-50}]});
  await f.flush();f.button('Find nearby device').props.onClick();f.render();await f.advance(1000);
  const details=f.nodes().find(node=>node.type==='details'&&String(JSON.stringify(node.props.children)).includes('Other Wi-Fi networks'));
  assert.ok(details);assert.notEqual(details.props.open,true);
  assert.ok(f.button('Select Home router'));assert.ok(f.button('Select Guest router'));assert.ok(f.button('Select NEURO-TP8-ABCD'));
  f.button('Select Home router').props.onClick();f.render();
  assert.match(f.text(),/not a Neuro setup network/);assert.equal(f.calls.joins.length,0);assert.equal(f.calls.hardware.length,0);
  assert.doesNotMatch(JSON.stringify(f.button('Select Home router').props.children),/"type":"Check"/);
  f.unmount();
});

test('actual native screen verifies online status then guides room assignment and main device name and icon',async context=>{
  const f=fixture(context);await f.flush();
  const primary=f.nodes().filter(node=>node.type==='button').find(node=>f.button('Find nearby device')===node);assert.ok(primary);primary.props.onClick();f.render();
  assert.match(f.text(),/Choose your device|Finding your device/);f.button('Select NEURO-TP8-ABCD').props.onClick();f.render();
  assert.equal(f.calls.joins.length,1);assert.equal(f.calls.joins[0].ssid,'NEURO-TP8-ABCD');assert.match(f.text(),/Approve/);assert.equal(f.input('Home Wi-Fi'),undefined);
  assert.equal(f.button('Continue with NEURO-TP8-ABCD').props.disabled,true);
  f.approve();await f.advance(500);assert.equal(f.button('Continue with NEURO-TP8-ABCD').props.disabled,false);
  await f.button('Continue with NEURO-TP8-ABCD').props.onClick();f.render();assert.ok(f.input('Home Wi-Fi'));assert.equal(f.input('Device name'),undefined);assert.equal(f.input('Room'),undefined);assert.match(f.text(),/Fixture home/);
  f.button('Allow and continue').props.onClick();await f.flush();await f.advance(700);assert.equal(f.calls.hardware.length,1);assert.equal(f.calls.registrations.length,1);
  assert.equal(f.calls.registrations[0].homeId,'home-a');assert.equal(f.calls.registrations[0].roomId,null);assert.equal(f.calls.registrations[0].icon,undefined);
  assert.equal(f.calls.added.length,0);assert.doesNotMatch(f.text(),/Device connected|Device setup complete/);
  f.setReport(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.advance(1500);
  assert.match(f.text(),/Assign to a room/);assert.equal(f.input('Device name'),undefined);assert.equal(f.nodes().find(node=>node.type==='AssignmentIconPicker'),undefined);assert.ok(f.input('Room'));assert.equal(f.calls.added.length,1);
  assert.match(f.text(),/Room \(required\)/);assert.equal(f.input('Room').props.required,true);assert.equal(f.input('Room').props.value,'','the default server room must not substitute for an explicit choice');
  assert.equal(f.button('Keep current details'),undefined);assert.equal(f.button('Save details and finish'),undefined);assert.equal(f.button('Continue to device details').props.disabled,true);
  f.button('Continue to device details').props.onClick();await f.flush();
  assert.equal(f.calls.updates.length,0);assert.match(f.text(),/Choose an existing room in this home/);assert.doesNotMatch(f.text(),/Device setup complete/);
  f.input('Room').props.onChange({target:{value:'room-a'}});f.render();assert.equal(f.button('Continue to device details').props.disabled,false);f.button('Continue to device details').props.onClick();f.render();
  assert.match(f.text(),/Name your device/);assert.equal(f.input('Room'),undefined);assert.ok(f.input('Device name'));assert.match(f.text(),/Bedroom/);
  const iconPicker=()=>f.nodes().find(node=>node.type==='AssignmentIconPicker');assert.ok(iconPicker());f.input('Device name').props.onChange({target:{value:'Desk panel'}});iconPicker().props.onChange(HARDWARE_ICONS[3]);f.render();
  f.button('Back to room assignment').props.onClick();f.render();assert.match(f.text(),/Assign to a room/);assert.equal(f.input('Device name'),undefined);assert.equal(f.input('Room').props.value,'room-a');
  f.button('Continue to device details').props.onClick();f.render();assert.equal(f.input('Device name').props.value,'Desk panel');assert.equal(iconPicker().props.value,HARDWARE_ICONS[3]);assert.equal(f.button('Save details and finish').props.disabled,false);
  f.button('Save details and finish').props.onClick();await f.flush();assert.match(f.text(),/Device setup complete/);assert.equal(f.calls.updates[0].name,'Desk panel');assert.equal(f.calls.updates[0].roomId,'room-a');assert.equal(f.calls.updates[0].icon,HARDWARE_ICONS[3]);assert.equal(f.calls.added[1][1].room_id,'room-a');assert.equal(f.calls.added[1][1].icon,HARDWARE_ICONS[3]);assert.equal(f.calls.hardware.length,1);assert.equal(f.calls.registrations.length,1);
  f.button('Open device').props.onClick();assert.equal(f.calls.opened.length,1);assert.equal(f.calls.opened[0].custom_name,'Desk panel');assert.equal(f.calls.opened[0].icon,HARDWARE_ICONS[3]);f.unmount();
});

test('TNK setup validates heights before sending and carries tank-only configuration beside the same Wi-Fi and MQTT credentials',async context=>{
  const f=fixture(context,{scanResults:[{ssid:'NEURO-TNK-ABCD',level:-40}]});await f.flush();f.button('Find nearby device').props.onClick();f.render();
  f.button('Select NEURO-TNK-ABCD').props.onClick();f.render();f.approve();await f.advance(500);
  await f.button('Continue with NEURO-TNK-ABCD').props.onClick();f.render();
  const fields=()=>f.nodes().find(node=>node.type==='WaterTankConfigFields');assert.ok(fields());
  f.button('Allow and continue').props.onClick();await f.flush();assert.equal(f.calls.hardware.length,0);assert.equal(f.calls.registrations.length,0);assert.match(f.text(),/Enter a height/);
  fields().props.onChange(fields().props.value.map(row=>row.kind==='tank'?{...row,heightCm:'210'}:row));f.render();
  f.setReport(()=>({online:true,lastSeenAt:new Date().toISOString()}));f.button('Allow and continue').props.onClick();await f.flush();await f.advance(700);
  assert.equal(f.calls.hardware.length,1);assert.equal(f.calls.registrations.length,1);
  const body=f.calls.hardware[0].body;assert.equal(body.mqtt_host,'broker.fixture.test');assert.equal(body.wifi_ssid,'Home router');
  assert.equal(body.water_tank_config.vessels.length,1);assert.equal(body.water_tank_config.vessels[0].kind,'tank');assert.equal(body.water_tank_config.vessels[0].height_cm,210);
  assert.equal(body.water_config_id,waterTankConfigId(body.water_tank_config));
  assert.equal(JSON.stringify(f.calls.registrations[0].waterTankConfig),JSON.stringify(body.water_tank_config));await f.advance(1500);
  assert.match(f.text(),/Name your device/);assert.match(f.text(),/Home only \(no room\)/);assert.equal(f.input('Room'),undefined);assert.equal(f.button('Continue to device details'),undefined);assert.equal(f.button('Keep current details'),undefined);assert.ok(f.input('Device name'));
  f.input('Device name').props.onChange({target:{value:'Roof tank'}});f.render();f.button('Change room').props.onClick();f.render();assert.equal(f.input('Room').props.required,false);assert.equal(f.input('Room').props.value,'');assert.equal(f.button('Continue to device details').props.disabled,false);
  f.button('Continue to device details').props.onClick();f.render();assert.equal(f.input('Device name').props.value,'Roof tank');f.button('Save details and finish').props.onClick();await f.flush();assert.match(f.text(),/Device setup complete/);assert.equal(f.calls.updates[0].roomId,null);assert.equal(f.calls.updates[0].icon,'');assert.equal(f.calls.added[1][1].icon,null);assert.equal(f.calls.hardware.length,1);assert.equal(f.calls.registrations.length,1);f.unmount();
});

test('changing the active home during approval cancels the old native setup without registration',async context=>{
  const f=fixture(context);await f.flush();f.button('Find nearby device').props.onClick();f.render();f.button('Select NEURO-TP8-ABCD').props.onClick();f.render();
  f.props.homeId='home-b';f.props.activeHome={id:'home-b',name:'Other home'};f.render();f.approve();await f.advance(500);
  assert.equal(f.calls.hardware.length,0);assert.equal(f.calls.registrations.length,0);assert.equal(f.calls.added.length,0);assert.ok(f.button('Find nearby device'));f.unmount();
});

test('actual manual QR entry joins the identified setup hotspot before exposing home Wi-Fi details',async context=>{
  const f=fixture(context);await f.flush();f.button('Scan QR code instead').props.onClick();await f.flush();
  const entry=f.nodes().find(node=>node.type==='input'&&node.props.placeholder?.startsWith('Enter SSID'));
  entry.props.onChange({target:{value:'WIFI:T:WPA;S:NEURO-TP8-ABCD;P:device-password;;'}});f.render();f.button('Resolve').props.onClick();f.render();
  assert.equal(f.calls.joins.length,1);assert.equal(f.calls.joins[0].ssid,'NEURO-TP8-ABCD');assert.equal(f.input('Home Wi-Fi'),undefined);
  f.approve();await f.advance(500);await f.button('Continue with NEURO-TP8-ABCD').props.onClick();f.render();
  assert.equal(f.input('Wi-Fi password').props.value,'fixture-password');assert.notEqual(f.input('Wi-Fi password').props.value,'device-password');
  assert.equal(f.calls.hardware.length,0);assert.equal(f.calls.registrations.length,0);f.unmount();
});

test('an obsolete QR/manual completion cannot join a device network after the setup screen closes',async context=>{
  const f=fixture(context);await f.flush();f.button('Scan QR code instead').props.onClick();await f.flush();
  f.nodes().find(node=>node.type==='input'&&node.props.placeholder?.startsWith('Enter SSID')).props.onChange({target:{value:'NEURO-TP8-ABCD'}});f.render();
  const old=f.button('Resolve').props.onClick;f.props.isOpen=false;f.render();old();await f.flush();assert.equal(f.calls.joins.length,0);assert.equal(f.calls.hardware.length,0);f.unmount();
});

test('a permission check resolving after close/reopen cannot request permission or overwrite the new scanner error',async context=>{
  const old=deferred();let checks=0,requests=0;
  const f=fixture(context,{camera:{checkPermissions:()=>++checks===1?old.promise:Promise.resolve({camera:'granted'}),requestPermissions:async()=>{requests++;return{camera:'denied'};}}});
  await f.flush();f.button('Scan QR code instead').props.onClick();await f.flush();assert.equal(checks,1);
  f.props.isOpen=false;f.render();f.props.isOpen=true;f.render();f.button('Scan QR code instead').props.onClick();await f.flush();await f.flush();
  assert.match(f.text(),/Camera API not available/);old.resolve({camera:'prompt'});await f.flush();
  assert.equal(requests,0);assert.match(f.text(),/Camera API not available/);assert.doesNotMatch(f.text(),/permission was denied/);assert.equal(f.calls.joins.length,0);f.unmount();
});

test('an old native permission denial after a home change cannot overwrite the replacement scanner',async context=>{
  const old=deferred();let checks=0,requests=0;
  const f=fixture(context,{camera:{checkPermissions:async()=>({camera:++checks===1?'prompt':'granted'}),requestPermissions:()=>{requests++;return old.promise;}}});
  await f.flush();f.button('Scan QR code instead').props.onClick();await f.flush();await f.flush();assert.equal(requests,1);
  f.props.homeId='home-b';f.props.activeHome={id:'home-b',name:'Other home'};f.render();f.button('Scan QR code instead').props.onClick();await f.flush();await f.flush();
  assert.match(f.text(),/Camera API not available/);old.resolve({camera:'denied'});await f.flush();
  assert.equal(requests,1);assert.match(f.text(),/Camera API not available/);assert.doesNotMatch(f.text(),/permission was denied/);assert.equal(f.calls.joins.length,0);f.unmount();
});
