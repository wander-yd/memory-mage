import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {GRID, WRONG_LOCK_MS} from '../js/rune/config.js';
import {allCoordinates, generateBoard} from '../js/rune/board.js';
import {makeConstellation,createProgress,FIELD,MIN_GAP} from '../js/rune/constellation.js';
import {t,setLanguage} from '../js/shared/i18n.js';

function fixture() {
  const nodes=new Map(),listeners=[],keys={},claims=[];
  const node=key=>{
    if (!nodes.has(key)) nodes.set(key,{hidden:false,dataset:{},attrs:{},handlers:{},textContent:'',innerHTML:'',
      style:{setProperty(){}},classList:{toggle(){},add(){},remove(){}},parentElement:{classList:{toggle(){}}},
      querySelector:s=>node(key+s),querySelectorAll:()=>[],append(el){nodes.set('cell:'+el.dataset.c,el)},
      addEventListener(k,fn){this.handlers[k]=fn},setAttribute(k,v){this.attrs[k]=v},replaceChildren(){},
      insertAdjacentHTML(){},setPointerCapture(){},createSVGPoint(){return {x:0,y:0,matrixTransform(){return this}}},getScreenCTM(){return {inverse(){return {}}}},
    });
    return nodes.get(key);
  };
  const root=node('root');root.querySelector=s=>node(s);
  function el(html) {
    const coord=/data-c="([^"]+)"/.exec(html)?.[1];
    const e=node(coord?'cell:'+coord:'toast');if(coord)e.dataset.c=coord;
    return e;
  }
  const source=readFileSync(new URL('../js/rune/ui.js',import.meta.url),'utf8')
    .replace(/^import .*;\n/gm,'').replace(/^export /gm,'')
    .replace(/const el = .*;\n/, 'const el = makeElement;\n');
  const ctx={GRID,WRONG_LOCK_MS,allCoordinates,makeConstellation,createProgress,FIELD,MIN_GAP,t,
    makeElement:el,onLanguageChange:fn=>listeners.push(fn),translateElements(){},Math,Date,
    setInterval(){},setTimeout(){},clearTimeout(){},document:{addEventListener:(k,fn)=>keys[k]=fn}};
  vm.runInNewContext(source+';globalThis.mount=mountRuneUi;',ctx);
  const api=ctx.mount(root,{canAct:()=>true,onType:(coord,answer)=>claims.push({coord,answer}),onConstellationDone(){}});
  return {api,node,claims,
    language(lang){setLanguage(lang);listeners.forEach(fn=>fn(lang))},
    select(coord){node('.cells').handlers.pointermove({target:{closest:()=>node('cell:'+coord)}})},
    type(key){keys.keydown({key,preventDefault(){}})},
  };
}

test('actual rune input retains selection and partially typed answer across language changes',()=>{
  setLanguage('en');const f=fixture();
  f.api.render({phase:'RECALLING',board:{runes:[{id:'r1',coordinate:'A1',type:'word',claimedBy:null}]}});
  f.select('A1');f.type('s');assert.equal(f.node('cell:A1.txt').textContent,'S');
  f.language('zh-CN');assert.equal(f.node('cell:A1.txt').textContent,'S');
  assert.match(f.node('cell:A1').attrs['aria-label'],/单词符文/);
  f.type('u');assert.equal(f.node('cell:A1.txt').textContent,'SU');
  f.language('en');f.type('n');assert.equal(f.claims.at(-1).answer,'SUN');
  assert.match(f.node('cell:A1').attrs['aria-label'],/Word rune/);
});

test('a partly solved constellation updates instructions without resetting stars',()=>{
  setLanguage('en');const f=fixture(),challenge={id:'one',stars:4,seed:77};
  f.api.showConstellation(challenge);
  const stars=makeConstellation(4,77),svg=f.node('.constellationsvg');
  svg.onpointerdown({clientX:stars[0].x,clientY:stars[0].y,pointerId:1});
  assert.match(f.node('.constellation.ct').textContent,/\(1 \/ 4\)/);
  f.language('zh-CN');assert.match(f.node('.constellation.ct').textContent,/（1 \/ 4）/);
  svg.onpointerdown({clientX:stars[1].x,clientY:stars[1].y,pointerId:1});
  assert.match(f.node('.constellation.ct').textContent,/（2 \/ 4）/);
});

test('changing language leaves generated rune content identical',()=>{
  setLanguage('en');const en=generateBoard(412,4);
  setLanguage('zh-CN');assert.deepEqual(generateBoard(412,4),en);
});
