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
const HARDWARE_ICONS=[...(await readFile(new URL('../src/utils/icons.ts',import.meta.url),'utf8')).matchAll(/"([^"\n]+\.png)"/g)].map(match=>match[1]);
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
const manageRooms=bodyAfter('const manageSetupRooms = async (createName?: string) => {');
const roomAssignment=bodyAfter('const continueRoomAssignment = () => {');
const backToRoom=bodyAfter('onClick={() => {',source.indexOf('aria-label="Back to room assignment"'));
const details=bodyAfter('const saveDeviceDetails = async () => {');
const compiled=(await transformWithOxc(`const leaveNearbySetup=()=>{${left}};globalThis.handlers={continue:async()=>{${continued}},edit:()=>{${edited}},saved:()=>{${saved}},scanned:()=>{${scanned}},password:event=>{${password}},acceptSaved:creds=>{${acceptSaved}},manageRooms:async(createName?:string)=>{${manageRooms}},room:()=>{${roomAssignment}},backRoom:()=>{${backToRoom}},details:async()=>{${details}}};`,'actual-provisioning-handlers.ts',{})).code;
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function fixture(context){
  context.mock.timers.enable({apis:['Date','setTimeout'],now:Date.parse('2026-12-04T10:00:00Z')});
  const state={nativeProvisioning:true,homeId:'home-a',generatedDeviceId:'ntqa-D4C9-GATE',wifiSsid:'NT-01',wifiPassword:'wrong-test-password',hotspotReady:true,selectedHotspot:'NEURO-GATE-D4C9',selectedRoomId:'room-a',selectedRoomName:'Office',isCreatingNewRoom:false,newRoomName:'',newSetupRoomName:'',roomAction:null,activeModel:{modelCode:'GATE',name:'Gate'},mac4:'D4C9',customDeviceName:'Fixture gate',selectedDeviceIcon:'',isProvisioning:false,savedDbWifi:{ssid:'NT-01',password:'stale-db-password'},net:{ssid:'NT-01'}};
  const refs={setupGeneration:{current:1},hotspotCheckRequest:{current:0},credentialRevision:{current:0},setupInFlight:{current:false},selectedHotspotRef:{current:state.selectedHotspot},pairingConfig:{current:{mqttHost:'broker.example.test',mqttPort:1883,mqttUsername:'fixture-only',mqttPassword:'not-real'}},setupCache:{current:null},verifiedDeviceRef:{current:null},detailsBusy:{current:false},detailsRoomRequest:{current:0},sentWaterTankConfig:{current:null}};
  const flow=new ProvisioningFlow(),sent=[],registered=[],status=[],added=[],rooms=[],updates=[],roomAdded=[];let receipt='accepted',reports=()=>({online:false,lastSeenAt:null}),current=true,unbound=0,save=async(id,name,roomId,icon)=>({...state.verifiedDevice,custom_name:name,room_id:roomId,icon:icon||null}),getRooms=async()=>[{id:'room-default',home_id:'home-a',name:'Living room'},{id:'room-other',home_id:'home-a',name:'Office'}],createRoom=async(_homeId,name)=>({id:'room-created',home_id:'home-a',name});
  const setters=Object.fromEntries(['IsProvisioning','ProvisionRecovery','ProvisionError','IsJoiningHotspot','SelectedHotspot','ManualSsidInput','SelectedScanSsid','ScanFeedbackMessage','WifiPassword','ShowWifiPassword','WifiSsid','HotspotReady','SetupProgress','SelectedRoomId','SelectedRoomName','IsCreatingNewRoom','CurrentView','HasLoadedSavedWifi','SavedDbWifi','VerifiedDevice','CustomDeviceName','SelectedDeviceIcon','DetailsRooms','DetailsError','DetailsSaving','WaterTankConfigFrozen','NewSetupRoomName','RoomAction'].map(key=>['set'+key,value=>{const name=key[0].toLowerCase()+key.slice(1);state[name]=typeof value==='function'?value(state[name]):value;if(key==='VerifiedDevice')refs.verifiedDeviceRef.current=state[name];}]));
  const render=()=>{
    const generation=refs.setupGeneration.current,revision=refs.credentialRevision.current;
    const environment=vm.createContext({...state,...refs,...setters,createWaterTankDraft,buildWaterTankConfig,HARDWARE_ICONS,rooms:[],generation,revision,Date,setTimeout,ProvisioningFailure,provisioningFlow:flow,
      isSetupCurrent:expected=>current&&expected===refs.setupGeneration.current,
      window:{AndroidWifiBridge:{getSetupConnectionState:()=>state.hotspotReady?'connected':'idle',getConnectedSsid:()=>state.hotspotReady?state.selectedHotspot:'Router',unbindProcessFromNetwork:()=>{unbound++;}}},
      sendConfigToHardware:async payload=>{sent.push({...payload});return{delivery:receipt};},
      deviceApi:{getPairingConfig:async()=>({mqttHost:'broker.example.test',mqttPort:1883,mqttUsername:'fixture-only',mqttPassword:'not-real'}),provisionDevice:async payload=>{registered.push({...payload});return{deviceId:payload.deviceId,verificationFrom:new Date().toISOString(),device:{id:'registration-a',device_id:payload.deviceId,home_id:payload.homeId,room_id:payload.modelCode==='TNK'?null:'room-default',custom_name:payload.customName,model_code:payload.modelCode},endpoints:[]};},getPairingStatus:async(...args)=>{status.push(args);return reports(...args);},updateDetails:async(...args)=>{updates.push(args);return save(...args);}},
      homeApi:{getRooms:(...args)=>getRooms(...args),createRoom:async(...args)=>{rooms.push(args);return createRoom(...args);}},onRoomAdded:(...args)=>roomAdded.push(args),onDeviceAdded:(...args)=>added.push(args),
    });vm.runInContext(compiled,environment);return environment.handlers;
  };
  const finish=async callback=>{let done=false;const work=callback().finally(()=>{done=true;});for(let tick=0;tick<40&&!done;tick++){await settle();if(!done)context.mock.timers.tick(1500);}assert.equal(done,true,'Provisioning must finish within bounded virtual polling');await work;};
  return{state,refs,flow,sent,registered,status,added,rooms,updates,roomAdded,render,finish,setReceipt:value=>{receipt=value;},setReports:value=>{reports=value;},setSave:value=>{save=value;},setGetRooms:value=>{getRooms=value;},setCreateRoom:value=>{createRoom=value;},invalidate:()=>{current=false;},get unbound(){return unbound;}};
}

