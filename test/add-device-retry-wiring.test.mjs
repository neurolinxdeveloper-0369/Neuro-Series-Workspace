import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import { ProvisioningFlow, ProvisioningFailure } from '../src/services/provisioningFlow.ts';
import { createWaterTankDraft, buildWaterTankConfig } from '../src/utils/waterTankDraft.ts';

// Exercise the real screen callbacks with its real provisioning controller.
// Only hardware/API dependencies and React setters are replaced with inert spies.
const source=await readFile(new URL('../src/components/AddDeviceScreen.tsx',import.meta.url),'utf8');
function bodyAfter(marker,from=0){
  const at=source.indexOf(marker,from);assert.ok(at>=0,marker);const begin=at+marker.length-1;assert.equal(source[begin],'{');let depth=1,quote;
  for(let index=begin+1;index<source.length;index++){
    const char=source[index];if(quote){if(char==='\\')index++;else if(char===quote)quote=undefined;continue;}
    if(char==='"'||char==="'"||char==='`'){quote=char;continue;}if(char==='{')depth++;if(char==='}'&&!--depth)return source.slice(begin+1,index);
  }throw new Error('Unclosed actual handler '+marker);
}
const continued=bodyAfter('const handleContinueProvisioning = async () => {');
const edited=bodyAfter('const editWifiForRetry = () => {');
const left=bodyAfter('const leaveNearbySetup = () => {');
const saved=bodyAfter('onClick={() => {',source.indexOf('/* Quick Saved Wi-Fi Chip'));
const scanned=bodyAfter('onClick={() => {',source.indexOf('scanned24GhzNetworks.map'));
const password=bodyAfter('onChange={event => {',source.indexOf('id="setup-wifi-password"'));
const acceptSaved=bodyAfter('homeApi.getHomeWifiCredentials(homeId).then((creds) => {');
const details=bodyAfter('const saveDeviceDetails = async () => {');
const finishDetails=bodyAfter('const finishDeviceSetup = () => {');
const compiled=(await transformWithOxc(`const leaveNearbySetup=()=>{${left}};globalThis.handlers={continue:async()=>{${continued}},edit:()=>{${edited}},saved:()=>{${saved}},scanned:()=>{${scanned}},password:event=>{${password}},acceptSaved:creds=>{${acceptSaved}},details:async()=>{${details}},finish:()=>{${finishDetails}}};`,'actual-provisioning-handlers.ts',{})).code;
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function fixture(context){
  context.mock.timers.enable({apis:['Date','setTimeout'],now:Date.parse('2026-12-04T10:00:00Z')});
  const state={nativeProvisioning:true,homeId:'home-a',generatedDeviceId:'ntqa-D4C9-GATE',wifiSsid:'NT-01',wifiPassword:'wrong-test-password',hotspotReady:true,selectedHotspot:'NEURO-GATE-D4C9',selectedRoomId:'room-a',selectedRoomName:'Office',isCreatingNewRoom:false,newRoomName:'',activeModel:{modelCode:'GATE',name:'Gate'},mac4:'D4C9',customDeviceName:'Fixture gate',selectedDeviceIcon:'',isProvisioning:false,savedDbWifi:{ssid:'NT-01',password:'stale-db-password'},net:{ssid:'NT-01'}};
  const refs={setupGeneration:{current:1},hotspotCheckRequest:{current:0},credentialRevision:{current:0},setupInFlight:{current:false},selectedHotspotRef:{current:state.selectedHotspot},pairingConfig:{current:{mqttHost:'broker.example.test',mqttPort:1883,mqttUsername:'fixture-only',mqttPassword:'not-real'}},setupCache:{current:null},verifiedDeviceRef:{current:null},detailsBusy:{current:false},sentWaterTankConfig:{current:null}};
  const flow=new ProvisioningFlow(),sent=[],registered=[],status=[],added=[],rooms=[],updates=[];let receipt='accepted',reports=()=>({online:false,lastSeenAt:null}),current=true,unbound=0,save=async(id,name,roomId)=>({...state.verifiedDevice,custom_name:name,room_id:roomId});
  const setters=Object.fromEntries(['IsProvisioning','ProvisionRecovery','ProvisionError','IsJoiningHotspot','SelectedHotspot','ManualSsidInput','SelectedScanSsid','ScanFeedbackMessage','WifiPassword','ShowWifiPassword','WifiSsid','HotspotReady','SetupProgress','SelectedRoomId','SelectedRoomName','IsCreatingNewRoom','CurrentView','HasLoadedSavedWifi','SavedDbWifi','VerifiedDevice','CustomDeviceName','DetailsRooms','DetailsError','DetailsSaving','WaterTankConfigFrozen'].map(key=>['set'+key,value=>{state[key[0].toLowerCase()+key.slice(1)]=value;if(key==='VerifiedDevice')refs.verifiedDeviceRef.current=value;}]));
  const render=()=>{
    const generation=refs.setupGeneration.current,revision=refs.credentialRevision.current;
    const environment=vm.createContext({...state,...refs,...setters,createWaterTankDraft,buildWaterTankConfig,rooms:[],generation,revision,Date,setTimeout,ProvisioningFailure,provisioningFlow:flow,
      isSetupCurrent:expected=>current&&expected===refs.setupGeneration.current,
      window:{AndroidWifiBridge:{getSetupConnectionState:()=>state.hotspotReady?'connected':'idle',getConnectedSsid:()=>state.hotspotReady?state.selectedHotspot:'Router',unbindProcessFromNetwork:()=>{unbound++;}}},
      sendConfigToHardware:async payload=>{sent.push({...payload});return{delivery:receipt};},
      deviceApi:{getPairingConfig:async()=>({mqttHost:'broker.example.test',mqttPort:1883,mqttUsername:'fixture-only',mqttPassword:'not-real'}),provisionDevice:async payload=>{registered.push({...payload});return{deviceId:payload.deviceId,verificationFrom:new Date().toISOString(),device:{id:'registration-a',device_id:payload.deviceId,home_id:payload.homeId,room_id:'room-default',custom_name:payload.customName,model_code:payload.modelCode},endpoints:[]};},getPairingStatus:async(...args)=>{status.push(args);return reports(...args);},updateDetails:async(...args)=>{updates.push(args);return save(...args);}},
      homeApi:{getRooms:async()=>[{id:'room-default',home_id:'home-a',name:'Living room'},{id:'room-other',home_id:'home-a',name:'Office'}],createRoom:async()=>{rooms.push(true);throw new Error('Rooms are optional after verification');}},onRoomAdded(){},onDeviceAdded:(...args)=>added.push(args),
    });vm.runInContext(compiled,environment);return environment.handlers;
  };
  const finish=async callback=>{let done=false;const work=callback().finally(()=>{done=true;});for(let tick=0;tick<40&&!done;tick++){await settle();if(!done)context.mock.timers.tick(1500);}assert.equal(done,true,'Provisioning must finish within bounded virtual polling');await work;};
  return{state,refs,flow,sent,registered,status,added,rooms,updates,render,finish,setReceipt:value=>{receipt=value;},setReports:value=>{reports=value;},setSave:value=>{save=value;},invalidate:()=>{current=false;},get unbound(){return unbound;}};
}

