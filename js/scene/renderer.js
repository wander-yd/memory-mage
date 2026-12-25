// WebGL layer renderer. Knows nothing about wizards: it draws textured layers with
// depth-based parallax, optional sprite-sheet sampling, and the floor lighting model.

const VS = `attribute vec2 p; varying vec2 uv;
void main(){ uv = p*0.5+0.5; uv.y = 1.0-uv.y; gl_Position = vec4(p,0.,1.); }`;

function fragmentSource(scene) {
  const [W, H] = scene.size;
  const f = (n) => Number(n).toFixed(1);
  const flames = scene.flames.map((fl, i) => `
    { vec2 a = (p0-vec2(${f(fl.at[0])},${f(fl.at[1])}))/vec2(${f(fl.r[0])},${f(fl.r[1])});
      vec2 b = (p0-vec2(${f(fl.glowAt[0])},${f(fl.glowAt[1])}))/vec2(${f(fl.glowR[0])},${f(fl.glowR[1])});
      fl += exp(-dot(a,a)); amb += ${Number(fl.glow).toFixed(2)}*exp(-dot(b,b)); }`).join('');
  const rising = scene.heat ? scene.flames.map((fl) => `
    { vec2 a = (p0-vec2(${f(fl.at[0])},${f(fl.at[1])}))/vec2(${f(fl.r[0])},${f(fl.r[1])});
      heat += exp(-a.x*a.x*1.4) * exp(-pow(max(-a.y,0.0)/2.6,2.0)) * smoothstep(1.3,0.3,a.y); }`).join('') : '';
  return `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 uv;
uniform sampler2D tex, dep, la, lb;
uniform float depthConst, useDep, zoom, alphaMul, time, anim;
uniform vec2 off;
uniform float spr, sprF; uniform vec4 sprRect; uniform vec2 sprGrid;
uniform float bobPx, bobMid;
uniform vec4 flapBox; uniform float flapPx;
uniform float isStage, wBaked, wLive, wShield, lightMul, floorTop; uniform vec2 lpos; uniform vec3 lcol;
uniform float burst; uniform vec2 burstAt;
uniform vec2 shiftPx, pivot; uniform float scl, flip, whiten;
uniform float addMode; uniform vec3 tint;
uniform float flick, heatK, fogAmt, fogDep; uniform vec3 fogCol;
uniform float mSat, rimK, rimPx, shadeK; uniform vec2 rimDir, artSize; uniform vec3 rimCol;
const vec2 SIZE = vec2(${f(W)}, ${f(H)});
uniform float margU;
vec4 sampleAt(vec2 p){                        // layer colour at scene position p (sprite cell or full layer)
  if(spr > 0.5){
    vec2 u = (p-sprRect.xy)/sprRect.zw;
    if(u.x < 0.0 || u.x > 1.0 || u.y < 0.0 || u.y > 1.0) return vec4(0.0);
    float fi = mod(sprF, sprGrid.x*sprGrid.y);
    return texture2D(tex, vec2((mod(fi, sprGrid.x)+u.x)/sprGrid.x, (floor(fi/sprGrid.x)+u.y)/sprGrid.y));
  }
  vec2 q = (p+margU)/(SIZE+2.0*margU);         // layer image space: layers may extend past the view by margU px
  if(q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return vec4(0.0);
  return texture2D(tex, q);
}
void main(){
  vec2 s = (uv-0.5)/zoom+0.5;
  float d = mix(depthConst, texture2D(dep, s).r, useDep);
  vec2 ps = (s + off*d)*SIZE;                 // scene position being drawn
  vec2 p0 = pivot + (ps - shiftPx - pivot)/scl; // undo this layer's move / scale / mirror
  if(flip > 0.5){ p0.x = 2.0*pivot.x - p0.x; }
  if(bobPx > 0.0 && p0.y < bobMid){ p0.y -= bobPx; }
  if(flapPx != 0.0 && p0.x > flapBox.x && p0.y > flapBox.y && p0.x < flapBox.z && p0.y < flapBox.w){ p0.x += flapPx; }
  float heat = 0.0;
  if(anim > 0.5){${rising}
    p0.x += heat*heatK*(sin(time*8.0+p0.y*0.23)*1.6 + sin(time*13.0+p0.y*0.51)*0.7);
    p0.y += heat*heatK*sin(time*5.7+p0.x*0.29)*1.1;
  }
  vec2 lq = p0/SIZE;                          // view space (baked light maps)
  float fl = 0.0; float amb = 0.0;
  if(isStage > 0.5 && anim > 0.5){${flames}
    p0.x += fl*sin(time*11.0+p0.y*0.21)*1.8;
    p0.y += fl*(sin(time*7.3+p0.x*0.3)*1.3-0.6*sin(time*4.1));
  }
  vec4 c = sampleAt(p0);
  if(rimK > 0.0 && c.a > 0.5){                 // mages: same light as the scene — darker, less colourful, warm edge toward the fire
    float y = dot(c.rgb, vec3(0.3,0.59,0.11));
    float glow = smoothstep(0.82, 0.98, max(c.r, max(c.g, c.b))/max(c.a,0.01));   // self-lit bits (staff gem) keep their colour
    c.rgb = mix(mix(vec3(y), c.rgb, mSat)*tint, c.rgb, glow*0.7);
    if(spr > 0.5){                               // side facing the light is brighter, far side darker — one step per art pixel
      vec2 u = (floor((p0-sprRect.xy)/sprRect.zw*artSize)+0.5)/artSize;
      float t = clamp(dot(u-0.5, rimDir)*1.4+0.5, 0.0, 1.0);
      c.rgb *= mix(1.0-shadeK, 1.0, t);
    }
    vec4 n1 = sampleAt(p0 + rimDir*rimPx), n2 = sampleAt(p0 + rimDir*rimPx*2.0);
    float dark = step(dot(c.rgb/max(c.a,0.01), vec3(0.3,0.59,0.11)), 0.13);                   // this pixel is outline
    float n1line = n1.a*step(dot(n1.rgb/max(n1.a,0.01), vec3(0.3,0.59,0.11)), 0.13);          // next one toward the fire is outline
    float edge = mix(max(1.0-n1.a, n1line*(1.0-n2.a)), 0.3*(1.0-n1.a), dark);              // light the first coloured pixel facing the fire
    c.rgb += rimCol*c.a*rimK*(1.0+0.3*flick)*edge;
  } else { c.rgb *= tint; }                    // plain colour cast
  c.rgb = mix(c.rgb, vec3(c.a), whiten);
  float fk = ${scene.heat ? 'flick' : 'sin(time*9.1)*0.6 + sin(time*14.7+1.3)*0.4'};
  c.rgb *= 1.0 + fk*(0.10*fl + 0.045*amb);
  if(isStage > 0.5){
    float sc = clamp((lpos.y-285.0)/259.0, 0.25, 1.6);
    vec2 dd = p0 - lpos; dd.x /= 230.0*sc; dd.y /= (dd.y < 0.0 ? 55.0 : 150.0)*sc;
    float g = exp(-0.5*dot(dd,dd)) * smoothstep(floorTop, floorTop+30.0, p0.y);
    c.rgb += texture2D(la, lq).rgb*wBaked + texture2D(lb, lq).rgb*wShield + c.rgb*lcol*g*wLive*lightMul;
  }
  vec2 bd = (ps-burstAt)/(70.0+110.0*(1.0-burst)); float bg = burst*exp(-dot(bd,bd));
  float fo = fogAmt * mix(1.0, pow(1.0-clamp(d,0.0,1.0), 1.3), fogDep);   // depth-mapped layers: far rows get more fog
  if(addMode > 0.5){ c.rgb *= 1.0 - 0.6*fo; } else { c.rgb = mix(c.rgb, fogCol*c.a, fo); }
  if(addMode > 0.5){ c.a = 0.0; }             // additive layer: black background adds nothing
  gl_FragColor = c*alphaMul + vec4(vec3(1.0,0.72,0.30)*bg*1.3 + vec3(1.0,0.95,0.8)*bg*bg, 0.0);
}`;
}