function useModel(f,modelCode){
  f.state.activeModel={modelCode,name:modelCode==='TNK'?'Smart tank control (basic)':`${modelCode} fixture`};
  f.state.generatedDeviceId=`ntqa-D4C9-${modelCode}`;f.state.selectedHotspot=`NEURO-${modelCode}-D4C9`;f.refs.selectedHotspotRef.current=f.state.selectedHotspot;
  if(modelCode==='TNK')f.state.waterTankDraft=[{id:'tank_1',kind:'tank',name:'Roof tank',heightCm:'200'}];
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
test('actual setup flow keeps home and device through wrong password retry and defers room assignment until fresh proof',async context=>{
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
  assert.equal(f.rooms.length,0);assert.equal(f.added.length,1);assert.equal(f.added[0][1].room_id,'room-default');assert.notEqual(f.added[0][1].last_seen_at,stale);assert.ok(proofCalls>=2);assert.equal(f.state.currentView,'assign_room');assert.equal(f.state.wifiPassword,'');assert.equal(f.flow.attempt,null);
});
test('an older saved-credential response cannot overwrite a manual password edit in the actual screen handlers',context=>{
  const f=fixture(context),old=f.render();f.render().password({target:{value:'corrected-test-password'}});old.acceptSaved({ssid:'NT-01',password:'stale-db-password'});assert.equal(f.state.wifiPassword,'corrected-test-password');
});

test('TNK alone skips room assignment after verification and saves its main name and icon at home level',async context=>{
  const f=fixture(context);useModel(f,'TNK');f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  assert.equal(f.state.currentView,'device_details');assert.equal(f.updates.length,0);assert.equal(f.added.length,1);
  assert.equal(f.render().finish,undefined,'there is no finish-without-saving bypass');f.state.customDeviceName='Roof water';f.state.selectedDeviceIcon=HARDWARE_ICONS[0];await f.render().details();
  assert.equal(f.state.currentView,'provision_success');assert.equal(f.added[1][1].custom_name,'Roof water');assert.equal(f.added[1][1].icon,HARDWARE_ICONS[0]);assert.equal(f.added[1][1].room_id,null);
  assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);assert.equal(f.updates.length,1);
});