test('TNK setup freezes six configured containers across Check again and a Wi-Fi-only retry',async context=>{
  const f=fixture(context);f.state.activeModel={modelCode:'TNK',name:'Smart tank control (basic)'};
  f.state.selectedHotspot='NEURO-TNK-D4C9';f.refs.selectedHotspotRef.current=f.state.selectedHotspot;
  f.state.generatedDeviceId='ntqa-D4C9-TNK';
  f.state.waterTankDraft=Array.from({length:6},(_,index)=>({id:`${index%2?'sump':'tank'}_${Math.floor(index/2)+1}`,kind:index%2?'sump':'tank',name:`Container ${index+1}`,heightCm:String(200+index)}));
  await f.finish(f.render().continue);assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);
  assert.equal(f.sent[0].water_tank_config.vessels.length,6);assert.equal(JSON.stringify(f.sent[0].water_tank_config),JSON.stringify(f.registered[0].waterTankConfig));
  f.state.waterTankDraft=f.state.waterTankDraft.map(row=>({...row,heightCm:'350'}));
  await f.finish(f.render().continue);assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);assert.equal(f.refs.sentWaterTankConfig.current.vessels[0].height_cm,200);
  f.render().edit();assert.equal(f.flow.attempt,null);assert.equal(f.refs.sentWaterTankConfig.current.vessels[0].height_cm,200);assert.equal(f.state.waterTankConfigFrozen,true);
  f.state.hotspotReady=true;f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));
  await f.finish(f.render().continue);assert.equal(f.sent.length,2);assert.equal(f.sent[1].water_tank_config.vessels[0].height_cm,200);assert.equal(f.registered[1].waterTankConfig.vessels[0].height_cm,200);
});

