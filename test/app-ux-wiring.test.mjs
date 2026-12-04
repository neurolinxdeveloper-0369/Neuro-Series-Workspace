import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {test} from 'node:test';
import {transformWithOxc} from 'vite';
import {HomeRequestScope} from '../src/utils/homeRequestScope.ts';
import {isDeviceOnline,mergeDeviceSnapshot} from '../src/utils/deviceFreshness.ts';
import {validateSchedule} from '../server/src/modules/routines/schedule.ts';
import {scheduleEditorPayload} from '../src/utils/scheduleEditor.ts';
import {updateRoutineDraftAction} from '../src/utils/routineDraftActions.ts';

const source=await readFile(new URL('../src/App.tsx',import.meta.url),'utf8');
function bodyAfter(marker,from=0){
  const at=source.indexOf(marker,from);assert.ok(at>=0,'Actual App callback '+marker);const begin=at+marker.length-1;assert.equal(source[begin],'{');let depth=1,quote;
  for(let i=begin+1;i<source.length;i++){const char=source[i];if(quote){if(char==='\\')i++;else if(char===quote)quote=undefined;continue;}if(char==='"'||char==="'"||char==='`'){quote=char;continue;}if(char==='{')depth++;if(char==='}'&&!--depth)return source.slice(begin+1,i);}throw Error('Unclosed actual callback');
}
const activate=bodyAfter('const activateHome = useCallback((home: UserHome | null) => {');
const homes=bodyAfter('const loadHomes = useCallback(async (openSetupIfEmpty = false) => {');
const rooms=bodyAfter('const loadRooms = async (homeId: string) => {');
const devices=bodyAfter('const loadDevices = useCallback(async (homeId: string) => {');
const routines=bodyAfter('const loadRoutines = async (homeId?: string) => {');
const cancel=bodyAfter('onCancel={() => {',source.indexOf('{isInitializing && <NeuroLoader'));
const notification=bodyAfter('const openNotificationDevice = async ({ homeId, deviceId }: { homeId: string; deviceId: string }) => {');
const remove=bodyAfter('const handleDeleteRoutine = async (id: string) => {');
const save=bodyAfter('const handleSaveRoutine = async () => {');
const createRoom=bodyAfter('const handleCreateRoom = async (name: string) => {');
const closeDraft=bodyAfter('const requestCloseRoutine = () => {');
const resumeDraft=bodyAfter('const resumeRoutineEditing = () => {');
const back=bodyAfter('const goBack = () => {');
const draft=bodyAfter('onChange={value => {',source.indexOf('return <RoutineActionPicker'));
const manualOpen=bodyAfter('onOpen={() => {',source.indexOf('const renderCompactDeviceCard'));
const resourceRetry=bodyAfter('onClick={() => {',source.indexOf("onClick={() => { if (resource ==="));
const protectedAction=bodyAfter('const handleProtectedAction = (action?: () => void) => {');
const manageAction=bodyAfter('const handleManageAction = (action: () => void) => handleProtectedAction(() => {');
const settings=bodyAfter('const openSettings = () => {'),assistant=bodyAfter('const openAssistant = () => {');
const clickBefore=needle=>bodyAfter('onClick={() => {',source.lastIndexOf('onClick={() => {',source.indexOf(needle)));
const addDevice=clickBefore('handleManageAction(() => setIsAddDeviceOpen(true));');
const addRoom=clickBefore("handleManageAction(() => { setCreateRoomError(''); setIsCreateRoomOpen(true); });");
const homeSettings=bodyAfter('onClick={() => {',source.indexOf('{/* Three Dots Context Dropdown Menu */}'));
const homeSetup=clickBefore('<span>+ Add another home</span>');
const mainNavigation=bodyAfter('onClick={() => {',source.indexOf('{navItems.map((item) => {'));
const floatingAssistant=bodyAfter('onClick={(e) => {',source.indexOf('const renderFloatingAiAssistantButton'));
const compiled=(await transformWithOxc(`const activateHome=(home:UserHome|null)=>{${activate}};const loadHomes=async(openSetupIfEmpty=false)=>{${homes}};const loadRooms=async(homeId:string)=>{${rooms}};const loadDevices=async(homeId:string)=>{${devices}};const loadRoutines=async(homeId?:string)=>{${routines}};const requestCloseRoutine=()=>{${closeDraft}};const resumeRoutineEditing=()=>{${resumeDraft}};const handleProtectedAction=(action?:()=>void)=>{${protectedAction}};const handleManageAction=(action:()=>void)=>handleProtectedAction(()=>{${manageAction}});const openSettings=()=>{${settings}};const openAssistant=()=>{${assistant}};globalThis.handlers={activateHome,loadHomes,loadRooms,loadDevices,loadRoutines,cancel:()=>{${cancel}},notification:async({homeId,deviceId})=>{${notification}},remove:async(id:string)=>{${remove}},save:async()=>{${save}},createRoom:async(name:string)=>{${createRoom}},addDevice:()=>{${addDevice}},addRoom:()=>{${addRoom}},homeSettings:()=>{${homeSettings}},homeSetup:()=>{${homeSetup}},assistant:e=>{${floatingAssistant}},navigate:item=>{${mainNavigation}},closeDraft:requestCloseRoutine,resumeDraft:resumeRoutineEditing,back:()=>{${back}},draft:value=>{${draft}},manualOpen:()=>{${manualOpen}},resourceRetry:resource=>{${resourceRetry}}};`,'actual-app-ux-handlers.ts',{})).code;
const pickerCode=(await transformWithOxc(await readFile(new URL('../src/components/RoutineActionPicker.tsx',import.meta.url),'utf8'),'RoutineActionPicker.tsx',{jsx:{runtime:'classic',pragma:'fixtureJsx'}})).code.replace(/^export /gm,'');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const home=(id='home-a')=>({id,owner_id:'account-a',name:id});
const device=(id='device-a',homeId='home-a')=>({id,home_id:homeId,device_id:'hardware-'+id,model_code:'TP4',custom_name:id});