for(const modelCode of ['TP8','EMS1'])test(`${modelCode} requires an explicit current-home room after online verification`,async context=>{
  const f=fixture(context);useModel(f,modelCode);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  assert.equal(f.state.currentView,'assign_room');assert.equal(f.state.selectedRoomId,'','the server default must not substitute for a room choice');assert.equal(f.added.length,1,'the verified registration remains visible while details are incomplete');
  assert.equal(f.render().finish,undefined);f.render().room();assert.equal(f.state.currentView,'assign_room');assert.match(f.state.detailsError,/room/i);
  await f.render().details();assert.equal(f.updates.length,0);assert.equal(f.state.currentView,'assign_room');assert.match(f.state.detailsError,/room/i);
  f.state.selectedRoomId='room-other';f.render().room();assert.equal(f.state.currentView,'device_details');assert.equal(f.updates.length,0,'continuing to device details has not saved metadata or provisioned again');
  f.state.customDeviceName=`Office ${modelCode}`;await f.render().details();
  assert.equal(f.state.currentView,'provision_success');assert.deepEqual(f.updates[0],['registration-a',`Office ${modelCode}`,'room-other','']);assert.equal(f.added.length,2);assert.equal(f.added[1][1].room_id,'room-other');
  assert.equal(f.sent.length,1);assert.equal(f.registered.length,1,'saving room details must not provision the hardware again');
});

test('TNK may save a name with no room after online verification',async context=>{
  const f=fixture(context);useModel(f,'TNK');f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  f.state.customDeviceName='Roof water';f.state.selectedRoomId='';await f.render().details();
  assert.equal(f.state.currentView,'provision_success');assert.deepEqual(f.updates[0],['registration-a','Roof water',null,'']);assert.equal(f.added[1][1].room_id,null);assert.equal(f.added[1][1].icon,null,'null is the canonical default icon');
  assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);
});

test('metadata cannot reuse a current room that is absent from the current-home room list',async context=>{
  const f=fixture(context);useModel(f,'TP8');f.setGetRooms(async()=>[]);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  f.state.selectedRoomId='room-default';f.render().room();await f.render().details();
  assert.equal(f.updates.length,0);assert.equal(f.state.currentView,'assign_room');assert.match(f.state.detailsError,/existing room in this home/);
  assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);assert.equal(f.added.length,1);
});

test('a canonical details response with the wrong room cannot report setup success',async context=>{
  const f=fixture(context);useModel(f,'EMS1');f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  f.state.selectedRoomId='room-other';f.render().room();f.state.customDeviceName='Meter';f.setSave(async()=>({...f.state.verifiedDevice,custom_name:'Meter',room_id:'room-default'}));await f.render().details();
  assert.equal(f.updates.length,1);assert.equal(f.state.currentView,'device_details');assert.equal(f.added.length,1);assert.match(f.state.detailsError,/could not be confirmed/);
  f.setSave(async(_id,name,roomId)=>({...f.state.verifiedDevice,custom_name:name,room_id:roomId}));await f.render().details();
  assert.equal(f.state.currentView,'provision_success');assert.equal(f.added.length,2);assert.equal(f.added[1][1].room_id,'room-other');assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);
});

test('main device icon and name survive returning to room assignment and save as confirmed metadata',async context=>{
  const f=fixture(context);useModel(f,'TP8');f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  f.state.selectedRoomId='room-other';f.render().room();f.state.customDeviceName='Main hall panel';f.state.selectedDeviceIcon=HARDWARE_ICONS[2];f.render().backRoom();
  assert.equal(f.state.currentView,'assign_room');assert.equal(f.state.customDeviceName,'Main hall panel');assert.equal(f.state.selectedDeviceIcon,HARDWARE_ICONS[2]);assert.equal(f.state.selectedRoomId,'room-other');
  f.render().room();await f.render().details();assert.equal(f.state.currentView,'provision_success');assert.deepEqual(f.updates[0],['registration-a','Main hall panel','room-other',HARDWARE_ICONS[2]]);assert.equal(f.added[1][1].icon,HARDWARE_ICONS[2]);assert.equal(f.state.verifiedDevice.icon,HARDWARE_ICONS[2]);assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);
});

test('unsafe icons never reach the save API and a different canonical icon leaves the name and icon draft recoverable',async context=>{
  const f=fixture(context);useModel(f,'TP8');f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);f.state.selectedRoomId='room-other';f.render().room();f.state.customDeviceName='Hall panel';
  for(const icon of ['../../secret.png','https://untrusted.example/icon.png','unknown.png']){f.state.selectedDeviceIcon=icon;await f.render().details();assert.equal(f.updates.length,0);assert.match(f.state.detailsError,/device icon from the list/);}
  f.state.selectedDeviceIcon=HARDWARE_ICONS[1];f.setSave(async(_id,name,roomId)=>({...f.state.verifiedDevice,custom_name:name,room_id:roomId,icon:HARDWARE_ICONS[0]}));await f.render().details();
  assert.equal(f.state.currentView,'device_details');assert.equal(f.added.length,1);assert.equal(f.state.customDeviceName,'Hall panel');assert.equal(f.state.selectedDeviceIcon,HARDWARE_ICONS[1]);assert.match(f.state.detailsError,/could not be confirmed/);
  f.setSave(async(_id,name,roomId,icon)=>({...f.state.verifiedDevice,custom_name:name,room_id:roomId,icon}));await f.render().details();assert.equal(f.state.currentView,'provision_success');assert.equal(f.added[1][1].icon,HARDWARE_ICONS[1]);assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);
});