test('actual saved-network handler clears a previous password for an open network and refuses edits after setup was sent',async context=>{
  const f=fixture(context);f.state.savedDbWifi={ssid:'Open router',password:''};f.render().saved();assert.equal(f.state.wifiSsid,'Open router');assert.equal(f.state.wifiPassword,'');
  f.state.wifiSsid='NT-01';f.state.wifiPassword='wrong-test-password';await f.finish(f.render().continue);
  const before={ssid:f.state.wifiSsid,password:f.state.wifiPassword};f.render().saved();assert.deepEqual({ssid:f.state.wifiSsid,password:f.state.wifiPassword},before);assert.equal(f.sent.length,1);
});
test('actual NT-01 scan selection keeps a corrected same-SSID password but clears credentials when switching routers',context=>{
  const f=fixture(context);f.state.wifiPassword='corrected-test-password';f.render().scanned();assert.equal(f.state.wifiPassword,'corrected-test-password');
  f.state.net={ssid:'Other router'};f.render().scanned();assert.equal(f.state.wifiSsid,'Other router');assert.equal(f.state.wifiPassword,'');
  f.state.savedDbWifi={ssid:'Open router',password:''};f.state.net={ssid:'Open router'};f.state.wifiPassword='another-router-password';f.render().scanned();assert.equal(f.state.wifiPassword,'');
});
test('actual setup flow keeps home and device through wrong password retry and defers optional room changes until fresh proof',async context=>{
  const f=fixture(context);await f.finish(f.render().continue);assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);assert.equal(f.added.length,0);assert.equal(f.state.provisionRecovery,'check');
  await f.finish(f.render().continue);assert.equal(f.sent.length,1,'Check again cannot send Wi-Fi again');assert.equal(f.registered.length,1,'Check again cannot create or replace registration');assert.equal(f.added.length,0);
  f.render().edit();assert.equal(f.flow.attempt,null);assert.equal(f.state.hotspotReady,false);assert.equal(f.state.wifiSsid,'NT-01');
  f.render().password({target:{value:'corrected-test-password'}});await f.render().continue();assert.equal(f.sent.length,1,'A corrected retry must rejoin the selected setup network first');
  f.state.hotspotReady=true;f.setReceipt('unconfirmed');let proofCalls=0,firstProofAge;
  const stale=new Date().toISOString(),statusBeforeRetry=f.status.length;
  f.setReports(()=>{if(++proofCalls===1){firstProofAge=Date.now()-Date.parse(stale);return{online:true,lastSeenAt:stale};}return{online:true,lastSeenAt:new Date().toISOString()};});await f.finish(f.render().continue);
  assert.equal(f.sent.length,2);assert.equal(f.sent[0].password,'wrong-test-password');assert.equal(f.sent[1].password,'corrected-test-password');assert.equal(f.sent[1].ssid,'NT-01');
  assert.equal(f.registered.length,2);for(const call of f.registered){assert.equal(call.homeId,'home-a');assert.equal(call.deviceId,'ntqa-D4C9-GATE');assert.equal(call.roomId,null);assert.equal(call.customName,'Gate');assert.equal(call.icon,undefined);assert.equal(call.modelCode,'GATE');assert.equal(call.wifiSsid,'NT-01');assert.equal(call.password,undefined);}
  assert.ok(firstProofAge>=0&&firstProofAge<=12000,'The first heartbeat is recent but predates this retry');assert.ok(Date.parse(f.status[statusBeforeRetry][1])>Date.parse(stale),'Verification uses the new registration cutoff');
  assert.equal(f.rooms.length,0);assert.equal(f.added.length,1);assert.equal(f.added[0][1].room_id,'room-default');assert.notEqual(f.added[0][1].last_seen_at,stale);assert.ok(proofCalls>=2);assert.equal(f.state.currentView,'device_details');assert.equal(f.state.wifiPassword,'');assert.equal(f.flow.attempt,null);
});
test('an older saved-credential response cannot overwrite a manual password edit in the actual screen handlers',context=>{
  const f=fixture(context),old=f.render();f.render().password({target:{value:'corrected-test-password'}});old.acceptSaved({ssid:'NT-01',password:'stale-db-password'});assert.equal(f.state.wifiPassword,'corrected-test-password');
});

