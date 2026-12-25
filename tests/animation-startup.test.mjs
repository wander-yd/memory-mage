import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { motionOffset, stepMotion } from '../js/shared/motion.js';

function harness(page) {
  let clock = 0, release;
  const loading = new Promise(resolve => { release = resolve; });
  const frames = [], queue = [], elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { value: '0', hidden: false, innerHTML: '', handlers: {}, attrs: {},
      classList: { add(){}, toggle(){} }, setAttribute(k,v){ this.attrs[k]=v; }, getAttribute(k){ return this.attrs[k]; },
      appendChild(){}, addEventListener(k,f){ this.handlers[k]=f; }, querySelector(){ return element(id+'child'); }, querySelectorAll(){ return []; },
      getContext(){ return { clearRect(){}, save(){}, restore(){} }; } });
    return elements.get(id);
  };
  const scene = { size:[1000,600], zoom:1, layers:[], lights:{fireColor:[1,1,1],fireFrom:[0,0],fireTo:[1,1]}, projectile:{pivot:[0,0]}, mages:[{},{}] };
  const context = {
    console, Math, performance:{now:()=>clock}, window:{matchMedia:()=>({matches:true})},
    document:{createElement:()=>element('created')}, requestAnimationFrame:f=>queue.push(f), setTimeout(){},
    createRenderer:()=>({render:f=>frames.push({anim:f.anim,off:[...f.off]})}),
    loadSceneData:async()=>({scene,actor:{clips:{idle:{},cast:{fps:8}}}}),
    loadSceneTextures:()=>loading, mountScenePicker(){}, mountFullscreen(){},
    loadCustomClip:()=>null, clearCustomClip(){}, motionOffset, stepMotion, motion:{manual:70,auto:38}, saveMotion(){},
    flickVal:()=>0, fx:{}, sceneFx:{}, saveFx(){}, clearFx(){}, saveFps(){}, clearFps(){},currentSceneId:()=> 'terrace',
    mageLook(){}, torchCalls(){}, layerCall(){}, spriteOf(){}, loopFrame(){}, pointerTarget:()=>[1,1],
    $:element, clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),lerp:(a,b,t)=>a+(b-a)*t,sstep:()=>0,esc:v=>v,ease:v=>v,wait:async()=>{},
    mountHud:()=>({setHp(){},setName(){},setRound(){}}),
    mountRuneUi:()=>({render(){},show(){},setClock(){},setBadges(){}}), generateBoard:()=>({runes:[]}),
    createSfx:()=>({play(){},onChange(){},toggle(){},setVolume(){},state:{tuned:[]},tune:{get:()=>({}),isChanged:()=>false,set(){},reset(){},resetAll(){},exportText:()=>'{}'}}), SOUNDS:{}, SFX_GROUPS:[], TUNE_RANGE:{},
  };
  const source=readFileSync(new URL(page==='duel'?'../js/game/stage.js':'../js/scene/main.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace('export async function createBattleStage','async function createBattleStage');
  const ctx=vm.createContext(context);
  const result=vm.runInContext(source+(page==='duel'?';createBattleStage':''),ctx);
  const ready=page==='duel'?result({stage:element('stage'),canvas:element('gl'),overlay:element('overlay')}):null;
  return {element,frames,release,ready,
    async loaded(){ release({}); for(let i=0;i<30;i++)await Promise.resolve(); if(ready)return ready; },
    tick(t){clock=t;assert.ok(queue.length,'render loop started');queue.shift()(t);},
    point(t){clock=t;element('stage').handlers.pointermove({});},
  };
}

test('Duel starts animated, idles automatically, resumes manual movement and returns smoothly',async()=>{
  const h=harness('duel'); const api=await h.loaded();
  h.tick(100);assert.equal(h.frames.at(-1).anim,true,'startup plays even with system reduced-motion preference');
  h.tick(1901);assert.notEqual(h.frames.at(-1).off[0],0,'idle sway runs without pointer input');
  h.point(2000);let prev=h.frames.at(-1).off[0];h.tick(2016);
  assert.ok(Math.abs(h.frames.at(-1).off[0]-(prev+(70-prev)*.06))<1e-9);
  for(let t=2032;t<3792;t+=16)h.tick(t);
  prev=h.frames.at(-1).off[0];h.tick(3801);
  const autoTarget=Math.sin(3801/1700)*.9*38;
  assert.ok(Math.abs(h.frames.at(-1).off[0]-(prev+(autoTarget-prev)*.06))<1e-9);
  api.setAnim(false);h.tick(3817);assert.equal(h.frames.at(-1).anim,false);
  api.setAnim(true);h.tick(3833);assert.equal(h.frames.at(-1).anim,true);
});

test('Duel camera follows the pointer while the rune board is up, without automatic sway',async()=>{
  const h=harness('duel'); const api=await h.loaded();
  const off=()=>h.frames.at(-1).off;
  api.setCalm(true);
  for(let t=1000;t<4000;t+=16)h.tick(t);
  assert.ok(Math.abs(off()[0])<0.5&&Math.abs(off()[1])<0.5,'no sway before the pointer moves');
  h.point(4000);for(let t=4016;t<5800;t+=16)h.tick(t);
  assert.ok(Math.abs(off()[0]-70)<0.5&&Math.abs(off()[1]-28)<0.5,'follows the pointer by the full amount');
  for(let t=5800;t<9000;t+=16)h.tick(t);
  assert.ok(Math.abs(off()[0]-70)<0.5&&Math.abs(off()[1]-28)<0.5,'a resting pointer holds the view: no sway');
  api.setCalm(false);for(let t=9000;t<10000;t+=16)h.tick(t);
  assert.ok(Math.abs(off()[0])<40,'idle sway returns after the round');
});

test('Preview loads with animation and sway enabled',async()=>{
  const h=harness('preview');await h.loaded();h.tick(1901);
  assert.equal(h.frames.at(-1).anim,true);assert.notEqual(h.frames.at(-1).off[0],0);
  assert.equal(h.element('animBtn').attrs['aria-pressed'],'true');
});

test('Preview retains animation and sway choices made before textures finish loading',async()=>{
  const h=harness('preview');
  h.element('animBtn').handlers.click();h.element('sway').handlers.click();
  await h.loaded();h.tick(1901);
  assert.equal(h.frames.at(-1).anim,false);assert.equal(h.frames.at(-1).off[0],0);
  assert.equal(h.element('animBtn').attrs['aria-pressed'],'false');
  h.element('animBtn').handlers.click();h.tick(1917);assert.equal(h.frames.at(-1).anim,true);
});

test('Duel applies the current menu switch after an asynchronous stage load',async()=>{
  for(const turnOff of [false,true]){
    let release;
    const pending=new Promise(resolve=>{release=resolve;});
    const elements=new Map(), applied=[];
    const el=id=>{
      if(!elements.has(id))elements.set(id,{hidden:id==='gameMenu',handlers:{},attrs:{'aria-pressed':'true'},textContent:'',querySelectorAll:()=>[],querySelector:()=>null,
        classList:{toggle(){}},addEventListener(k,f){this.handlers[k]=f},setAttribute(k,v){this.attrs[k]=v},getAttribute(k){return this.attrs[k]},focus(){}});
      return elements.get(id);
    };
    const source=readFileSync(new URL('../js/game/main.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
    vm.runInNewContext(source,{
      mountLanguageSettings(){},translateElements(){},onLanguageChange(){},t:k=>k,
      createJuice:()=>({lively:()=>false,refresh(){},snap:()=>null,turn(){},burst(){},fly(){},at:()=>[0,0]}),SPARKS:{},$:el,esc:v=>v,createBattleStage:()=>pending,mountFullscreen(){},mountScenePicker(){},mountDevTools(){},
      mountHud:()=>({setHp(){},setName(){},setRound(){}}),
      mountRuneUi:()=>({hint(){},setScore(){},show(){},render(){},setBadges(){},showConstellation(){},setClock(){},setStill(){},toast(){},claimResult(){},setCountdown(){},clearInput(){},setNetWarning(){}}),
      newClient:()=>({phase:'WAITING',combat:null,board:null}),reduce:(c)=>({client:c,events:[]}),createMatch(){},
      createBgm:()=>({onChange(){},toggle(){},setVolume(){},setOn(){},state:{on:true}}),createSfx:()=>({onChange(){},toggle(){},setVolume(){},setOn(){},play(){},state:{on:true}}),hostRoom(){},joinRoom(){},normalizeCode:v=>v,withHeartbeat:v=>v,makeClock(){},steadyInterval:()=>()=>{},SUDDEN_DEATH:{round:15,winCount:13,idleSeconds:10},
      VITALS:{startHp:100,maxHp:100},TIMING:{},PERSONAS:{},CAMPAIGN:[],FREE_DIFFICULTY:[],createBot(){},readText: () => null, readJson:(k,f)=>f,writeJson(){},removeKey(){},ENDLESS:{healBetween:25,bossEvery:5,playerHp:100,score:{bossMultiplier:2}},waveSkill(){},foeHpFor:()=>60,isBossWave:()=>false,newRun(){},scoreClaim(){},scoreDamage(){},scoreMiss(){},clearWave(){},cleanRecords:()=>({best:null,recent:[]}),addRun(){},cleanSave:()=>null,saveOf(){},
      URLSearchParams,location:{search:'',hostname:'example.com'},window:{addEventListener(){}},
      document:{querySelector:()=>el('tools'),addEventListener(){}},
      clearInterval(){},setInterval(){},setTimeout(){},console,
    });
    if(turnOff)el('animBtn').handlers.click();
    release({setAnim:v=>applied.push(v),setCalm(){}});
    for(let i=0;i<10;i++)await Promise.resolve();
    assert.deepEqual(applied,[!turnOff]);
    assert.equal(el('animBtn').attrs['aria-pressed'],String(!turnOff));
  }
});

