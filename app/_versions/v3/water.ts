import { cancelFrame, frame } from "motion";
import type { Light } from "./overlay";

const PIXEL = 2;
const MAX_DROPS = 32;
const DROP_SPACING = 48;
const DROP_LIFE = 3.2;
const SPOT_LIGHT_MAX = 290;

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG = `
precision highp float;
#define MAX_DROPS ${MAX_DROPS}

uniform float uTime;
uniform vec2 uLight;
uniform float uPower;
uniform float uRadius;
uniform float uFalloff;
uniform vec3 uDark;
uniform vec3 uLit;
uniform vec4 uText;
uniform float uPixel;
uniform float uClock;
uniform vec4 uDrops[MAX_DROPS];

// 3D simplex noise (Ashima Arts / Stefan Gustavson, MIT).
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
    i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float water(vec2 p, float t) {
  vec2 warp = vec2(
    snoise(vec3(p * 0.45, t * 0.6)),
    snoise(vec3(p * 0.45 + 17.3, t * 0.6))
  ) * 0.7;
  // Clamp before pow: noise can overshoot 1 slightly on some GPUs, and pow of
  // a negative number is undefined there.
  float r1 = clamp(1.0 - abs(snoise(vec3(p + warp, t))), 0.0, 1.0);
  float r2 = clamp(1.0 - abs(snoise(vec3(p * 1.8 - warp + 4.1, t * 1.4))), 0.0, 1.0);
  return clamp(pow(r1, 7.0) * 0.8 + pow(r2, 12.0) * 0.25, 0.0, 1.0);
}

float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
float bayer8(vec2 a) { return bayer4(0.5 * a) * 0.25 + bayer2(a); }

float wake(vec2 pos, out vec2 grad) {
  float h = 0.0;
  grad = vec2(0.0);
  for (int i = 0; i < MAX_DROPS; i++) {
    vec4 drop = uDrops[i];
    if (drop.w <= 0.0) continue;
    float age = uClock - drop.z;
    vec2 v = pos - drop.xy;
    float dist = length(v) + 0.001;
    float x = dist - age * 190.0;
    float env = exp(-x * x / 8100.0) * exp(-age * 1.1) * drop.w;
    float k = 6.28318 / 110.0;
    h += sin(x * k) * env;
    grad += cos(x * k) * k * env * (v / dist);
  }
  return h;
}

void main() {
  vec2 cell = gl_FragCoord.xy;
  vec2 pos = cell * uPixel;

  vec2 grad;
  float h = wake(pos, grad);
  pos -= grad * 180.0;

  vec2 uv = pos * (1.0 / 460.0);
  float w = water(uv, uTime * 0.18);

  float d = length(cell - uLight) / uRadius;
  float light = exp(-d * d * uFalloff) * uPower;

  vec2 outside = max(max(uText.xy - cell, cell - uText.zw), 0.0);
  float edge = length(outside) * uPixel;
  float textMask = mix(0.55, 1.0, smoothstep(0.0, 64.0, edge));
  light *= textMask;

  float ambient = 0.075;
  float lum = w * (ambient + light * 1.25) + light * 0.06;
  lum += max(h, 0.0) * 0.06 * (0.25 + light) * textMask;
  lum = clamp(lum - 0.025, 0.0, 1.0);

  // Offset threshold so near-black stays empty instead of an even dot grid.
  float on = lum > bayer8(cell) + 1.5 / 64.0 ? 1.0 : 0.0;
  gl_FragColor = vec4(mix(uDark, uLit, on), 1.0);
}
`;

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) ?? "shader compile failed");
  }
  return s;
}

