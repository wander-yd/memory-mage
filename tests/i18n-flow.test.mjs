import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as config from '../js/rune/config.js';
import { newClient, reduce } from '../js/rune/client.js';
import { createMatch } from '../js/rune/match.js';
import { createBot } from '../js/rune/bot.js';
import { createPractice } from '../js/rune/practice.js';
import { lossAdvice } from '../js/rune/advice.js';
import * as endless from '../js/rune/endless.js';
import { t, setLanguage } from '../js/shared/i18n.js';

// Offline page-controller scenario. The visual layer is a fixture; actual rules, bot, messages and saved-run logic run unchanged.
function pageFixture() {
  let now = 10000, intervals = [], listeners = [], joins = 0, uiRenders = 0;
  const storage = new Map(), elements = new Map();
  const element = id => {
    if (!elements.has(id)) {
      let html = '';
      const el = { id, hidden: id === 'gameMenu', value: '', disabled: false, dataset: {}, handlers: {}, attrs: {'aria-pressed':'true'}, scrollTop:0,
        classList:{toggle(){},add(){},remove(){}}, textContent:'', style:{},
        addEventListener(name,fn){this.handlers[name]=fn},setAttribute(k,v){this.attrs[k]=v},getAttribute(k){return this.attrs[k]},
        focus(){doc.activeElement=this}, querySelectorAll(){return []},querySelector(){return null} };
      Object.defineProperty(el,'innerHTML',{get:()=>html,set:value=>{
        html=value;
        for (const match of html.matchAll(/\bid="([^"]+)"/g)) element(match[1]);
      }});
      elements.set(id,el);
    }
    return elements.get(id);
  };
  const doc={activeElement:null,hidden:false,documentElement:{lang:'en'},querySelector:()=>element('tools'),addEventListener(){}};
  const ui = { render(){uiRenders++}, show(){}, setClock(){},setBadges(){},setScore(){},showConstellation(){},setStill(){},toast(){},hint(){},claimResult(){},setCountdown(){},clearInput(){},setTarget(){},setNetWarning(){} };
  const ctx={ ...config,...endless, console,t,newClient,reduce,createBot,createPractice,lossAdvice,
    createMatch:options=>{joins++;return createMatch(options)},
    Date:{now:()=>now},Math,URLSearchParams,location:{search:'?debug&fakestage',hostname:'localhost'},window:{addEventListener(){}},document:doc,
    createJuice:()=>({lively:()=>false,refresh(){},snap:()=>null,turn(){},burst(){},fly(){},at:()=>[0,0]}),SPARKS:{},$:element,esc:v=>String(v??''),mountLanguageSettings(){},translateElements(){},onLanguageChange:fn=>listeners.push(fn),
    mountFullscreen(){},mountScenePicker(){},mountDevTools(){},mountHud:()=>({setHp(){},setName(){},setRound(){}}),mountRuneUi:()=>ui,
    createBgm:()=>({onChange(){},toggle(){},state:{on:true},setVolume(){}}),createSfx:()=>({onChange(){},toggle(){},state:{on:true},setVolume(){},play(){}}),
    readText:k=>storage.get(k)??null,writeText:(k,v)=>storage.set(k,v),readJson:(k,f)=>storage.has(k)?JSON.parse(storage.get(k)):f,
    writeJson:(k,v)=>storage.set(k,JSON.stringify(v)),removeKey:k=>storage.delete(k),
    setInterval(){},clearInterval(){},setTimeout(){},
    steadyInterval:(ms,fn)=>{intervals.push(fn);return ()=>{intervals=intervals.filter(x=>x!==fn)}},
  };
  setLanguage('en');
  const source=readFileSync(new URL('../js/game/main.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
  vm.runInNewContext(source+';globalThis.api={G,homeScreen,soloScreen,duoScreen,startCampaign,waveScreen,startSolo,startWave,startPractice,setMenu,tickClock,formatLinkDetail};',ctx);
  return {api:ctx.api,storage,element,
    language(lang){setLanguage(lang);doc.documentElement.lang=lang;listeners.forEach(fn=>fn(lang))},
    tick(ms){now+=ms;intervals.forEach(fn=>fn())},
    get joins(){return joins},get renders(){return uiRenders},get html(){return element('view').innerHTML},
  };
}

test('menus and the level on show translate immediately without starting a match', () => {
  const p=pageFixture();
  assert.match(p.html,/Start Campaign/);
  p.language('zh-CN');assert.match(p.html,/开始战役/);
  p.api.soloScreen('free');assert.match(p.element('homeNote').textContent,/通关全部 6 关/,'locked: back home, where it says how to unlock');
  p.language('en');assert.match(p.element('homeNote').textContent,/Clear all 6 levels/);
  p.api.startCampaign(0);assert.match(p.element('lvlText').innerHTML,/How to Play/);
  p.language('zh-CN');assert.match(p.element('lvlText').innerHTML,/怎么玩.*打到 0 血就赢/);
  assert.equal(p.joins,0);
});

test('switching during memory and recall preserves authoritative state, deadlines and input-render count', () => {
  const p=pageFixture();p.api.startCampaign(0);
  p.element('lessonGo').handlers.click();
  const match=p.api.G.match;
  p.tick(100);p.tick(5000); // bot ready, then countdown ends
  assert.equal(match.state.phase,'MEMORIZING');
  for (const lang of ['zh-CN','en']) {
    const state=JSON.stringify(match.state),client=JSON.stringify(p.api.G.client),renders=p.renders,joins=p.joins;
    p.language(lang);
    assert.equal(JSON.stringify(match.state),state);assert.equal(JSON.stringify(p.api.G.client),client);
    assert.equal(p.renders,renders,'does not render/reset rune input');assert.equal(p.joins,joins);
  }
  p.tick(15000);assert.equal(match.state.phase,'RECALLING');
  const state=JSON.stringify(match.state);p.language('zh-CN');assert.equal(JSON.stringify(match.state),state);
});

test('language changes between endless waves do not heal, score, record or start a wave', () => {
  const p=pageFixture(),run=endless.newRun(() => 0.25);
  p.api.waveScreen(run);const state=JSON.stringify(run),saved=JSON.stringify([...p.storage]);
  p.language('zh-CN');assert.match(p.html,/第 1 波/);
  p.language('en');assert.match(p.html,/Wave 1/);
  assert.equal(JSON.stringify(run),state);assert.equal(JSON.stringify([...p.storage]),saved);assert.equal(p.joins,0);
});

test('received disconnect diagnostics render in the local language, with older text accepted', () => {
  const p=pageFixture(),detail={reason:'timeout',seconds:20,hidden:false,hiddenLong:false,peerVis:'visible'};
  assert.match(p.api.formatLinkDetail(detail),/No response for 20s/);
  p.language('zh-CN');assert.match(p.api.formatLinkDetail(detail),/20 秒没有任何回应/);
  assert.equal(p.api.formatLinkDetail('older peer message'),'older peer message');
});

test('opening the menu freezes a single-player match, and closing it carries on with the same time left', () => {
  const p=pageFixture();p.api.startCampaign(0);p.element('lessonGo').handlers.click();
  const match=p.api.G.match;p.tick(100);p.tick(5000);assert.equal(match.state.phase,'MEMORIZING');
  p.tick(5000);p.api.setMenu(true);
  p.tick(60000);p.tick(60000);
  assert.equal(match.state.phase,'MEMORIZING','two minutes in the menu cost nothing');
  p.api.setMenu(false);
  p.tick(9900);assert.equal(match.state.phase,'MEMORIZING');
  p.tick(200);assert.equal(match.state.phase,'RECALLING','15 s of memorizing in total');
});

test('the menu does not freeze an online match', () => {
  const p=pageFixture();p.api.startCampaign(0);p.element('lessonGo').handlers.click();
  const match=p.api.G.match;p.tick(100);p.tick(5000);
  p.api.G.solo=null;p.api.setMenu(true);p.tick(15000);
  assert.equal(match.state.phase,'RECALLING');
});

test('a first visit starts with the practice; skipping it leads to level 1 and is remembered', () => {
  const p=pageFixture();assert.match(p.html,/One-minute practice first/);
  p.element('goCampaign').handlers.click();
  assert.match(p.html,/Remember this word/);
  p.language('zh-CN');assert.match(p.html,/记住这个单词/);
  p.element('practiceReady').handlers.click();assert.match(p.html,/打出来/);
  p.element('practiceSkip').handlers.click();
  assert.match(p.element('lvlText').innerHTML,/怎么玩/);assert.equal(p.api.G.practice,null);
  p.api.homeScreen();assert.doesNotMatch(p.html,/先练习一分钟/);
});

test('home: pointing at a mode describes it, clicking opens it, and a locked one only explains itself', () => {
  const p=pageFixture();
  p.element('goEndless').handlers.pointerenter();
  assert.match(p.element('homeNote').textContent,/How many waves/);
  p.language('zh-CN');assert.match(p.element('homeNote').textContent,/看你能撑过几波/,'the mode on show survives a language change');
  p.language('en');
  p.element('goFree').handlers.click();
  assert.match(p.html,/menu-home/);assert.match(p.element('homeNote').textContent,/Clear all 6 levels/);
  assert.equal(p.element('homeGo').disabled,true);
  p.element('goDuo').handlers.click();assert.match(p.html,/Create Room/);
});

test('home: earlier levels can be chosen once one is cleared', () => {
  const p=pageFixture();assert.equal(p.element('homeLevels').hidden,true);
  p.storage.set('mmage.solo.v1',JSON.stringify({cleared:2,best:{}}));p.api.homeScreen();
  assert.equal(p.element('homeLevels').hidden,false);
  p.element('homeLevels').handlers.click();assert.match(p.html,/class="levels"/);
});

test('campaign: choosing a level shows its opponent, and only open levels can start', () => {
  const p=pageFixture();p.storage.set('mmage.solo.v1',JSON.stringify({cleared:1,best:{0:{hp:72,rounds:4}}}));
  p.api.soloScreen('campaign');
  assert.equal(p.element('lvlName').textContent,'Ice Mage','opens at the next level');
  p.element('lvl0').handlers.click();assert.match(p.element('lvlText').innerHTML,/72 HP left/);
  p.element('lvl4').handlers.click();assert.equal(p.element('lessonGo').disabled,true);assert.doesNotMatch(p.element('lvlText').innerHTML,/seals you/);
  p.element('lvl1').handlers.click();p.language('zh-CN');
  assert.equal(p.element('lvlName').textContent,'冰法师','the chosen level survives a language change');
  p.element('lessonGo').handlers.click();assert.equal(p.api.G.solo.level,1);
});

test('free battle starts with the chosen mage and difficulty', () => {
  const p=pageFixture();p.storage.set('mmage.solo.v1',JSON.stringify({cleared:6,best:{}}));
  p.api.soloScreen('free');
  p.element('pick-star').handlers.click();p.element('diff2').handlers.click();
  assert.equal(p.element('pickName').textContent,'Star Mage');
  p.element('freeGo').handlers.click();
  assert.equal(p.api.G.solo.persona,'star');assert.equal(p.api.G.solo.level,config.FREE_DIFFICULTY[2].level);
});