test('optional details may be skipped after verification without another setup or metadata request',async context=>{
  const f=fixture(context);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  assert.equal(f.state.currentView,'device_details');assert.equal(f.updates.length,0);assert.equal(f.added.length,1);
  f.state.customDeviceName='Unsaved name';f.render().finish();assert.equal(f.state.currentView,'provision_success');assert.equal(f.state.customDeviceName,'Gate');
  assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);assert.equal(f.updates.length,0);
});

test('post-online metadata failure stays recoverable and repeated saving never repeats hardware setup',async context=>{
  const f=fixture(context);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  f.state.customDeviceName='Office gate';f.state.selectedRoomId='room-other';let reject;f.setSave(()=>new Promise((_resolve,no)=>{reject=no;}));
  const first=f.render().details();await f.render().details();assert.equal(f.updates.length,1);reject(Error('private database details'));await first;
  assert.equal(f.state.currentView,'device_details');assert.match(f.state.detailsError,/setup is complete/);assert.doesNotMatch(f.state.detailsError,/private/);
  f.setSave(async(_id,name,roomId)=>({...f.state.verifiedDevice,custom_name:name,room_id:roomId}));await f.render().details();
  assert.equal(f.state.currentView,'provision_success');assert.equal(f.updates.length,2);assert.equal(f.added.length,2);assert.equal(f.added[1][1].custom_name,'Office gate');assert.equal(f.added[1][1].room_id,'room-other');
  assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);assert.equal(f.flow.attempt,null);
});

test('metadata saves remain bound to the verified home and cannot apply a late result after sign-out',async context=>{
  const f=fixture(context);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  f.state.selectedRoomId='foreign-room';await f.render().details();assert.equal(f.updates.length,0);assert.match(f.state.detailsError,/existing room in this home/);
  f.state.selectedRoomId='room-other';let resolve;f.setSave(()=>new Promise(yes=>{resolve=yes;}));const pending=f.render().details();f.invalidate();resolve({...f.state.verifiedDevice,custom_name:'Late name',room_id:'room-other'});await pending;
  assert.equal(f.added.length,1);assert.equal(f.state.currentView,'device_details');assert.equal(f.sent.length,1);
});

test('an obsolete metadata save cannot unlock a newer save after setup generation changes',async context=>{
  const f=fixture(context);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  let resolveOld,resolveNew;f.setSave(()=>new Promise(yes=>{resolveOld=yes;}));const old=f.render().details();
  f.refs.setupGeneration.current++;f.refs.detailsBusy.current=null;f.setSave(()=>new Promise(yes=>{resolveNew=yes;}));const next=f.render().details();
  resolveOld({...f.state.verifiedDevice,custom_name:'Old name'});await old;assert.ok(f.refs.detailsBusy.current,'the new save remains locked');await f.render().details();assert.equal(f.updates.length,2);
  resolveNew({...f.state.verifiedDevice,custom_name:'New name'});await next;assert.equal(f.state.currentView,'provision_success');assert.equal(f.state.customDeviceName,'New name');
});