export function startWater(canvas: HTMLCanvasElement, getLight: () => Light) {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false });
  if (!gl) return () => {};

  const vert = compile(gl, gl.VERTEX_SHADER, VERT);
  const frag = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vert);
  gl.attachShader(prog, frag);
  gl.linkProgram(prog);
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const u = (name: string) => gl.getUniformLocation(prog, name);
  const uTime = u("uTime");
  const uLight = u("uLight");
  const uPower = u("uPower");
  const uRadius = u("uRadius");
  const uFalloff = u("uFalloff");
  const uText = u("uText");
  const uClock = u("uClock");
  const uDrops = u("uDrops");
  gl.uniform3fv(u("uDark"), hex("#080808"));
  gl.uniform3fv(u("uLit"), hex("#2c2c2c"));
  gl.uniform1f(u("uPixel"), PIXEL);

  const text = document.querySelector("main");
  const padding = { left: 0, right: 0, top: 0, bottom: 0 };
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const drops = new Float32Array(MAX_DROPS * 4);
  let nextDrop = 0;
  let lastDrop: { x: number; y: number } | null = null;
  let spotPower = 0;
  let onSpot = 0;

  const pointer = { x: window.innerWidth * 0.72, y: window.innerHeight * 0.42, seen: false };
  const flash = { x: pointer.x, y: pointer.y };
  let flashSpeed = 0;
  let flashPower = 0;
  let last = { x: pointer.x, y: pointer.y, t: performance.now() };

  function updateTextRect() {
    if (!text) return;
    const r = text.getBoundingClientRect();
    const x0 = r.left + padding.left;
    const x1 = r.right - padding.right;
    const y0 = window.innerHeight - (r.bottom - padding.bottom);
    const y1 = window.innerHeight - (r.top + padding.top);
    gl!.uniform4f(uText, x0 / PIXEL, y0 / PIXEL, x1 / PIXEL, y1 / PIXEL);
  }

  function measurePadding() {
    if (!text) return;
    const cs = getComputedStyle(text);
    padding.left = parseFloat(cs.paddingLeft);
    padding.right = parseFloat(cs.paddingRight);
    padding.top = parseFloat(cs.paddingTop);
    padding.bottom = parseFloat(cs.paddingBottom);
  }

  function onMove(e: PointerEvent) {
    const now = performance.now();
    if (!pointer.seen) {
      flash.x = e.clientX;
      flash.y = e.clientY;
      last = { x: e.clientX, y: e.clientY, t: now };
    }
    const dt = Math.max(now - last.t, 1) / 1000;
    const v = Math.hypot(e.clientX - last.x, e.clientY - last.y) / dt;
    flashSpeed = Math.max(flashSpeed, Math.min(v, 4000) * 0.6 + flashSpeed * 0.4);
    last = { x: e.clientX, y: e.clientY, t: now };
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.seen = true;
  }

  function onLeave() {
    pointer.seen = false;
  }

  function resize() {
    canvas.width = Math.ceil(window.innerWidth / PIXEL);
    canvas.height = Math.ceil(window.innerHeight / PIXEL);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    measurePadding();
    updateTextRect();
  }

  resize();
  window.addEventListener("pointermove", onMove, { passive: true });
  document.documentElement.addEventListener("pointerleave", onLeave);
  window.addEventListener("resize", resize);
  window.addEventListener("scroll", updateTextRect, { passive: true });

  const start = performance.now();
  let prev = start;

  function render() {
    const now = performance.now();
    const dt = Math.min((now - prev) / 1000, 0.1);
    prev = now;
    const clock = (now - start) / 1000;
    const h = window.innerHeight;
    const spot = getLight();

    const follow = 1 - Math.exp(-dt * 14);
    flash.x += (pointer.x - flash.x) * follow;
    flash.y += (pointer.y - flash.y) * follow;
    flashSpeed *= Math.exp(-dt * 3.5);
    const flashTarget = pointer.seen ? 0.35 + Math.min(flashSpeed / 1800, 1) * 0.65 : 0;
    const flashRate = flashTarget > flashPower ? 10 : 2.5;
    flashPower += (flashTarget - flashPower) * (1 - Math.exp(-dt * flashRate));
    const flashRadius = 170 + Math.min(flashSpeed / 1800, 1) * 120;

    const spotTarget = 0.55 + Math.min(spot.speed / 1800, 1) * 0.45;
    const spotRate = spotTarget > spotPower ? 10 : 2.5;
    spotPower += (spotTarget - spotPower) * (1 - Math.exp(-dt * spotRate));

    onSpot += ((spot.open ? 0 : 1) - onSpot) * (1 - Math.exp(-dt * 8));
    const lightX = lerp(flash.x, spot.x, onSpot);
    const lightY = lerp(flash.y, spot.y, onSpot);
    // Cap radius while forming so the screen-sized closing hole doesn't flood the page.
    const spotRadius = Math.min(Math.max(spot.radius, 1), SPOT_LIGHT_MAX);
    const lightRadius = lerp(flashRadius, spotRadius, onSpot);
    const lightPower = lerp(flashPower, spotPower, onSpot);
    const falloff = lerp(3.0, 1.2, onSpot);

    const source = onSpot > 0.5
      ? { x: spot.x, y: spot.y, speed: spot.speed, active: spot.speed > 1 }
      : { x: flash.x, y: flash.y, speed: flashSpeed, active: pointer.seen };
    if (!reduce && source.active) {
      const gap = lastDrop ? Math.hypot(source.x - lastDrop.x, source.y - lastDrop.y) : Infinity;
      if (gap >= DROP_SPACING) {
        const strength = lastDrop ? 0.12 + Math.min(source.speed / 2200, 1) * 0.5 : 0.12;
        const o = nextDrop * 4;
        drops[o] = source.x;
        drops[o + 1] = h - source.y;
        drops[o + 2] = clock;
        drops[o + 3] = strength;
        nextDrop = (nextDrop + 1) % MAX_DROPS;
        lastDrop = { x: source.x, y: source.y };
      }
    } else {
      lastDrop = null;
    }
    for (let i = 0; i < MAX_DROPS; i++) {
      if (drops[i * 4 + 3] > 0 && clock - drops[i * 4 + 2] > DROP_LIFE) drops[i * 4 + 3] = 0;
    }

    gl!.uniform1f(uClock, clock);
    gl!.uniform4fv(uDrops, drops);
    gl!.uniform1f(uTime, reduce ? 0 : clock % 3600);
    gl!.uniform2f(uLight, lightX / PIXEL, (h - lightY) / PIXEL);
    gl!.uniform1f(uPower, lightPower);
    gl!.uniform1f(uRadius, lightRadius / PIXEL);
    gl!.uniform1f(uFalloff, falloff);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  }
  frame.render(render, true);

  return () => {
    cancelFrame(render);
    window.removeEventListener("resize", resize);
    window.removeEventListener("scroll", updateTextRect);
    window.removeEventListener("pointermove", onMove);
    document.documentElement.removeEventListener("pointerleave", onLeave);
    gl.deleteBuffer(buf);
    gl.deleteProgram(prog);
    gl.deleteShader(vert);
    gl.deleteShader(frag);
  };
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