test('an empty-home setup can create and select a room before saving the already-online touch panel',async context=>{
  const f=fixture(context);useModel(f,'TP8');f.setGetRooms(async()=>[]);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  assert.equal(f.state.detailsRooms.length,0);assert.equal(f.state.currentView,'assign_room');f.state.newSetupRoomName='  Living room  ';
  await f.render().manageRooms(f.state.newSetupRoomName);
  assert.deepEqual(f.rooms,[['home-a','Living room']]);assert.equal(f.state.selectedRoomId,'room-created');assert.equal(f.state.selectedRoomName,'Living room');assert.equal(f.state.newSetupRoomName,'');assert.equal(f.roomAdded.length,1);
  assert.equal(f.state.detailsRooms[0].home_id,'home-a');assert.equal(f.updates.length,0);assert.equal(f.state.currentView,'assign_room');
  f.render().room();await f.render().details();assert.equal(f.state.currentView,'provision_success');assert.equal(f.added[1][1].room_id,'room-created');assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);
});

test('the setup room list can recover from a failed initial load without repeating hardware setup',async context=>{
  const f=fixture(context);useModel(f,'EMS1');f.setGetRooms(async()=>{throw Error('private room-list failure');});f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  assert.match(f.state.detailsError,/room list could not refresh/);assert.doesNotMatch(f.state.detailsError,/private/);assert.equal(f.state.currentView,'assign_room');
  f.setGetRooms(async()=>[{id:'room-recovered',home_id:'home-a',name:'Hall'}]);await f.render().manageRooms();
  assert.equal(f.state.detailsError,'');assert.equal(f.state.detailsRooms[0].id,'room-recovered');assert.equal(f.state.selectedRoomId,'','refreshing must not silently choose a room');
  f.state.selectedRoomId='room-recovered';f.render().room();await f.render().details();assert.equal(f.state.currentView,'provision_success');assert.equal(f.added[1][1].room_id,'room-recovered');assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);
});

test('failed room creation retains its draft and serializes metadata work until the request finishes',async context=>{
  const f=fixture(context);useModel(f,'TP8');f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  f.state.selectedRoomId='room-other';f.state.customDeviceName='Hall panel';f.state.newSetupRoomName='Attic';let reject;f.setCreateRoom(()=>new Promise((_yes,no)=>{reject=no;}));
  const pending=f.render().manageRooms(f.state.newSetupRoomName);await f.render().manageRooms('Duplicate room');await f.render().details();
  assert.equal(f.rooms.length,1);assert.equal(f.updates.length,0);assert.equal(f.state.roomAction,'create');reject(Error('private room-create failure'));await pending;
  assert.equal(f.state.newSetupRoomName,'Attic');assert.equal(f.state.customDeviceName,'Hall panel');assert.equal(f.state.selectedRoomId,'room-other');assert.equal(f.state.currentView,'assign_room');assert.match(f.state.detailsError,/Refresh rooms before trying again/);assert.doesNotMatch(f.state.detailsError,/private/);
  assert.equal(f.refs.detailsBusy.current,null);assert.equal(f.state.detailsSaving,false);assert.equal(f.state.roomAction,null);assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);
});

test('late room creation after sign-out cannot change the verified home selection or notify the parent',async context=>{
  const f=fixture(context);useModel(f,'TP8');f.setGetRooms(async()=>[]);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  f.state.newSetupRoomName='Bedroom';let resolve;f.setCreateRoom(()=>new Promise(yes=>{resolve=yes;}));const pending=f.render().manageRooms('Bedroom');f.invalidate();resolve({id:'late-room',home_id:'home-a',name:'Bedroom'});await pending;
  assert.equal(f.state.selectedRoomId,'');assert.equal(f.state.detailsRooms.length,0);assert.equal(f.state.newSetupRoomName,'Bedroom');assert.equal(f.roomAdded.length,0);assert.equal(f.added.length,1);assert.equal(f.state.currentView,'assign_room');assert.equal(f.updates.length,0);
});