function fixture(){
  const homeScope=new HomeRequestScope();homeScope.select('home-a');
  const state={identity:'session-a',token:'token-a',homes:[home(),home('home-b')],rooms:[],devices:[],routines:[{id:'routine-a'},{id:'routine-b'}],loadState:{rooms:{loading:false,loaded:false,error:''},devices:{loading:false,loaded:false,error:''},routines:{loading:false,loaded:false,error:''}},selectedDeviceForControl:null,isInitializing:false,homesLoadFailed:false,isDeletingRoutine:false,isSavingRoutine:false,routineDraftTouched:false,routineDraftActions:[],routineDraftName:'Scene fixture',routineDraftType:'scene',routineDraftIcon:'sun',routineDraftRoomId:'all',routineDraftScheduleTime:'',routineDraftScheduleOffTime:'',routineDraftOffEnabled:false,routineDraftRepeatDays:[],editingRoutine:{id:'routine-a'},canManageLocation:true,locked:false,isRoutineModalOpen:true,activeTab:'home',sceneRetryReview:false,sceneResult:null,helpTopic:undefined,isHomeManagementOpen:false,showNotifications:false,historyView:undefined,recoveryOpen:false,isAiAssistantOpen:false,isSignInOpen:false,isAddDeviceOpen:false,isCatalogOpen:false,isInviteMemberOpen:false,isJoinOpen:false,isSetupHomeOpen:false,isSettingsOpen:false,routineExitReview:null,isCreateRoomOpen:false,isSearchOpen:false,isHomeDropdownOpen:false,isPlusMenuOpen:false,isDotsMenuOpen:false,allowSetupHomeClose:false};
  state.isCreatingRoom=false;
  state.isSignedIn=true;
  const refs={homesFetch:{current:0},deniedHomes:{current:new Set()},homesRef:{current:state.homes},currentHomeId:{current:'home-a'},activeHomeRef:{current:home()},roomSelectionHome:{current:null},routineDeleteBusy:{current:null},routineSaveBusy:{current:null},createRoomBusy:{current:null},notificationOpenRequest:{current:0},lockState:{current:false},currentTab:{current:'devices'}};
  const writes=[],calls={homes:0,rooms:0,devices:[],routines:0,delete:[],save:[],createRoom:[],focus:[],hardware:0},failures=[],frames=[];
  let replyHomes=Promise.resolve(state.homes),replyRooms=Promise.resolve([]),replyDevices=()=>Promise.resolve([]),replyRoutines=Promise.resolve([]),replyDelete=()=>Promise.resolve(true),replySave=input=>Promise.resolve({id:'routine-a',...input}),replyCreateRoom=(homeId,name)=>Promise.resolve({id:'room-new',home_id:homeId,name});
  const names=new Set([...compiled.matchAll(/\b(set[A-Z]\w*)\(/g)].map(match=>match[1]));
  const setters=Object.fromEntries([...names].map(name=>{const key=name[3].toLowerCase()+name.slice(4);return[name,value=>{state[key]=typeof value==='function'?value(state[key]):value;writes.push(key);}];}));
  const render=()=>{
    const identity=state.identity,checkpoint=homeScope.checkpoint();
    const environment=vm.createContext({...state,...refs,...setters,homeScope,sessionIdentity:identity,homeCheckpoint:checkpoint,accountId:'account-a',activeHome:refs.activeHomeRef.current,
      authStorage:{isCurrentSession:expected=>expected===state.identity,getToken:()=>state.token},inCurrentHome:expected=>identity===state.identity&&homeScope.matches(expected),
      homeStorage:{getActiveHomeId:()=>refs.currentHomeId.current,setActiveHomeId(){},clearActiveHomeId(){}},sceneRunner:{cancel(){}},biometricLock:{locked:state.locked},
      homeLoadState:loading=>({rooms:{loading,loaded:false,error:''},devices:{loading,loaded:false,error:''},routines:{loading,loaded:false,error:''}}),updateLoadState:(resource,patch)=>{state.loadState[resource]={...state.loadState[resource],...patch};writes.push({resource,patch});},readFailed:(...args)=>failures.push(args),
      homeApi:{getHomes:()=>{calls.homes++;return replyHomes;},getRooms:()=>{calls.rooms++;return replyRooms;},createRoom:(homeId,name)=>{calls.createRoom.push({homeId,name});return replyCreateRoom(homeId,name);}},
      deviceApi:{getDevicesByHome:id=>{calls.devices.push(id);return replyDevices(id);},controlSwitch(){calls.hardware++;throw Error('No hardware calls allowed');}},
      routineApi:{getRoutines:()=>{calls.routines++;return replyRoutines;},deleteRoutine:id=>{calls.delete.push(id);return replyDelete(id);},updateRoutine:(id,input)=>{calls.save.push({id,input});return replySave(input);},createRoutine:(input,id)=>{calls.save.push({id,input});return replySave(input);}},
      isDeviceOnline,mergeDeviceSnapshot,validateSchedule,scheduleEditorPayload,updateRoutineDraftAction,dev:device(),ch:1,swName:'Desk light',Date,Symbol,
      requestAnimationFrame:callback=>{frames.push(callback);return frames.length;},document:{getElementById:id=>({focus:options=>calls.focus.push({id,options})}),querySelector:()=>null},clearInvitation(){},
    });vm.runInContext(compiled,environment);return environment.handlers;
  };
  return{state,refs,homeScope,writes,calls,failures,frames,render,homes:value=>{replyHomes=value;},rooms:value=>{replyRooms=value;},devices:value=>{replyDevices=value;},routines:value=>{replyRoutines=value;},deletion:value=>{replyDelete=value;},saving:value=>{replySave=value;},creating:value=>{replyCreateRoom=value;},select:id=>render().activateHome(home(id)),replaceSession:()=>{state.identity='session-b';state.token='token-b';}};
}

test('actual startup cancel invalidates pending home and every resource result without fabricating an empty success',async()=>{
  const f=fixture(),h=deferred(),r=deferred(),d=deferred(),s=deferred();f.homes(h.promise);f.rooms(r.promise);f.devices(()=>d.promise);f.routines(s.promise);
  const handlers=f.render(),pending=[handlers.loadHomes(true),handlers.loadRooms('home-a'),handlers.loadDevices('home-a'),handlers.loadRoutines('home-a')];
  handlers.cancel();const writes=f.writes.length;assert.equal(f.state.isInitializing,false);assert.equal(f.state.homesLoadFailed,true);
  h.resolve([home('late-home')]);r.resolve([{id:'late-room',home_id:'home-a',name:'Late'}]);d.resolve([device('late-device')]);s.resolve([{id:'late-routine'}]);await Promise.all(pending);
  assert.equal(f.writes.length,writes);assert.deepEqual(f.state.rooms,[]);assert.deepEqual(f.state.devices,[]);assert.deepEqual(f.state.routines.map(row=>row.id),['routine-a','routine-b']);assert.equal(f.refs.currentHomeId.current,'home-a');assert.equal(f.state.homesLoadFailed,true);assert.equal(f.calls.hardware,0);
});

test('cancelled resource loads show stopped recovery after same-home retry and each actual Retry action can refresh again',async()=>{
  const f=fixture(),oldRooms=deferred(),oldDevices=deferred(),oldRoutines=deferred();f.rooms(oldRooms.promise);f.devices(()=>oldDevices.promise);f.routines(oldRoutines.promise);
  const pending=[f.render().loadRooms('home-a'),f.render().loadDevices('home-a'),f.render().loadRoutines('home-a')];f.render().cancel();
  for(const resource of ['rooms','devices','routines']){assert.equal(f.state.loadState[resource].loading,false);assert.match(f.state.loadState[resource].error,/Loading stopped.*Retry/);}
  f.homes(Promise.resolve([home()]));await f.render().loadHomes();assert.equal(f.state.homesLoadFailed,false);assert.equal(f.state.loadState.rooms.loading,false);assert.match(f.state.loadState.rooms.error,/Loading stopped/);
  f.rooms(Promise.resolve([{id:'room-new',home_id:'home-a',name:'Room'}]));f.devices(()=>Promise.resolve([device('new-device')]));f.routines(Promise.resolve([{id:'new-routine'}]));
  for(const resource of ['rooms','devices','routines'])f.render().resourceRetry(resource);await new Promise(resolve=>setImmediate(resolve));
  for(const resource of ['rooms','devices','routines']){assert.equal(f.state.loadState[resource].loading,false);assert.equal(f.state.loadState[resource].error,'');assert.equal(f.state.loadState[resource].loaded,true);}
  oldRooms.resolve([{id:'old-room',home_id:'home-a',name:'Old'}]);oldDevices.resolve([device('old-device')]);oldRoutines.resolve([{id:'old-routine'}]);await Promise.all(pending);
  assert.equal(f.state.rooms[0].id,'room-new');assert.equal(f.state.devices[0].id,'new-device');assert.equal(f.state.routines[0].id,'new-routine');
});

test('actual notification open binds both target home and device, and ignores stale home/session responses',async()=>{
  for(const exit of ['home-return','session']){
    const f=fixture(),pending=deferred();f.devices(()=>pending.promise);const work=f.render().notification({homeId:'home-a',deviceId:'device-a'});
    if(exit==='session')f.replaceSession();else{f.select('home-b');f.select('home-a');}const writes=f.writes.length;pending.resolve([device()]);await work;assert.equal(f.writes.length,writes);assert.equal(f.state.selectedDeviceForControl,null);
  }
  const f=fixture();f.devices(()=>Promise.resolve([device('device-a','home-b')]));await f.render().notification({homeId:'home-a',deviceId:'device-a'});assert.equal(f.state.selectedDeviceForControl,null);assert.match(f.state.scopeNotice,/no longer available/);
  const before=f.calls.devices.length;await f.render().notification({homeId:'foreign-home',deviceId:'device-a'});assert.equal(f.calls.devices.length,before);
  f.devices(()=>Promise.resolve([device('device-b','home-b')]));await f.render().notification({homeId:'home-b',deviceId:'hardware-device-b'});assert.equal(f.refs.currentHomeId.current,'home-b');assert.equal(f.state.selectedDeviceForControl.id,'device-b');assert.equal(f.calls.hardware,0);
});

test('latest same-home notification selection wins when earlier reads finish later',async()=>{
  const f=fixture(),first=deferred(),second=deferred();let call=0;f.devices(()=>++call===1?first.promise:second.promise);
  const old=f.render().notification({homeId:'home-a',deviceId:'device-a'});const next=f.render().notification({homeId:'home-a',deviceId:'device-b'});
  second.resolve([device('device-b')]);await next;first.resolve([device('device-a')]);await old;assert.equal(f.state.selectedDeviceForControl.id,'device-b');
});

test('notification completion cannot replace manual navigation or open behind a newly engaged lock',async()=>{
  for(const exit of ['manual-device','tab','lock']){
    const f=fixture(),pending=deferred();f.devices(()=>pending.promise);const work=f.render().notification({homeId:'home-a',deviceId:'device-b'});
    if(exit==='manual-device')f.render().manualOpen();else if(exit==='tab')f.refs.currentTab.current='home';else f.refs.lockState.current=true;
    const writes=f.writes.length;pending.resolve([device('device-b')]);await work;assert.equal(f.writes.length,writes);assert.equal(f.state.selectedDeviceForControl?.id,exit==='manual-device'?'device-a':undefined);
  }
});

for(const [action,opened] of [['addDevice','isAddDeviceOpen'],['addRoom','isCreateRoomOpen'],['homeSettings','isSettingsOpen'],['assistant','isAiAssistantOpen'],['homeSetup','isSetupHomeOpen'],['navigate',null],['back',null]])test('actual '+action+' navigation synchronously cancels an older notification open before rerender',async()=>{
  for(const failure of [false,true]){
    const f=fixture(),pending=deferred();f.state.activeTab='devices';f.state.isRoutineModalOpen=false;f.devices(()=>pending.promise);
    const handlers=f.render(),work=handlers.notification({homeId:'home-a',deviceId:'device-b'}),generation=f.refs.notificationOpenRequest.current;
    if(action==='navigate'){handlers.navigate({id:'home'});handlers.navigate({id:'devices'});}else if(action==='assistant')handlers.assistant({stopPropagation(){}});else handlers[action]();
    assert.ok(f.refs.notificationOpenRequest.current>generation,'Invalidate in the click callback, before any effect/render');if(opened)assert.equal(f.state[opened],true);
    const writes=f.writes.length;if(failure)pending.reject(new Error('Fixture read failed'));else pending.resolve([device('device-b')]);await work;
    assert.equal(f.writes.length,writes,'Old response cannot open a device or replace newer flow notices');assert.equal(f.state.selectedDeviceForControl,null);assert.equal(f.calls.hardware,0);
  }
});

test('routine delete is single-flight and failures retain the editor and records for explicit recovery',async()=>{
  const f=fixture(),pending=deferred();f.deletion(()=>pending.promise);const handlers=f.render(),work=handlers.remove('routine-a');await handlers.remove('routine-a');assert.equal(f.calls.delete.length,1);assert.equal(f.state.isDeletingRoutine,true);
  pending.resolve(false);await work;assert.equal(f.state.routines.length,2);assert.equal(f.state.isRoutineModalOpen,true);assert.match(f.state.routineEditError,/Could not delete/);assert.equal(f.state.isDeletingRoutine,false);
  f.deletion(()=>Promise.resolve(true));await f.render().remove('routine-a');assert.deepEqual(f.state.routines.map(row=>row.id),['routine-b']);assert.equal(f.state.isRoutineModalOpen,false);assert.equal(f.state.routineExitReview,null);assert.equal(f.calls.hardware,0);
});

test('a stale delete cannot remove replacement-home records or leave its new editor permanently busy',async()=>{
  const f=fixture(),pending=deferred();f.deletion(()=>pending.promise);const work=f.render().remove('routine-a');f.select('home-b');f.state.routines=[{id:'routine-a',name:'Other home fixture'}];
  pending.resolve(true);await work;assert.equal(f.state.routines.length,1);assert.equal(f.state.routines[0].name,'Other home fixture');assert.equal(f.state.isDeletingRoutine,false);assert.equal(f.refs.routineDeleteBusy.current,null);
  f.state.canManageLocation=false;await f.render().remove('routine-a');assert.equal(f.calls.delete.length,1);
});

test('a previous-home delete completion cannot unlock a replacement delete in the new home',async()=>{
  const f=fixture(),oldReply=deferred(),newReply=deferred();let calls=0;f.deletion(()=>++calls===1?oldReply.promise:newReply.promise);
  const old=f.render().remove('routine-a');f.select('home-b');f.state.routines=[{id:'routine-b'}];const next=f.render().remove('routine-b');
  const token=f.refs.routineDeleteBusy.current;oldReply.resolve(true);await old;assert.equal(f.refs.routineDeleteBusy.current,token);assert.equal(f.state.isDeletingRoutine,true);await f.render().remove('routine-b');assert.equal(f.calls.delete.length,2);
  newReply.resolve(true);await next;assert.equal(f.refs.routineDeleteBusy.current,null);assert.equal(f.state.isDeletingRoutine,false);assert.equal(f.state.routines.length,0);
});

test('actual explicit draft picker selects ON/OFF/Skip without cycling, executes nothing and rejects malformed choices',()=>{
  const f=fixture(),picker=vm.createContext({fixtureJsx:(type,attrs,...children)=>({type,props:{...attrs,children}})});vm.runInContext(pickerCode+'\nglobalThis.Component=RoutineActionPicker;',picker);
  const choose=value=>{const tree=picker.Component({deviceName:'Panel',switchName:'Desk light',value:'skip',onChange:f.render().draft});const select=tree.props.children.find(node=>node.type==='select');assert.match(select.props['aria-label'],/Desk light on Panel/);select.props.onChange({target:{value}});};
  choose('on');choose('on');assert.equal(f.state.routineDraftActions.length,1);assert.equal(f.state.routineDraftActions[0].targetState,true);
  choose('off');assert.equal(f.state.routineDraftActions.length,1);assert.equal(f.state.routineDraftActions[0].targetState,false);
  for(const invalid of ['toggle','ON','',null,{},true])choose(invalid);assert.equal(f.state.routineDraftActions.length,1);assert.equal(f.state.routineDraftActions[0].targetState,false);
  choose('skip');assert.equal(f.state.routineDraftActions.length,0);f.state.isSavingRoutine=true;choose('on');assert.equal(f.state.routineDraftActions.length,0);
  f.state.isSavingRoutine=false;const old=f.render().draft;f.select('home-b');f.select('home-a');old('on');assert.equal(f.state.routineDraftActions.length,0);assert.equal(f.calls.hardware,0);
});

test('actual draft close requests a discard review and refuses to close during saving or deletion',()=>{
  const f=fixture();f.state.routineDraftTouched=true;f.render().closeDraft();assert.equal(f.state.routineExitReview,'discard');assert.equal(f.state.isRoutineModalOpen,true);
  f.state.routineExitReview=null;f.state.isSavingRoutine=true;f.render().closeDraft();assert.equal(f.state.routineExitReview,null);f.state.isSavingRoutine=false;f.refs.routineDeleteBusy.current=Symbol('pending deletion');f.render().closeDraft();assert.equal(f.state.routineExitReview,null);assert.equal(f.state.isRoutineModalOpen,true);f.refs.routineDeleteBusy.current=null;f.state.routineDraftTouched=false;f.render().closeDraft();assert.equal(f.state.isRoutineModalOpen,false);
});

test('actual Save and Delete exclude each other synchronously and a same-frame duplicate Save issues one request',async()=>{
  const f=fixture(),saving=deferred(),deleting=deferred();f.state.routineDraftActions=[{deviceId:'device-a',channel:1,targetState:true}];f.saving(()=>saving.promise);
  f.deletion(()=>deleting.promise);const handlers=f.render(),work=[handlers.save(),handlers.save(),handlers.remove('routine-a')];
  try{assert.equal(f.calls.save.length,1);assert.equal(f.calls.delete.length,0);}finally{saving.resolve({id:'routine-a',name:'Saved fixture'});deleting.resolve(false);await Promise.all(work);}
  assert.equal(f.state.isSavingRoutine,false);
  const deletion=deferred();f.deletion(()=>deletion.promise);const remove=f.render().remove('routine-a'),attemptedSave=f.render().save();
  try{assert.equal(f.calls.save.length,1);assert.equal(f.calls.delete.length,1);}finally{deletion.resolve(true);await Promise.all([remove,attemptedSave]);}assert.equal(f.calls.hardware,0);
});

test('a previous-home Save completion cannot overwrite records or unlock a replacement Save',async()=>{
  const f=fixture(),oldReply=deferred(),newReply=deferred();f.state.routineDraftActions=[{deviceId:'device-a',channel:1,targetState:true}];let calls=0;f.saving(()=>++calls===1?oldReply.promise:newReply.promise);
  const old=f.render().save();f.select('home-b');f.state.editingRoutine={id:'routine-b'};f.state.routines=[{id:'routine-b',name:'Before'}];const next=f.render().save(),token=f.refs.routineSaveBusy.current;
  oldReply.resolve({id:'routine-a',name:'Stale'});await old;assert.equal(f.refs.routineSaveBusy.current,token);assert.equal(f.state.isSavingRoutine,true);assert.equal(f.state.routines[0].name,'Before');
  newReply.resolve({id:'routine-b',name:'Current'});await next;assert.equal(f.refs.routineSaveBusy.current,null);assert.equal(f.state.isSavingRoutine,false);assert.equal(f.state.routines[0].name,'Current');
});

test('actual room creation is single-flight and a stale completion cannot release a new-home creation',async()=>{
  const f=fixture(),oldReply=deferred(),newReply=deferred();let calls=0;f.creating(()=>++calls===1?oldReply.promise:newReply.promise);const handlers=f.render(),old=handlers.createRoom('  Office  '),duplicate=handlers.createRoom('Office');
  assert.equal(f.calls.createRoom.length,1);assert.deepEqual(f.calls.createRoom[0],{homeId:'home-a',name:'Office'});f.select('home-b');assert.equal(f.state.isCreatingRoom,false);
  const next=f.render().createRoom('Study'),token=f.refs.createRoomBusy.current;oldReply.resolve({id:'old-room',home_id:'home-a',name:'Office'});await Promise.all([old,duplicate]);assert.equal(f.refs.createRoomBusy.current,token);assert.equal(f.state.isCreatingRoom,true);assert.equal(f.state.rooms.length,0);
  newReply.resolve({id:'room-new',home_id:'home-b',name:'Study'});await next;assert.equal(f.refs.createRoomBusy.current,null);assert.equal(f.state.isCreatingRoom,false);assert.equal(f.state.isCreateRoomOpen,false);assert.equal(f.calls.createRoom.length,2);assert.equal(f.calls.hardware,0);
  f.state.canManageLocation=false;await f.render().createRoom('Not permitted');assert.equal(f.calls.createRoom.length,2);
});

test('actual Back consumes review navigation without dismissing an in-flight delete, then restores editor focus after cancellation',async()=>{
  const f=fixture(),pending=deferred();f.state.routineExitReview='delete';f.deletion(()=>pending.promise);const remove=f.render().remove('routine-a');
  assert.equal(f.render().back(),true);assert.equal(f.state.routineExitReview,'delete');assert.equal(f.frames.length,0);
  pending.resolve(false);await remove;f.render().back();assert.equal(f.state.routineExitReview,null);assert.equal(f.state.isRoutineModalOpen,true);assert.equal(f.frames.length,1);f.frames.shift()();assert.equal(f.calls.focus[0].id,'routine-name');assert.equal(f.calls.focus[0].options.preventScroll,true);
});

test('cancelled draft review focus is ignored after a home or session change',()=>{
  for(const exit of ['home','session']){const f=fixture();f.state.routineExitReview='discard';f.render().resumeDraft();if(exit==='home')f.select('home-b');else f.replaceSession();f.frames.shift()();assert.equal(f.calls.focus.length,0);}
});