const UNIFORMS = ['tex', 'dep', 'la', 'lb', 'depthConst', 'useDep', 'zoom', 'alphaMul', 'time', 'anim', 'off',
  'spr', 'sprF', 'sprRect', 'sprGrid', 'bobPx', 'bobMid', 'flapBox', 'flapPx', 'isStage', 'wBaked', 'wLive', 'wShield', 'lightMul',
  'floorTop', 'lpos', 'lcol', 'burst', 'burstAt', 'shiftPx', 'pivot', 'scl', 'flip', 'whiten', 'margU', 'addMode', 'tint', 'flick', 'heatK', 'fogAmt', 'fogDep', 'fogCol', 'mSat', 'rimK', 'rimPx', 'rimDir', 'rimCol', 'shadeK', 'artSize'];

export function createRenderer(canvas, scene) {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const [W, H] = scene.size;
  const compile = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fragmentSource(scene)));
  gl.linkProgram(prog); gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {}; UNIFORMS.forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
  gl.uniform1i(U.tex, 0); gl.uniform1i(U.dep, 1); gl.uniform1i(U.la, 2); gl.uniform1i(U.lb, 3);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

  function textureFrom(source, nearest) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    const filter = nearest ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    t.w = source.width; t.h = source.height;
    return t;
  }
  function loadTexture(url, nearest = false) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(textureFrom(img, nearest));
      img.onerror = () => reject(new Error(url.length > 80 ? 'image' : url));
      img.src = url;
    });
  }
  const bind = (unit, tex) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); };

  /** frame = { off:[x,y] px, time, anim } ; calls = array of draw descriptions (see scene/main.js). */
  function render(frame, calls) {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(U.off, frame.off[0] / W, frame.off[1] / H);
    gl.uniform1f(U.time, frame.time); gl.uniform1f(U.anim, frame.anim ? 1 : 0);
    gl.uniform1f(U.flick, frame.flick || 0); gl.uniform1f(U.heatK, frame.heatK ?? 1);
    gl.uniform3f(U.fogCol, ...(scene.fog ? scene.fog.color : [0, 0, 0]));
    for (const c of calls) {
      bind(0, c.tex); bind(1, c.dep || c.tex);
      gl.uniform1f(U.useDep, c.dep ? 1 : 0);
      gl.uniform1f(U.depthConst, c.depth || 0);
      gl.uniform1f(U.zoom, c.fixed ? 1 : scene.zoom);
      gl.uniform1f(U.alphaMul, c.alpha == null ? 1 : c.alpha);
      gl.uniform2f(U.shiftPx, c.shift ? c.shift[0] : 0, c.shift ? c.shift[1] : 0);
      gl.uniform2f(U.pivot, c.pivot ? c.pivot[0] : 0, c.pivot ? c.pivot[1] : 0);
      gl.uniform1f(U.margU, c.sprite ? 0 : (c.margin || 0)); gl.uniform1f(U.addMode, c.add ? 1 : 0); gl.uniform3f(U.tint, ...(c.tint || [1, 1, 1]));
      const lk = c.look; gl.uniform1f(U.rimK, lk ? lk.rim : 0);
      if (lk) { gl.uniform1f(U.mSat, lk.sat); gl.uniform1f(U.rimPx, lk.px || (c.sprite && c.tex.w ? c.sprite.rect[2] / (c.tex.w / c.sprite.cols) * (lk.artPx || 1) : 4)); gl.uniform2f(U.rimDir, ...lk.dir); gl.uniform3f(U.rimCol, ...lk.rimColor); gl.uniform1f(U.shadeK, lk.shade || 0);
        if (c.sprite && c.tex.w) gl.uniform2f(U.artSize, c.tex.w / c.sprite.cols, c.tex.h / c.sprite.rows); }
      gl.uniform1f(U.fogAmt, c.fog || 0); gl.uniform1f(U.fogDep, c.dep && c.fog ? 1 : 0);
      gl.uniform1f(U.scl, c.scale || 1); gl.uniform1f(U.flip, c.flip ? 1 : 0); gl.uniform1f(U.whiten, c.whiten || 0);
      gl.uniform1f(U.bobPx, c.bob ? c.bob.px : 0); gl.uniform1f(U.bobMid, c.bob ? c.bob.mid : 0);
      gl.uniform4fv(U.flapBox, c.flap ? c.flap.box : [0, 0, 0, 0]); gl.uniform1f(U.flapPx, c.flap ? c.flap.px : 0);
      gl.uniform1f(U.spr, c.sprite ? 1 : 0);
      if (c.sprite) {
        gl.uniform4f(U.sprRect, ...c.sprite.rect);
        gl.uniform2f(U.sprGrid, c.sprite.cols, c.sprite.rows);
        gl.uniform1f(U.sprF, c.sprite.frame);
      }
      gl.uniform1f(U.isStage, c.light ? 1 : 0);
      if (c.light) {
        bind(2, c.light.fireTex); bind(3, c.light.shieldTex);
        gl.uniform1f(U.wBaked, c.light.baked); gl.uniform1f(U.wLive, c.light.live);
        gl.uniform1f(U.wShield, c.light.shield); gl.uniform1f(U.lightMul, c.light.mul);
        gl.uniform2f(U.lpos, ...c.light.at); gl.uniform3f(U.lcol, ...c.light.color);
        gl.uniform1f(U.floorTop, c.light.floorTop);
      }
      gl.uniform1f(U.burst, c.burst ? c.burst.amount : 0);
      if (c.burst) gl.uniform2f(U.burstAt, ...c.burst.at);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
  return { loadTexture, render };
}