test('a late initial room list cannot erase a room created from the setup details screen',async context=>{
  const f=fixture(context);useModel(f,'TP8');let resolveInitial;f.setGetRooms(()=>new Promise(yes=>{resolveInitial=yes;}));f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  await f.render().manageRooms('Office');assert.equal(f.state.selectedRoomId,'room-created');resolveInitial([{id:'room-old',home_id:'home-a',name:'Old room'}]);await settle();
  assert.equal(f.state.selectedRoomId,'room-created');assert.deepEqual(Array.from(f.state.detailsRooms,room=>room.id),['room-created']);assert.equal(f.roomAdded.length,1);f.render().room();await f.render().details();
  assert.equal(f.state.currentView,'provision_success');assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);
});

test('invalid room names and a room returned for another home cannot bypass required-room selection',async context=>{
  const f=fixture(context);useModel(f,'EMS1');f.setGetRooms(async()=>[]);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  for(const name of ['   ','x'.repeat(101),'Hall\u0001'])await f.render().manageRooms(name);
  assert.equal(f.rooms.length,0);assert.match(f.state.detailsError,/room name/);f.setCreateRoom(async()=>({id:'foreign-room',home_id:'home-other',name:'Office'}));await f.render().manageRooms('Office');
  assert.equal(f.rooms.length,1);assert.equal(f.state.detailsRooms.length,0);assert.equal(f.state.selectedRoomId,'');assert.equal(f.roomAdded.length,0);f.render().room();await f.render().details();assert.equal(f.updates.length,0);assert.equal(f.state.currentView,'assign_room');assert.equal(f.added.length,1);
});

test('post-online metadata failure stays recoverable and repeated saving never repeats hardware setup',async context=>{
  const f=fixture(context);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  f.state.customDeviceName='Office gate';f.state.selectedRoomId='room-other';f.render().room();let reject;f.setSave(()=>new Promise((_resolve,no)=>{reject=no;}));
  const first=f.render().details();await f.render().details();assert.equal(f.updates.length,1);reject(Error('private database details'));await first;
  assert.equal(f.state.currentView,'device_details');assert.match(f.state.detailsError,/device remains connected/);assert.doesNotMatch(f.state.detailsError,/private/);
  f.setSave(async(_id,name,roomId)=>({...f.state.verifiedDevice,custom_name:name,room_id:roomId}));await f.render().details();
  assert.equal(f.state.currentView,'provision_success');assert.equal(f.updates.length,2);assert.equal(f.added.length,2);assert.equal(f.added[1][1].custom_name,'Office gate');assert.equal(f.added[1][1].room_id,'room-other');
  assert.equal(f.sent.length,1);assert.equal(f.registered.length,1);assert.equal(f.flow.attempt,null);
});

test('metadata saves remain bound to the verified home and cannot apply a late result after sign-out',async context=>{
  const f=fixture(context);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  f.state.selectedRoomId='foreign-room';await f.render().details();assert.equal(f.updates.length,0);assert.match(f.state.detailsError,/existing room in this home/);
  f.state.selectedRoomId='room-other';f.render().room();let resolve;f.setSave(()=>new Promise(yes=>{resolve=yes;}));const pending=f.render().details();f.invalidate();resolve({...f.state.verifiedDevice,custom_name:'Late name',room_id:'room-other'});await pending;
  assert.equal(f.added.length,1);assert.equal(f.state.currentView,'device_details');assert.equal(f.sent.length,1);
});

test('an obsolete metadata save cannot unlock a newer save after setup generation changes',async context=>{
  const f=fixture(context);f.setReports(()=>({online:true,lastSeenAt:new Date().toISOString()}));await f.finish(f.render().continue);
  f.state.selectedRoomId='room-other';f.render().room();f.state.customDeviceName='Old name';
  let resolveOld,resolveNew;f.setSave(()=>new Promise(yes=>{resolveOld=yes;}));const old=f.render().details();
  f.refs.setupGeneration.current++;f.refs.detailsBusy.current=null;f.state.customDeviceName='New name';f.setSave(()=>new Promise(yes=>{resolveNew=yes;}));const next=f.render().details();
  resolveOld({...f.state.verifiedDevice,custom_name:'Old name',room_id:'room-other'});await old;assert.ok(f.refs.detailsBusy.current,'the new save remains locked');await f.render().details();assert.equal(f.updates.length,2);
  resolveNew({...f.state.verifiedDevice,custom_name:'New name',room_id:'room-other'});await next;assert.equal(f.state.currentView,'provision_success');assert.equal(f.state.customDeviceName,'New name');
});
