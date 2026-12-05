import assert from 'node:assert/strict';
import {test} from 'node:test';
import {existsSync} from 'node:fs';
import {chmod,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const launcher=fileURLToPath(new URL('./neurolinx-kiosk.sh',import.meta.url));
const bash=process.platform==='win32'
  ? ['C:/Program Files/Git/bin/bash.exe','C:/Program Files/Git/usr/bin/bash.exe'].find(existsSync)
  : ['/bin/bash','/usr/bin/bash'].find(existsSync);
const posix=value=>value.replaceAll('\\','/').replace(/^([A-Za-z]):/,(_,drive)=>'/'+drive.toLowerCase());
const bashOptions={skip:!bash&&'A local Bash is required; no packages are installed by this test.'};

async function fixture(run){
  const directory=await mkdtemp(path.join(tmpdir(),'neuro-kiosk fixture-'));
  const bin=path.join(directory,'bin'),home=path.join(directory,'home');await mkdir(bin);await mkdir(home);
  const capture=path.join(directory,'browser-args'),network=path.join(directory,'network-args'),sleep=path.join(directory,'sleeps');
  const commands={
    id:'printf "%s\\n" "${KIOSK_TEST_UID:-1000}"',
    pgrep:'[ "${KIOSK_TEST_LABWC:-1}" = 1 ]',
    curl:'printf "%s\\n" "$*" >> "$KIOSK_TEST_NETWORK"; exit "${KIOSK_TEST_NETWORK_EXIT:-0}"',
    sleep:'printf "sleep\\n" >> "$KIOSK_TEST_SLEEPS"',
    chromium:'printf "%s\\0" "$@" > "$KIOSK_TEST_CAPTURE"',
  };
  for(const [name,body] of Object.entries(commands)){const target=path.join(bin,name);await writeFile(target,'#!/bin/sh\n'+body+'\n');await chmod(target,0o700);}
  const environment={...process.env,KIOSK_TEST_HOME:posix(home),KIOSK_TEST_BIN:posix(bin),KIOSK_TEST_CAPTURE:posix(capture),KIOSK_TEST_NETWORK:posix(network),KIOSK_TEST_SLEEPS:posix(sleep),XDG_CONFIG_HOME:'',XDG_DATA_HOME:'',XDG_SESSION_TYPE:'wayland',WAYLAND_DISPLAY:'wayland-0',DISPLAY:'',KIOSK_TEST_UID:'1000',KIOSK_TEST_LABWC:'1',KIOSK_TEST_NETWORK_EXIT:'0'};
  const start=(args=[],changes={})=>spawnSync(bash,['-c','export HOME="$KIOSK_TEST_HOME"; export PATH="$KIOSK_TEST_BIN:$PATH"; exec bash "$@"','kiosk-test',posix(launcher),...args],{env:{...environment,...changes},encoding:'utf8',timeout:5000});
  const args=async()=>existsSync(capture)?(await readFile(capture,'utf8')).split('\0').filter(Boolean):[];
  try{await run({start,args,directory,home,capture,network,sleep});}finally{
    assert.ok(path.resolve(directory).startsWith(path.resolve(tmpdir())+path.sep));
    assert.ok(path.basename(directory).startsWith('neuro-kiosk fixture-'));
    await rm(directory,{recursive:true,force:true});
  }
}

test('launcher has valid Bash syntax and Unix line endings',bashOptions,async()=>{
  assert.equal(spawnSync(bash,['-n',posix(launcher)],{encoding:'utf8'}).status,0);
  assert.equal((await readFile(launcher,'utf8')).includes('\r'),false);
});

test('check inspects an active labwc session without creating a profile or probing a network',bashOptions,()=>fixture(async f=>{
  const result=f.start(['--check']);assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/Desktop: wayland/);
  assert.equal(existsSync(f.network),false);assert.equal(existsSync(f.capture),false);assert.equal(existsSync(path.join(f.home,'.local')),false);
}));

test('Wayland launch keeps a private persistent profile and passes only the intended browser flags and public URL',bashOptions,()=>fixture(async f=>{
  const result=f.start();assert.equal(result.status,0,result.stderr);
  const profile=path.join(f.home,'.local/share/neurolinx-kiosk/chromium');assert.equal(existsSync(profile),true);
  assert.deepEqual(await f.args(),['--ozone-platform=wayland','--enable-wayland-ime','--kiosk','--no-first-run','--user-data-dir='+posix(profile),'https://neurolinx.in/neuro-series/?kiosk=1']);
  await writeFile(path.join(profile,'session-fixture'),'retain');assert.equal(f.start().status,0);assert.equal(await readFile(path.join(profile,'session-fixture'),'utf8'),'retain');
}));

test('X11 selection and the explicit windowed setup mode keep the same isolated profile',bashOptions,()=>fixture(async f=>{
  const result=f.start(['--windowed'],{XDG_SESSION_TYPE:'x11',DISPLAY:':0',WAYLAND_DISPLAY:''});assert.equal(result.status,0,result.stderr);
  const args=await f.args();assert.equal(args[0],'--ozone-platform=x11');assert.ok(args.includes('--start-maximized'));assert.ok(!args.includes('--kiosk'));assert.ok(!args.includes('--enable-wayland-ime'));assert.ok(args.some(value=>value.endsWith('/neurolinx-kiosk/chromium')));
}));

test('a missing session type is inferred from the existing Wayland display, while console and non-labwc sessions are rejected',bashOptions,()=>fixture(async f=>{
  assert.equal(f.start(['--check'],{XDG_SESSION_TYPE:''}).status,0);
  for(const changes of [{XDG_SESSION_TYPE:'tty',WAYLAND_DISPLAY:'',DISPLAY:''},{KIOSK_TEST_LABWC:'0'},{WAYLAND_DISPLAY:''}]){
    const result=f.start([],changes);assert.equal(result.status,1);assert.match(result.stderr,/desktop|labwc/);
  }
  assert.equal(existsSync(f.network),false);assert.equal(existsSync(f.capture),false);
}));

test('root and unknown options fail before any network/browser work',bashOptions,()=>fixture(async f=>{
  const root=f.start([],{KIOSK_TEST_UID:'0'});assert.equal(root.status,1);assert.match(root.stderr,/without sudo/);
  assert.equal(f.start(['--no-sandbox']).status,2);assert.equal(f.start(['--check','extra']).status,2);assert.equal(existsSync(f.network),false);assert.equal(existsSync(f.capture),false);
}));

test('offline startup is bounded to six verified HTTPS checks then still opens a recoverable browser',bashOptions,()=>fixture(async f=>{
  const result=f.start([],{KIOSK_TEST_NETWORK_EXIT:'7'});assert.equal(result.status,0,result.stderr);assert.match(result.stderr,/manual reload/);
  const calls=(await readFile(f.network,'utf8')).trim().split('\n');assert.equal(calls.length,6);assert.ok(calls.every(value=>value.includes('--proto =https')&&value.includes('--connect-timeout 2 --max-time 3')));assert.equal((await readFile(f.sleep,'utf8')).trim().split('\n').length,5);assert.ok((await f.args()).includes('--kiosk'));
}));

test('the maintenance marker suppresses automatic browser startup but allows explicit windowed maintenance',bashOptions,()=>fixture(async f=>{
  const config=path.join(f.home,'.config/neurolinx-kiosk');await mkdir(config,{recursive:true});await writeFile(path.join(config,'disabled'),'');
  const result=f.start();assert.equal(result.status,0);assert.match(result.stdout,/disabled for maintenance/);assert.equal(existsSync(f.network),false);assert.equal(existsSync(f.capture),false);
  assert.equal(f.start(['--windowed']).status,0);assert.ok((await f.args()).includes('--start-maximized'));
}));

test('custom XDG paths are reported and their maintenance marker is the one used at startup',bashOptions,()=>fixture(async f=>{
  const config=path.join(f.directory,'custom-config'),data=path.join(f.directory,'custom-data'),environment={XDG_CONFIG_HOME:posix(config),XDG_DATA_HOME:posix(data)};
  const check=f.start(['--check'],environment);assert.equal(check.status,0);assert.ok(check.stdout.includes(posix(path.join(config,'neurolinx-kiosk/disabled'))));assert.ok(check.stdout.includes(posix(path.join(data,'neurolinx-kiosk/chromium'))));
  const marker=path.join(config,'neurolinx-kiosk/disabled');await mkdir(path.dirname(marker),{recursive:true});await writeFile(marker,'');
  const result=f.start([],environment);assert.equal(result.status,0);assert.match(result.stdout,/disabled for maintenance/);assert.equal(existsSync(f.network),false);assert.equal(existsSync(f.capture),false);
}));
