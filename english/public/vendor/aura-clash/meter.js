// Aura Clash UI · <aura-meter> · MIT · https://github.com/finktheartist/aura-clash-ui
// Built from src/ by tools/build.mjs. Edit src/, not this file.
var _e=`#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`,Rt=`#version 300 es
precision highp float;

uniform vec2 uRes;
uniform float uTime;
uniform float uDpr;
uniform float uDark;     // 0.0 = warm paper light, 1.0 = midnight dojo dark
uniform int uMode;       // 0=flameBar, 1=spectralRing, 2=kiAura, 3=beamClash, 4=sealVortex, 5=burstFlare
uniform vec4 uBox;       // cx, cy, hw, hh (CSS px, y-down)
uniform float uRad;      // corner radius (CSS px)
uniform float uLit;      // global visibility 0..1
uniform float uLevel;    // intensity / progress 0..3
uniform float uHeight;   // flame/aura reach (CSS px)
uniform float uSpeed;    // animation speed multiplier
uniform float uParam1;   // mode-specific
uniform float uParam2;   // mode-specific
uniform float uParam3;   // mode-specific
uniform vec3 uOuter;
uniform vec3 uMid;
uniform vec3 uCore;
uniform vec3 uRim;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outBloom;

// --- Clean isotropic 2D Simplex Noise ---
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439,
                     -0.577350269189626, 0.024390243902439);
  vec2 i  = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

const mat2 ROT = mat2(0.80, 0.60, -0.60, 0.80);

// Smooth 2-octave painterly noise (sculptural anime silhouettes, ZERO pixel grit!)
float fbm2(vec2 p) {
  float f = 0.64 * (snoise(p) * 0.5 + 0.5);
  p = ROT * p * 2.02 + vec2(11.3, 7.1);
  f += 0.36 * (snoise(p) * 0.5 + 0.5);
  return f;
}

// 3-octave fluid noise for internal flow & beam plasma
float fbm3(vec2 p) {
  float f = 0.56 * (snoise(p) * 0.5 + 0.5);
  p = ROT * p * 2.04 + vec2(17.3, 9.2);
  f += 0.29 * (snoise(p) * 0.5 + 0.5);
  p = ROT * p * 2.08 + vec2(5.7, 13.4);
  f += 0.15 * (snoise(p) * 0.5 + 0.5);
  return f;
}

float ridged2(vec2 p) {
  float n1 = 1.0 - abs(snoise(p));
  p = ROT * p * 2.05 + vec2(6.1, 14.3);
  float n2 = 1.0 - abs(snoise(p));
  return 0.68 * n1 * n1 + 0.32 * n2 * n2;
}

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Fast 2D Voronoi cellular F1 distance (drives Stylized-Sword-Aura & Godot-style cel flame erosion)
float voronoiF1(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      vec2 r = g + o - f;
      md = min(md, dot(r, r));
    }
  }
  return sqrt(md);
}

float sdRR(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

// Unified cel-fire compositing shader language across ALL 12 controls!):
// Razor-sharp 3-band stepped cel tiers + deep shadow-tip curl + bold dark-ink calligraphic outline
// on BOTH Warm Paper and Midnight Dojo + selective optical outer halo strictly outside the ink contour.
vec4 shadeSakuga(float field, float temp, float distFromCore, float glowReach) {
  float aa = 0.032;
  float body = smoothstep(-aa, aa, field);

  // Crisp calligraphic anime dark-ink contour tracing every flame tongue on BOTH Paper & Dark!
  float inkW = mix(0.115, 0.095, uDark);
  float innerBody = smoothstep(inkW - aa, inkW + aa, field);
  vec3 cInk   = mix(uRim * 0.72, uRim * 0.34, uDark);
  vec3 cDeep  = mix(uOuter * 0.62, mix(uRim * 0.85, uOuter * 0.72, 0.5), uDark);
  vec3 cOuter = mix(uOuter * 0.94, uOuter * 1.12, uDark);
  vec3 cHot   = mix(uCore, vec3(1.0, 0.996, 0.98), 0.86);

  // Razor-sharp stepped anime luminance ladder (shadow curl -> primary -> neon mid -> white-hot heart!)
  float bandPri  = smoothstep(0.14, 0.19, temp);
  float bandMid  = smoothstep(0.38, 0.43, temp);
  float bandCore = smoothstep(0.66, 0.71, temp);
  float bandHot  = smoothstep(0.84, 0.88, temp);

  vec3 col = mix(cDeep, cOuter, bandPri);
  col = mix(col, uMid, bandMid);
  col = mix(col, uCore, bandCore);
  col = mix(col, cHot, bandHot);
  col = mix(cInk, col, innerBody);

  // Selective luminous optical bloom strictly behind the crisp dark-ink silhouette
  float outside = max(0.0, -field);
  float haloFall = exp(-outside * mix(6.8, 3.6, uDark)) * (1.0 - smoothstep(0.0, glowReach, distFromCore));
  float haloA = (1.0 - body) * haloFall * mix(0.16, 0.48, uDark);
  vec3 haloCol = mix(uOuter, uMid, 0.52);

  float a = clamp(body + haloA * (1.0 - body), 0.0, 1.0);
  vec3 rgb = (col * body + haloCol * haloA * (1.0 - body)) / max(a, 0.0001);
  return vec4(rgb, a);
}

// =========================================================================
// MODE 0: SCULPTED CALLIGRAPHIC SAKUGA FIRE ON SUPER METER & TOAST
// Escalates dramatically from calm LV.1 edge lick -> LV.2 billowing plumes
// -> LV.3 MAX OVERDRIVE (double-layer overdrive aura shroud, side plasma
// jets, vertical ki wind-streaks, incandescent reactor core, detached wisps).
// =========================================================================
vec4 modeFlameBar(vec2 px, vec2 sizeCss) {
  vec2 rel = px - uBox.xy;
  float d = sdRR(rel, uBox.zw, uRad);
  float dOut = max(0.0, d);

  // Smooth boundary safety margin so flames NEVER crop at the canvas edge
  float mFade = smoothstep(0.0, 38.0, px.x) * smoothstep(sizeCss.x, sizeCss.x - 38.0, px.x)
              * smoothstep(0.0, 48.0, px.y) * smoothstep(sizeCss.y, sizeCss.y - 28.0, px.y);

  // Escalation kicks into overdrive EARLY \u2014 starting right at the 2nd notch (LV.2)!
  float od2 = smoothstep(1.35, 2.05, uLevel); // 0 at LV.1, 1.0 at LV.2+
  float od3 = smoothstep(2.25, 3.00, uLevel); // ramps into ULTRA GOD MODE at LV.3!
  float od  = clamp(od2 * 0.52 + od3 * 0.68, 0.0, 1.2);

  float xLeft = uBox.x - uBox.z;
  float xHot = uParam1;
  float sideReachPad = 24.0 + od2 * 44.0 + od3 * 64.0;
  float xMask = smoothstep(xLeft - sideReachPad, xLeft + 2.0, px.x)
              * smoothstep(xHot + sideReachPad, xHot - 4.0, px.x);
  if (xMask < 0.002) return vec4(0.0);

  float above = max(0.0, -rel.y - uBox.w);
  float below = max(0.0, rel.y - uBox.w);
  float topFace = smoothstep(uBox.w * 0.45, -uBox.w * 0.55, rel.y);
  float t = uTime * uSpeed;

  // Fluid S-curve curl warp: strictly capped so flames stay razor-graphic \u2014 ZERO woodgrain marbling!
  float hotDist = abs(px.x - xHot);
  float hotBoost = exp(-(hotDist * hotDist) / (1050.0 + uLevel * 380.0)) * (0.45 + 0.25 * uParam3);
  float wind = uParam2 * (0.26 + 0.24 * hotBoost);

  float xNorm = clamp(rel.x / max(uBox.z, 1.0), -1.6, 1.6);
  float fanOut = (od2 * 0.10 + od3 * 0.14) * xNorm * above;

  float curlAmp = min(22.0 + 4.0 * od3, 9.0 + above * 0.16);
  float curlX = snoise(vec2(px.x * 0.016, px.y * 0.011 + t * 1.75)) * curlAmp;
  float curlY = snoise(vec2(px.x * 0.017 + 13.7, px.y * 0.012 + t * 1.55)) * min(9.0, 4.5 + above * 0.05);
  vec2 q = vec2(px.x + curlX - above * wind - fanOut, px.y + curlY);

  // Sculptural rolling flame billows (2-octave smooth noise -> sweeping anime tongues!)
  float macroBillow = fbm2(vec2(q.x * 0.013 - t * 0.48, t * 0.85));
  float lickShape   = fbm2(vec2(q.x * 0.031, q.y * 0.014 + t * 2.35));
  float sharpTip    = pow(clamp(fbm2(vec2(q.x * 0.045 + 4.2, q.y * 0.019 + t * 3.0)), 0.0, 1.0), 1.45);

  float fullBarMix = smoothstep(0.85, 1.55, uLevel);
  float leadFocus = mix(exp(-pow(max(0.0, xHot - px.x) / 105.0, 1.5)), 1.0, fullBarMix);
  float edgeTaper = smoothstep(xLeft - (16.0 * od2 + 34.0 * od3), xLeft + 18.0, px.x)
                  * smoothstep(xHot + 16.0 + (22.0 * od2 + 44.0 * od3), xHot - 12.0, px.x);
  float arch = 1.0 - (0.14 * od2 + 0.16 * od3) * clamp(xNorm * xNorm, 0.0, 1.3);

  // Furious reactor throb at LV.2 -> LV.3 ULTRA!
  float pulse = 1.0 + od2 * (0.08 * sin(t * 14.0)) + od3 * (0.15 * sin(t * 19.0) + 0.09 * sin(t * 31.0));

  float localH = uHeight * arch * (0.40 + 0.74 * macroBillow) * (0.50 + 0.90 * lickShape)
               * (1.0 + hotBoost) * pulse * (0.36 + 0.64 * edgeTaper) * (0.30 + 0.70 * leadFocus);

  // MASSIVE blazing wing-jets blasting horizontally & diagonally outward off BOTH rounded caps!
  float capSide = smoothstep(uBox.z - 16.0, uBox.z + 10.0, abs(rel.x));
  float capBand = exp(-pow((rel.y + 4.0 * od3) / (26.0 + 18.0 * od3), 2.0));
  float jetStream = fbm2(vec2(abs(rel.x) * 0.030 - t * (3.6 + 2.2 * od3), rel.y * 0.055 + sign(rel.x) * 4.3));
  float jetTip    = fbm2(vec2(abs(rel.x) * 0.052 - t * 5.2, rel.y * 0.085));
  float capJet = capSide * capBand * ((28.0 + 26.0 * jetStream) * od2 + (46.0 + 44.0 * jetStream * (0.6 + 0.6 * jetTip)) * od3) * pulse;

  // Under-bar blazing flames hugging & licking violently around the underside at LV.2 -> LV.3!
  float underNoise = fbm2(vec2(q.x * 0.044, q.y * 0.035 - t * 3.2));
  float rimBot = (2.6 + uLevel * 1.4 + od2 * 8.0 * underNoise + od3 * 16.0 * underNoise)
               * smoothstep(uBox.w + 8.0 + od2 * 14.0 + od3 * 22.0, -uBox.w * 0.2, rel.y);
  float flameReach = max(rimBot, max(capJet, localH * topFace));

  float rawField = (flameReach - dOut) / max(flameReach, 1.0);
  float tipCarve = smoothstep(0.16, 0.92, above / max(uHeight, 1.0));
  // Voronoi crescent anime flame erosion (matches fire!)
  float vorBar = voronoiF1(vec2(q.x * 0.025, (q.y + t * (82.0 + 48.0 * od)) * 0.021));
  float vorCarve = ((1.0 - vorBar) - 0.52) * (0.42 + 0.38 * tipCarve);
  float field = rawField + ((sharpTip - 0.38) * 0.32 + vorCarve) * max(topFace, capSide * od2);

  // Detached calligraphic teardrop flame droplets flying high out of the inferno
  vec2 dq = vec2(q.x * 0.040, (q.y + t * (62.0 + 45.0 * od)) * 0.025);
  float dropN = snoise(dq);
  float dropZone = (1.0 - smoothstep(uHeight * 0.44, uHeight * 1.65, above))
                 * smoothstep(10.0, 26.0, above) * edgeTaper * topFace;
  if (dropZone > 0.02) {
    float dropField = (dropN - (0.65 - 0.08 * od)) * 3.9;
    field = max(field, mix(-2.0, dropField, dropZone));
  }

  // Internal temperature: white-hot ionized reactor core -> electric neon mid -> saturated primary -> shadow curl tips!
  float contact = exp(-dOut / (8.0 + uLevel * 3.0 + od3 * 8.0)) * (0.44 + 0.56 * topFace + 0.30 * od);
  float innerFlow = fbm2(vec2(q.x * 0.036, q.y * 0.017 + t * 2.9));
  float temp = clamp(field * 0.52 + contact * (0.58 + 0.22 * od) + (innerFlow - 0.46) * 0.28, 0.0, 1.0);

  vec4 res = shadeSakuga(field, temp, dOut, uHeight * (1.35 + 0.45 * od));

  // --- OVERDRIVE VERTICAL KI SPIRES (STARTS AT LV.2, GOES NUCLEAR AT LV.3 ULTRA!) ---
  if (od > 0.02) {
    float sx = (rel.x - fanOut * 0.55) * 0.035 + sin(above * 0.028 + t * 5.8) * 0.24;
    float s1 = pow(clamp(1.0 - abs(snoise(vec2(sx, (px.y + t * (145.0 + 75.0 * od3)) * 0.0042))), 0.0, 1.0), 2.2);
    float s2 = pow(clamp(1.0 - abs(snoise(vec2(sx * 1.95 + 8.7, (px.y + t * (215.0 + 95.0 * od3)) * 0.0062))), 0.0, 1.0), 2.5);
    float spires = max(s1, s2 * 0.88);

    float spireMaxH = uHeight * (1.30 + 0.42 * od3) * arch * (0.52 + 0.68 * s1) * pulse;
    float hMask = smoothstep(spireMaxH, 6.0, above) * smoothstep(2.0, 16.0, above)
                * smoothstep(uBox.z + 32.0 + 36.0 * od3, uBox.z * 0.45, abs(rel.x)) * topFace;

    float spireBody = smoothstep(0.24, 0.50, spires * (0.50 + 0.98 * hMask)) * hMask;
    float spireCore = smoothstep(0.52, 0.76, spires * (0.58 + 0.98 * hMask)) * hMask;
    // Element-reactive overdrive spires (Arcane violet / Thunder cyan-gold / Solar crimson-gold!)
    vec3 spireLow = mix(uOuter, uOuter * 1.18, uDark);
    vec3 spireMid = mix(uMid, mix(uMid, uCore, 0.35), uDark);
    vec3 spireCol = mix(spireLow, spireMid, smoothstep(0.20, 0.56, spires));
    vec3 hotTip   = mix(uCore, vec3(1.0, 0.99, 0.96), 0.55 + od3 * 0.30);
    spireCol = mix(spireCol, hotTip, spireCore * mix(0.75, 1.0, uDark));

    float backGlow = exp(-dOut / (38.0 + 22.0 * od3 + 18.0 * uDark)) * smoothstep(uBox.w + 20.0, -uBox.w, rel.y)
                   * edgeTaper * od * mix(0.28, 0.52, uDark);
    float spireA = clamp(spireBody * mix(0.84, 0.92, uDark) * clamp(od * 1.1, 0.0, 1.0) + backGlow, 0.0, 1.0);
    vec3 backCol = mix(uMid, spireCol, clamp(spireBody * 1.5, 0.0, 1.0));

    float outA = clamp(res.a + spireA * (1.0 - res.a), 0.0, 1.0);
    res.rgb = (res.rgb * res.a + backCol * spireA * (1.0 - res.a)) / max(outA, 0.0001);
    res.a = outA;
  }

  // Rising glowing ember streaks (dense blazing storm from LV.2 -> LV.3!)
  vec2 spGrid = vec2(px.x / (22.0 - 7.0 * clamp(od, 0.0, 1.0)), (px.y + t * (58.0 + 62.0 * od)) / 26.0);
  vec2 si = floor(spGrid), sf = fract(spGrid) - 0.5;
  float sh = hash21(si + vec2(3.1, 7.7));
  if (sh > (0.85 - 0.14 * clamp(od, 0.0, 1.0))) {
    vec2 dp = sf - (vec2(hash21(si + 1.3), hash21(si + 9.1)) - 0.5) * 0.45;
    dp.x += dp.y * (0.20 - 0.14 * clamp(od, 0.0, 1.0));
    float sd = length(vec2(dp.x * 3.2, dp.y * 0.9));
    float sLife = smoothstep(uHeight * (2.0 + 0.6 * od), 8.0, above) * smoothstep(3.0, 14.0, above) * edgeTaper;
    float sp = (1.0 - smoothstep(0.05, 0.15, sd)) * sLife;
    res.rgb = mix(res.rgb, mix(uCore, vec3(1.0), 0.85), sp);
    res.a = max(res.a, sp * 0.98);
  }

  float outsidePill = smoothstep(-1.5, 1.0, d);
  res.a *= outsidePill * xMask * mFade;
  return res;
}

// =========================================================================
// MODE 1: SLEEK SPECTRAL GHOST-FLAME PERIMETER (CHECKBOX OVERDRIVE)
// =========================================================================
vec4 modeSpectralRing(vec2 px, vec2 sizeCss) {
  vec2 rel = px - uBox.xy;
  float d = sdRR(rel, uBox.zw, uRad);
  float dOut = max(0.0, d);
  float mFade = smoothstep(0.0, 12.0, px.x) * smoothstep(sizeCss.x, sizeCss.x - 12.0, px.x)
              * smoothstep(0.0, 14.0, px.y) * smoothstep(sizeCss.y, sizeCss.y - 10.0, px.y);

  float t = uTime * uSpeed;
  float above = max(0.0, -rel.y - uBox.w);
  float topBias = smoothstep(uBox.w * 0.45, -uBox.w * 0.85, rel.y);

  // Smooth calligraphic sway for ghost-flame crest (zero speckled noise!)
  float swayX = snoise(vec2(rel.x * 0.032, rel.y * 0.025 + t * 1.7)) * (7.0 + above * 0.32);
  vec2 q = vec2(rel.x + swayX, rel.y);

  float crestWave = fbm2(vec2(q.x * 0.052, q.y * 0.030 + t * 2.1));
  float centerTaper = exp(-(rel.x * rel.x) / (uBox.z * uBox.z * 1.35));
  float topReach = uHeight * (0.42 + 0.82 * centerTaper) * (0.55 + 0.75 * crestWave);

  // Crisp glowing aura rim hugging all 4 sides, licking slightly upward on sides, clean bottom!
  float rimWob = fbm2(vec2(q.x * 0.06 + q.y * 0.05, t * 2.3));
  float rimWidth = (3.8 + 3.4 * rimWob) * (0.62 + 0.48 * topBias);

  float onSide = smoothstep(uBox.z - 4.0, uBox.z + 2.0, abs(rel.x)) * smoothstep(uBox.w * 0.55, -uBox.w * 0.4, rel.y);
  float sideLick = fbm2(vec2(sign(rel.x) * 2.5, (rel.y + t * 40.0) * 0.055));
  float sideReach = onSide * (4.5 + 8.5 * sideLick);

  float topZone = smoothstep(uBox.z + 10.0, uBox.z * 0.3, abs(rel.x)) * smoothstep(4.0, -uBox.w * 0.5, rel.y);
  float reach = max(rimWidth, max(sideReach, topReach * topZone));

  float field = (reach - dOut) / max(reach, 1.0);
  // Smooth sharp tip pinch on top ghost tongue
  float tipPinch = fbm2(vec2(q.x * 0.068 + 3.1, q.y * 0.036 + t * 2.6));
  field += (tipPinch - 0.46) * (0.24 + 0.28 * smoothstep(4.0, uHeight, above));

  // Clean detached soul teardrop rising cleanly off the crest
  float wispZone = smoothstep(uHeight * 1.75, uHeight * 0.55, above)
                 * smoothstep(10.0, 22.0, above)
                 * smoothstep(uBox.z + 8.0, 0.0, abs(rel.x));
  float wn = snoise(vec2(q.x * 0.068, (q.y + t * 48.0) * 0.048));
  field = max(field, (wn - 0.68) * 3.8 * wispZone - (1.0 - wispZone) * 2.0);

  float contact = exp(-dOut / 5.5);
  float temp = clamp(field * 0.72 + contact * 0.56 + (crestWave - 0.45) * 0.24, 0.0, 1.0);

  vec4 res = shadeSakuga(field, temp, dOut, uHeight * 1.4);
  res.a *= smoothstep(-1.4, 1.0, d) * mFade;
  return res;
}

// =========================================================================
// MODE 2: VERTICAL KI POWER-CHARGE SHROUD (TEXT INPUT & ACTIVE TAB)
// =========================================================================
vec4 modeKiAura(vec2 px, vec2 sizeCss) {
  vec2 rel = px - uBox.xy;
  float d = sdRR(rel, uBox.zw, uRad);
  float dOut = max(0.0, d);
  float mFade = smoothstep(0.0, 14.0, px.x) * smoothstep(sizeCss.x, sizeCss.x - 14.0, px.x)
              * smoothstep(0.0, 18.0, px.y) * smoothstep(sizeCss.y, sizeCss.y - 10.0, px.y);

  float t = uTime * uSpeed;
  float above = max(0.0, -rel.y - uBox.w);
  float topBias = smoothstep(uBox.w * 0.45, -uBox.w * 0.85, rel.y);

  // Smooth calligraphic upward-sweeping ki curtains (arched naturally, ZERO flat top ceiling!)
  float sway = snoise(vec2(rel.x * 0.022, rel.y * 0.014 + t * 1.8)) * (8.0 + above * 0.24);
  vec2 q = vec2(rel.x + sway, rel.y);

  // Natural hero arch: taller irregular pillars across the width, gracefully tapering toward corners
  float xNorm = clamp(rel.x / max(uBox.z + 8.0, 1.0), -1.0, 1.0);
  float arch = 0.52 + 0.48 * (1.0 - xNorm * xNorm * 0.68);
  float pillars = fbm2(vec2(q.x * 0.036, q.y * 0.013 + t * 2.2));
  float streaks = fbm2(vec2(q.x * 0.062 + 7.1, q.y * 0.016 + t * 2.9));

  float topReach = uHeight * arch * (0.42 + 0.88 * pillars) * (0.65 + 0.55 * streaks) * topBias;
  float rimReach = (3.4 + 3.0 * pillars) * (1.0 - smoothstep(-uBox.w * 0.4, uBox.w + 8.0, rel.y));
  float reach = max(rimReach, topReach);

  // Voronoi crescent cel flame carving (matches Tabs & Command Input!)
  float vorKi = voronoiF1(vec2(q.x * 0.032, (q.y + t * 78.0) * 0.024));
  float field = (reach - dOut) / max(reach, 1.0)
              + ((streaks - 0.48) * 0.26 + ((1.0 - vorKi) - 0.52) * 0.44) * topBias;
  float contact = exp(-dOut / 6.0);
  float temp = clamp(field * 0.54 + contact * 0.62 + (streaks - 0.48) * 0.24, 0.0, 1.0);

  vec4 res = shadeSakuga(field, temp, dOut, uHeight * 1.4);

  // Floating ink-rimmed 4-point anime diamond mana sparks rising off the cel ki shroud!
  vec2 spK = vec2(q.x / 26.0, (-rel.y - t * 48.0) / 28.0);
  vec2 ki = floor(spK), kf = fract(spK) - 0.5;
  if (hash21(ki + vec2(5.1, 8.7)) > 0.78) {
    vec2 dp = kf - (hash22(ki + 2.7) - 0.5) * 0.44;
    float dDia = abs(dp.x) * 2.1 + abs(dp.y) * 1.15;
    float sZone = smoothstep(6.0, 22.0, above) * (1.0 - smoothstep(uHeight * 1.0, uHeight * 1.65, above))
                * (1.0 - smoothstep(uBox.z * 0.82, uBox.z * 1.18, abs(rel.x)));
    if (sZone > 0.02) {
      float diaOut = (1.0 - smoothstep(0.14, 0.19, dDia)) * sZone;
      float diaIn  = (1.0 - smoothstep(0.07, 0.11, dDia)) * sZone;
      vec3 cInkK = mix(uRim * 0.72, uRim * 0.34, uDark);
      vec3 dCol = mix(cInkK, mix(uMid, vec3(1.0), 0.72), diaIn);
      res.rgb = mix(res.rgb, dCol, diaOut);
      res.a = clamp(res.a + diaOut * (1.0 - res.a), 0.0, 1.0);
    }
  }

  res.a *= smoothstep(-1.2, 1.1, d) * mFade;
  return res;
}

// =========================================================================
// MODE 3: REAL-TIME DUAL ENERGY BEAM CLASH (SLIDER)
// =========================================================================
// =========================================================================
// MODE 3: REAL-TIME DUAL ENERGY BEAM CLASH (CONCEPT A \xB7 SLIDER)
// Left = Electric Cyan-Blue beam flowing RIGHTWARD
// Right = Blazing Solar Crimson-Gold beam flowing LEFTWARD
// uLevel: 0.0 (Deadlock) -> 1.0 (Overpowering) -> 2.0 (Beam Break Finish!)
// uParam1: clash X (CSS px), uParam2: push (-1..1), uParam3: surge (0..1.6)
// =========================================================================
vec4 modeBeamClash(vec2 px, vec2 sizeCss) {
  float cx = uParam1;
  float cy = uBox.y;
  float x0 = uBox.x - uBox.z;
  float x1 = uBox.x + uBox.z;
  float push = clamp(uParam2, -1.0, 1.0);
  float surge = clamp(uParam3, 0.0, 1.6);
  float ovp = smoothstep(0.18, 0.95, uLevel); // 0->1 overpowering
  float brk = smoothstep(1.15, 2.00, uLevel); // 0->1 BEAM BREAK FINISH!
  float t = uTime * uSpeed;

  // Generous self-contained feather so beams & explosions NEVER crop on canvas edges
  float mFade = smoothstep(0.0, 44.0, px.x) * smoothstep(sizeCss.x, sizeCss.x - 44.0, px.x)
              * smoothstep(0.0, 38.0, px.y) * smoothstep(sizeCss.y, sizeCss.y - 38.0, px.y);

  float dy = px.y - cy;
  float ady = abs(dy);
  float dx = px.x - cx;

  // Parabolic bow-shock curve bending violently away from the overpowering beam
  float bowOffset = (dy * dy) * (-0.011 * push * (1.0 + 0.5 * ovp) + 0.002 * sin(t * 16.0));
  float seamDx = dx - bowOffset;
  float nearCore = exp(-(seamDx * seamDx) / (1550.0 + 900.0 * ovp));
  float pulse = 1.0 + ovp * 0.07 * sin(t * 18.0) + brk * (0.14 * sin(t * 25.0) + 0.08 * sin(t * 39.0));

  float cyanWin = smoothstep(0.05, 0.45, push);
  float redWin  = smoothstep(-0.05, -0.45, push);

  // When BEAM BREAK hits at right cap (cyanWin) or left cap (redWin), super-beam blasts PAST the rail!
  float blastReachR = 118.0 * brk * cyanWin;
  float blastReachL = 118.0 * brk * redWin;

  // --- LEFT BEAM: Electric Cyan-Blue flowing RIGHTWARD (tapered aerodynamic anime spear tips!) ---
  float tipLx = x0 - 44.0;
  float uTipL = clamp((px.x - tipLx) / 92.0, 0.0, 1.0);
  float pointL = pow(uTipL, 0.72); // smooth pointed spear cone from 0px tip to full beam body!
  float uBlastR = clamp((x1 + blastReachR - px.x) / max(42.0, blastReachR * 0.92), 0.0, 1.0);
  float pointBlastR = mix(1.0, pow(uBlastR, 0.72), brk * cyanWin);
  float endTaperL = pointL * pointBlastR;

  float leftActive = smoothstep(tipLx - 2.0, tipLx + 4.0, px.x)
                   * mix(1.0 - smoothstep(-5.0, 10.0, seamDx), 1.0 - smoothstep(x1 + blastReachR - 4.0, x1 + blastReachR + 4.0, px.x), brk * cyanWin);
  float nL1 = fbm2(vec2(px.x * 0.022 - t * (6.2 + 3.8 * ovp + 2.8 * brk), dy * 0.055));
  float nL2 = fbm2(vec2(px.x * 0.042 - t * (9.5 + 4.5 * brk), dy * 0.088 + (nL1 - 0.5) * 0.85));
  float baseL = (11.5 + 3.5 * surge + 6.8 * ovp * cyanWin + 12.0 * brk * cyanWin + 6.5 * nearCore * (1.0 - brk * 0.5)) * pulse;
  float halfHL = baseL * (0.76 + 0.44 * nL1) * endTaperL;
  halfHL += exp(-pow(max(0.0, -seamDx) / 34.0, 1.5)) * (8.0 + 8.0 * surge + 6.0 * ovp) * nL2 * (1.0 - brk * 0.5) * endTaperL;
  // Crisp contained cap flare where the beam blows out the endcap!
  float capFlareR = exp(-pow((px.x - x1) / 36.0, 2.0)) * exp(-ady / 44.0) * brk * cyanWin * (18.0 + 12.0 * nL2) * pointBlastR;
  halfHL += capFlareR;
  float safeHL = max(halfHL, 0.35);
  float fieldL = (halfHL - ady) / safeHL + (nL2 - 0.48) * (0.22 + 0.10 * ovp) * smoothstep(0.08, 0.45, endTaperL);
  // Keep pointed spear tips razor-clean with crisp outline
  float tipCleanL = smoothstep(0.02, 0.12, endTaperL);
  float maskL = smoothstep(-0.05, 0.05, fieldL) * leftActive * tipCleanL;
  float coreL = smoothstep(0.30, 0.70, fieldL + (1.0 - ady / max(safeHL * 0.58, 0.35)) * 0.48) * leftActive * tipCleanL;
  float hotL  = smoothstep(0.66, 0.90, fieldL + exp(-ady / (4.4 + 3.6 * brk * cyanWin)) * 0.62) * leftActive * tipCleanL;

  vec3 colL = mix(vec3(0.08, 0.34, 0.98), vec3(0.14, 0.88, 1.0), smoothstep(0.16, 0.52, fieldL + nL1 * 0.22));
  // At BEAM BREAK, add incandescent golden-white energy edge inside the cyan energy blast!
  colL = mix(colL, vec3(1.0, 0.86, 0.32), brk * cyanWin * smoothstep(x1 - 22.0, x1 + 48.0, px.x) * (1.0 - coreL) * 0.55);
  colL = mix(colL, vec3(0.78, 0.98, 1.0), coreL);
  colL = mix(colL, vec3(1.0, 1.0, 1.0), hotL);
  colL = mix(colL, vec3(0.05, 0.10, 0.34), maskL * (1.0 - smoothstep(0.03, 0.13, fieldL)) * mix(0.62, 0.34, uDark));
  float haloL = (1.0 - maskL) * exp(-max(0.0, -fieldL) * mix(5.4, 3.2, uDark)) * exp(-ady / 54.0) * leftActive * endTaperL * mix(0.24 + 0.12 * brk, 0.64, uDark);

  // --- RIGHT BEAM: Blazing Solar Crimson-Gold flowing LEFTWARD (tapered aerodynamic anime spear tips!) ---
  float tipRx = x1 + 44.0;
  float uTipR = clamp((tipRx - px.x) / 92.0, 0.0, 1.0);
  float pointR = pow(uTipR, 0.72);
  float uBlastL = clamp((px.x - (x0 - blastReachL)) / max(42.0, blastReachL * 0.92), 0.0, 1.0);
  float pointBlastL = mix(1.0, pow(uBlastL, 0.72), brk * redWin);
  float endTaperR = pointR * pointBlastL;

  float rightActive = (1.0 - smoothstep(tipRx - 4.0, tipRx + 2.0, px.x))
                    * mix(smoothstep(-10.0, 5.0, seamDx), smoothstep(x0 - blastReachL - 4.0, x0 - blastReachL + 4.0, px.x), brk * redWin);
  // Suppress losing beam completely during opponent's BEAM BREAK
  leftActive  *= (1.0 - brk * redWin);
  rightActive *= (1.0 - brk * cyanWin);

  float nR1 = fbm2(vec2(px.x * 0.022 + t * (6.2 + 3.8 * ovp + 2.8 * brk), dy * 0.055 + 7.3));
  float nR2 = fbm2(vec2(px.x * 0.042 + t * (9.5 + 4.5 * brk), dy * 0.088 + (nR1 - 0.5) * 0.85));
  float baseR = (11.5 + 3.5 * surge + 6.8 * ovp * redWin + 12.0 * brk * redWin + 6.5 * nearCore * (1.0 - brk * 0.5)) * pulse;
  float halfHR = baseR * (0.76 + 0.44 * nR1) * endTaperR;
  halfHR += exp(-pow(max(0.0, seamDx) / 34.0, 1.5)) * (8.0 + 8.0 * surge + 6.0 * ovp) * nR2 * (1.0 - brk * 0.5) * endTaperR;
  float capFlareL = exp(-pow((px.x - x0) / 36.0, 2.0)) * exp(-ady / 44.0) * brk * redWin * (18.0 + 12.0 * nR2) * pointBlastL;
  halfHR += capFlareL;
  float safeHR = max(halfHR, 0.35);
  float fieldR = (halfHR - ady) / safeHR + (nR2 - 0.48) * (0.22 + 0.10 * ovp) * smoothstep(0.08, 0.45, endTaperR);
  float tipCleanR = smoothstep(0.02, 0.12, endTaperR);
  float maskR = smoothstep(-0.05, 0.05, fieldR) * rightActive * tipCleanR;
  float coreR = smoothstep(0.30, 0.70, fieldR + (1.0 - ady / max(safeHR * 0.58, 0.35)) * 0.48) * rightActive * tipCleanR;
  float hotR  = smoothstep(0.66, 0.90, fieldR + exp(-ady / (4.4 + 3.6 * brk * redWin)) * 0.62) * rightActive * tipCleanR;

  vec3 colR = mix(vec3(0.92, 0.09, 0.32), vec3(1.0, 0.70, 0.12), smoothstep(0.16, 0.52, fieldR + nR1 * 0.22));
  colR = mix(colR, vec3(1.0, 0.95, 0.58), coreR);
  colR = mix(colR, vec3(1.0, 0.995, 0.96), hotR);
  colR = mix(colR, vec3(0.30, 0.04, 0.12), maskR * (1.0 - smoothstep(0.03, 0.13, fieldR)) * mix(0.62, 0.34, uDark));
  float haloR = (1.0 - maskR) * exp(-max(0.0, -fieldR) * mix(5.4, 3.2, uDark)) * exp(-ady / 54.0) * rightActive * endTaperR * mix(0.24 + 0.12 * brk, 0.64, uDark);

  // --- CLASH CORE REACTOR ORB / SHATTERED CAP EXPLOSION CORE ---
  float orbX = mix(cx, cyanWin > 0.5 ? x1 + 2.0 : x0 - 2.0, brk);
  vec2 cRel = px - vec2(orbX, cy);
  float r = length(cRel);
  float ang = atan(cRel.y, cRel.x);
  float spikes = ridged2(vec2(cos(ang) * 2.2 + t * 2.6, sin(ang) * 2.2 - t * 2.2));
  float clashR = (18.0 + 5.5 * surge + 7.5 * ovp + 18.0 * brk) * (0.78 + 0.46 * spikes) * pulse;
  float coreField = (clashR - r) / max(clashR, 1.0);
  float coreBody = smoothstep(-0.05, 0.05, coreField);
  float coreWhite = smoothstep(0.24, 0.60, coreField);
  float sideMix = smoothstep(-6.0, 6.0, seamDx);
  vec3 clashCyan = vec3(0.18, 0.86, 1.0);
  vec3 clashGold = vec3(1.0, 0.62, 0.14);
  vec3 sphereEdge = mix(mix(clashCyan, clashGold, sideMix), cyanWin > 0.5 ? vec3(1.0, 0.78, 0.22) : vec3(1.0, 0.34, 0.18), brk);
  vec3 sphereCol = mix(sphereEdge, vec3(1.0, 0.995, 0.95), coreWhite);
  sphereCol = mix(sphereCol, mix(vec3(0.07, 0.16, 0.45), vec3(0.36, 0.05, 0.18), sideMix),
                  coreBody * (1.0 - smoothstep(0.04, 0.14, coreField)) * mix(0.44, 0.08, uDark));
  float sphereHalo = (1.0 - coreBody) * exp(-max(0.0, -coreField) * mix(4.8, 2.8, uDark)) * exp(-r / 68.0) * mix(0.32 + 0.16 * brk, 0.74, uDark);

  float aL = clamp(maskL + haloL, 0.0, 1.0);
  vec3 rgbL = (colL * maskL + vec3(0.16, 0.72, 1.0) * haloL) / max(aL, 0.0001);
  float aR = clamp(maskR + haloR, 0.0, 1.0);
  vec3 rgbR = (colR * maskR + vec3(1.0, 0.48, 0.16) * haloR) / max(aR, 0.0001);

  float wL = aL * (1.0 - sideMix * 0.5 * (1.0 - brk));
  float wR = aR * (0.5 + sideMix * 0.5);
  float beamA = clamp(aL + aR * (1.0 - aL * 0.6), 0.0, 1.0);
  vec3 beamRgb = (rgbL * wL + rgbR * wR) / max(wL + wR, 0.0001);

  float aS = clamp(coreBody + sphereHalo, 0.0, 1.0);
  vec3 rgbS = (sphereCol * coreBody + sphereEdge * sphereHalo) / max(aS, 0.0001);

  float outA = clamp(aS + beamA * (1.0 - coreBody), 0.0, 1.0);
  vec3 outRgb = mix(beamRgb, rgbS, clamp(coreBody + sphereHalo * (1.0 - beamA * 0.5), 0.0, 1.0));
  return vec4(outRgb, outA * mFade);
}

// =========================================================================
// MODE 4: CONCEPT B \xB7 SINGULARITY HOLD (SELF-CONTAINED ZERO-CROP VORTEX & FLAME RING)
// uLevel: hold progress 0..1 (0..0.36 Awakening golden-crimson flames -> 0.36..1.0 Gravity Implosion)
// uParam1: blast 0..1 (Domain Detonation starburst & dome)
// =========================================================================
vec4 modeSealVortex(vec2 px, vec2 sizeCss) {
  vec2 rel = px - uBox.xy;
  float r = length(rel);
  float maxR = min(sizeCss.x, sizeCss.y) * 0.45;
  float ringR = uBox.z; // ~66px golden arcane ring radius
  float prog = clamp(uLevel, 0.0, 1.0);
  float blast = clamp(uParam1, 0.0, 1.0);
  float t = uTime * uSpeed;

  // Strict radial safety feather so ZERO glow or flame ever touches the canvas edge
  float env = smoothstep(maxR, maxR * 0.62, r);
  if (env < 0.002) return vec4(0.0);

  vec4 res = vec4(0.0);

  if (prog > 0.005 && blast < 0.85) {
    float chargeVis = smoothstep(0.0, 0.08, prog) * (1.0 - blast);
    float imp = smoothstep(0.32, 0.56, prog); // 0 = Awakening flame ring, 1 = Gravity Implosion
    float pinch = smoothstep(0.88, 1.0, prog);
    float ang = atan(rel.y, rel.x);

    // --- STAGE 1: ELEMENT-SYNCED VORONOI CEL CURLING FLAMES AROUND THE RUNES ---
    float flameFade = (1.0 - imp * 0.72) * chargeVis;
    if (flameFade > 0.01) {
      float swirlDist = r - ringR;
      float curlA = ang - t * 1.35 - max(0.0, swirlDist) * 0.026;
      float lick1 = fbm2(vec2(cos(curlA) * 1.85 + t * 0.65, sin(curlA) * 1.85 - t * 0.72));
      float lick2 = fbm2(vec2(cos(curlA * 2.0 + 2.4) * 2.1 - t * 1.05, sin(curlA * 2.0) * 2.1 + t * 0.85));
      float vorS = voronoiF1(vec2(cos(curlA) * 3.1 + t * 0.9, sin(curlA) * 3.1 - t * 0.9));
      float flameReach = (28.0 + 20.0 * smoothstep(0.0, 0.35, prog)) * (0.44 + 0.96 * lick1 * lick2);
      float outerBand = (flameReach - max(0.0, swirlDist)) / max(flameReach, 1.0);
      float innerCut = smoothstep(ringR - 12.0, ringR - 2.0, r);
      float fField = (outerBand + (lick2 - 0.44) * 0.36 + ((1.0 - vorS) - 0.52) * 0.44) * innerCut - (1.0 - innerCut) * 1.8;
      float fTemp = clamp(fField * 0.56 + exp(-abs(swirlDist) / 10.0) * 0.68, 0.0, 1.0);
      vec4 fRes = shadeSakuga(fField, fTemp, max(0.0, swirlDist), 56.0);
      fRes.a *= flameFade * env;
      res = fRes;
    }

    // --- STAGE 2: SELF-CONTAINED INWARD GRAVITY SINGULARITY VORTEX (Element-Synced!) ---
    if (imp > 0.01) {
      vec2 pillRel = rel / vec2(1.56, 0.84);
      float pr = length(pillRel);
      float swirlAng = atan(pillRel.y, pillRel.x) + log(max(pr, 16.0)) * (2.6 + imp * 1.6) + t * (4.4 + imp * 3.8);
      vec2 sp = vec2(cos(swirlAng), sin(swirlAng)) * (2.2 + (pr / maxR) * 3.0);
      float wisp = fbm2(sp + vec2(t * 1.2, -t * 0.9));
      float reach = mix(ringR * 1.56, ringR * 0.98, pinch);
      float band = smoothstep(ringR * 0.44, ringR * 0.84, pr) * (1.0 - smoothstep(ringR * 0.78, reach, pr));
      float vField = (band * (0.58 + 0.88 * wisp) - 0.32) * 2.5;
      float vBody = smoothstep(-0.06, 0.06, vField);
      float armPhase = sin(swirlAng * 2.0);
      vec3 vCol = mix(uOuter, uMid, smoothstep(-0.25, 0.25, armPhase));
      vCol = mix(uRim * 1.25, vCol, smoothstep(0.18, 0.72, vField));
      vCol = mix(vCol, mix(uCore, vec3(1.0), 0.75), smoothstep(0.68, 0.96, vField) * 0.60 + pinch * 0.45);
      float vHalo = exp(-abs(pr - ringR * 0.86) / (14.0 + 8.0 * imp)) * (0.24 + 0.30 * imp) * mix(0.30, 0.72, uDark);
      float va = clamp((vBody * mix(0.46, 0.62, uDark) + vHalo) * imp * chargeVis * env, 0.0, 0.90);
      vec3 vrgb = mix(uOuter, vCol, clamp(vBody + 0.35, 0.0, 1.0));
      res.rgb = mix(res.rgb, vrgb, va);
      res.a = clamp(res.a + va * (1.0 - res.a * 0.50), 0.0, 1.0);
    }
  }

  // --- STAGE 3: SELF-CONTAINED DOMAIN DETONATION STARBURST & ENERGY DOME (Element-Synced!) ---
  if (blast > 0.001) {
    float ease = 1.0 - pow(1.0 - blast, 3.0);
    float domeR = mix(ringR * 0.72, maxR * 0.86, ease);
    float fade = 1.0 - smoothstep(0.38, 1.0, blast);
    float ang = atan(rel.y, rel.x);
    float edgeNoise = snoise(vec2(cos(ang) * 3.6, sin(ang) * 3.6 + t * 5.0)) * 3.5 * (1.0 - blast * 0.5);
    float rd = r + edgeNoise;

    float shell = exp(-abs(rd - domeR) / (7.0 + 9.0 * (1.0 - blast)));
    float innerGlow = exp(-r / (52.0 * (1.0 - blast * 0.45))) * (1.0 - blast * 0.7);
    vec3 domeCol = mix(uOuter, uMid, smoothstep(0.25, 0.75, shell + innerGlow));
    domeCol = mix(domeCol, mix(uCore, vec3(1.0), 0.85), smoothstep(0.45, 0.88, shell + innerGlow));
    float domeA = clamp((shell * 0.92 + innerGlow * 0.78) * fade * env, 0.0, 1.0);

    res.rgb = mix(res.rgb, domeCol, domeA);
    res.a = clamp(res.a + domeA * (1.0 - res.a * 0.35), 0.0, 1.0);
  }
  return res;
}

// =========================================================================
// MODE 5: RADIAL FINISHING-BLOW KI FLARE BURST (UNLEASH PRIMARY BUTTON)
// =========================================================================
vec4 modeBurstFlare(vec2 px, vec2 sizeCss) {
  vec2 rel = px - uBox.xy;
  float r = length(rel);
  float maxR = min(sizeCss.x, sizeCss.y) * 0.48;
  float k = clamp(uParam1, 0.0, 1.0);
  float t = uTime * uSpeed;

  float env = smoothstep(maxR, maxR * 0.65, r);
  if (env < 0.002 || k <= 0.001 || k >= 0.999) return vec4(0.0);

  float ang = atan(rel.y, rel.x);
  float easeOut = 1.0 - pow(1.0 - k, 3.0);
  float fade = 1.0 - smoothstep(0.48, 1.0, k);

  float petals = ridged2(vec2(cos(ang) * 3.4, sin(ang) * 3.4) + vec2(r * 0.014 - k * 3.2, t * 0.4));
  float sub    = fbm2(vec2(cos(ang) * 5.2 + 4.1, sin(ang) * 5.2) - vec2(k * 3.6));

  float outerR = mix(26.0, maxR * 0.96, easeOut) * (0.64 + 0.62 * petals);
  float innerHole = mix(0.0, maxR * 0.56, smoothstep(0.18, 0.95, k)) * (0.80 + 0.32 * sub);

  float field = min((outerR - r) / max(outerR, 1.0), (r - innerHole) / max(outerR * 0.4, 1.0));
  field += (petals - 0.5) * 0.38;

  float temp = clamp(field * 0.72 + (1.0 - k) * 0.52 + (sub - 0.45) * 0.28, 0.0, 1.0);
  vec4 res = shadeSakuga(field, temp, max(0.0, r - outerR * 0.5), maxR * 0.5);
  res.a *= fade * env;
  return res;
}

// =========================================================================
// MODE 6: UPGRADE 01 \xB7 RISING 3-BAND STEPPED CEL-ERODED KI AURA (CONTROL 01)
// Inspired by IRCSS/Stylized-Sword-Aura & GDQuest/godot-shaders:
// Voronoi-eroded organic rising anime flame tongues with crisp 3-band stepped
// cel shading, bold dark-ink calligraphic outline, and detached diamond sparks.
// =========================================================================
vec4 modeCelKiFlame(vec2 px, vec2 sizeCss) {
  vec2 rel = px - uBox.xy;
  float dPill = sdRR(rel, uBox.zw, uRad);
  float t = uTime * uSpeed;
  float lvl = clamp(uLevel, 0.25, 1.65);

  // Soft canvas margin fade so curling tips never clip cleanly
  float mFade = smoothstep(0.0, 18.0, px.x) * (1.0 - smoothstep(sizeCss.x - 18.0, sizeCss.x, px.x))
              * smoothstep(0.0, 22.0, px.y) * (1.0 - smoothstep(sizeCss.y - 12.0, sizeCss.y, px.y));
  if (mFade < 0.002) return vec4(0.0);

  // Coordinate measured upward from the pill top lip (yUp = 0 at pill center, > hh above pill)
  float yUp = -rel.y;
  float above = max(0.0, yUp - uBox.w * 0.45);
  float flameH = uHeight * (0.72 + 0.46 * lvl);
  float hNorm = above / max(flameH, 1.0);

  // Sculptural multi-fingered S-curve flame sway + curling tips (closer to
  float sway = snoise(vec2(rel.x * 0.017, yUp * 0.015 - t * 2.2)) * (13.0 + above * 0.28)
             + sin(yUp * 0.055 - t * 4.9) * (4.5 + above * 0.10);
  float xTaper = 1.0 + hNorm * 0.68;
  vec2 q = vec2((rel.x + sway) * xTaper, yUp);

  // Hero multi-tongue flame crown: tall curling central spire + twin flanking curling hook tongues!
  float xHalf = uBox.z * (0.96 + 0.08 * lvl);
  float xEnv = 1.0 - pow(abs(q.x) / max(xHalf, 1.0), 1.85);
  float centralArch = exp(-pow(q.x / (xHalf * 0.42), 2.0)) * 0.56;
  float sideTongues = exp(-pow((abs(q.x) - xHalf * 0.58) / (xHalf * 0.22), 2.0)) * 0.40;

  // Dual-scale Voronoi + scrolling FBM cel erosion (carves dramatic concave anime flame bites & curling fingers!)
  float vor1 = voronoiF1(vec2(q.x * 0.026, (yUp - t * 82.0) * 0.020));
  float vor2 = voronoiF1(vec2(q.x * 0.044 + 4.3, (yUp - t * 116.0) * 0.032));
  float fbm  = fbm2(vec2(q.x * 0.030 + 3.1, (yUp - t * 94.0) * 0.023));
  float erode = (1.0 - vor1) * 0.52 + (1.0 - vor2) * 0.24 + fbm * 0.42;

  // Smooth vertical reach profile (ZERO hard box cutoff, ZERO side horizontal smudge!)
  float horizEnv = 1.0 - smoothstep(xHalf * 0.78, xHalf * 1.08, abs(rel.x));
  float maxReach = flameH * clamp(xEnv * 0.58 + centralArch + sideTongues, 0.0, 1.36) * horizEnv;
  float baseField = (maxReach - above) / max(flameH * 0.44, 1.0);
  float erodeMask = smoothstep(0.05, 0.30, hNorm);
  float field = baseField + (erode - 0.55) * (0.58 + 0.56 * erodeMask) * horizEnv;
  // Pull far-side pixels cleanly negative so no horizontal ink smudge ever appears off-shoulder!
  field = mix(-2.2, field, smoothstep(0.02, 0.22, horizEnv));

  // Crisp bottom hug so flame wraps around pill shoulders without spilling below bottom edge
  float belowCut = smoothstep(-uBox.w * 0.25, uBox.w * 0.62, yUp);
  field = mix(-2.2, field, belowCut);

  // Detached curling upper flame wisp tongue floating cleanly above the peak!
  float wispMask = (1.0 - smoothstep(flameH * 0.72, flameH * 1.55, above)) * horizEnv * belowCut;
  if (wispMask > 0.01) {
    float wispY = yUp - (uBox.w + flameH * 0.98);
    float wispX = rel.x + sin(t * 2.8) * 9.0 + sway * 0.55;
    float wispR = length(vec2(wispX * 1.55, wispY * 0.66));
    float wispN = snoise(vec2(wispX * 0.05, (wispY - t * 55.0) * 0.04));
    float wispField = (16.0 * lvl - wispR) / 14.0 + wispN * 0.45;
    field = max(field, mix(-2.2, wispField, wispMask));
  }

  // --- RAZOR-SHARP 4-TIER STEPPED CEL SHADING + DEEP SHADOW CURL + BOLD DARK-INK OUTLINE ---
  float aa = 0.028;
  float outerMask = smoothstep(-aa, aa, field);
  // Crisp anime sumi/deep-indigo ink outline around the outer silhouette!
  float inkWidth = mix(0.115, 0.10, uDark);
  float innerBody = smoothstep(inkWidth - aa, inkWidth + aa, field);

  // Stepped internal temperature (deep shadow outer curl tips -> royal primary -> vivid neon mid -> jagged white mini-flame!)
  float lipHeat = exp(-above / max(flameH * 0.26, 1.0)) * (1.0 - smoothstep(xHalf * 0.10, xHalf * 0.84, abs(rel.x)));
  float coreCurl = fbm2(vec2(q.x * 0.040 + 7.4, (yUp - t * 124.0) * 0.032));
  float temp = clamp(field * 0.36 + lipHeat * 0.78 + (coreCurl - 0.48) * 0.28, 0.0, 1.0);

  float bandPri = smoothstep(0.16, 0.21, temp);
  float bandMid = smoothstep(0.42, 0.47, temp);
  float bandHot = smoothstep(0.76, 0.81, temp);

  vec3 cDeep  = mix(uOuter * 0.58, mix(uRim * 0.90, uOuter * 0.62, 0.55), uDark);
  vec3 cOuter = mix(uOuter * 0.94, uOuter * 1.12, uDark);
  vec3 cMid   = uMid;
  vec3 cHot   = mix(uCore, vec3(1.0, 0.996, 0.99), 0.90);
  vec3 cInk   = mix(uRim * 0.72, uRim * 0.32, uDark);

  vec3 bodyCol = mix(cDeep, cOuter, bandPri);
  bodyCol = mix(bodyCol, cMid, bandMid);
  bodyCol = mix(bodyCol, cHot, bandHot);
  vec3 fillCol = mix(cInk, bodyCol, innerBody);

  // Subtle luminous optical outer aura ONLY behind the dark-ink contour (strictly bounded horizontally!)
  float outside = max(0.0, -field);
  float glowFall = exp(-outside * mix(6.2, 3.4, uDark)) * (1.0 - smoothstep(0.0, flameH * 1.45, above)) * belowCut * horizEnv;
  float glowA = (1.0 - outerMask) * glowFall * mix(0.18, 0.56, uDark);
  vec3 glowCol = mix(uOuter, uMid, 0.55);

  float a = clamp(outerMask + glowA * (1.0 - outerMask), 0.0, 1.0);
  vec3 rgb = (fillCol * outerMask + glowCol * glowA * (1.0 - outerMask)) / max(a, 0.0001);

  // --- DETACHED 4-POINT ANIME DIAMOND MANA SPARKS FLOATING AROUND THE FLAME! ---
  vec2 spGrid = vec2((rel.x + sway * 0.35) / 28.0, (yUp - t * 52.0) / 30.0);
  vec2 si = floor(spGrid), sf = fract(spGrid) - 0.5;
  float sh = hash21(si + vec2(4.7, 9.3));
  if (sh > 0.76) {
    vec2 jitter = (hash22(si + vec2(1.9, 6.1)) - 0.5) * 0.46;
    vec2 dp = sf - jitter;
    float dDia = abs(dp.x) * 2.15 + abs(dp.y) * 1.12;
    float sR = 0.14 + 0.10 * hash21(si + vec2(2.3, 5.1));
    float sZone = smoothstep(8.0, 28.0, above) * (1.0 - smoothstep(flameH * 1.15, flameH * 1.65, above))
                * (1.0 - smoothstep(xHalf * 0.85, xHalf * 1.42, abs(rel.x)));
    if (sZone > 0.02) {
      float diaOut = (1.0 - smoothstep(sR - 0.025, sR + 0.025, dDia)) * sZone;
      float diaIn  = (1.0 - smoothstep(sR * 0.58 - 0.02, sR * 0.58 + 0.02, dDia)) * sZone;
      vec3 diaCol  = mix(cInk, mix(uMid, vec3(1.0), 0.65), diaIn);
      float outA = clamp(a + diaOut * (1.0 - a), 0.0, 1.0);
      rgb = mix(rgb, diaCol, diaOut);
      a = outA;
    }
  }

  // Cleanly mask out the pill interior so the flame emerges seamlessly from behind the Obsidian rim
  float outPill = smoothstep(-2.0, 1.2, dPill);
  a *= outPill * mFade;
  return vec4(rgb, a);
}

// =========================================================================
// MODE 8: UPGRADE 03 \xB7 TAPERED UV-SCROLLED ELEMENTAL BRUSH RIBBONS
// Inspired by AvatarCastingAbilitiesThreeJS & stylized-components:
// Sweeping tilted elliptical calligraphic brushstroke wrapping around Obsidian UI
// pills (02 Slider, 05 Toggle, 06 Tabs) with Arcane Void Swirl (0), Thunder
// Zigzag Lightning Vein (1), or Solar Fire Tongues (2) + sumi ink rim.
// uParam1 = sweep phase/intensity (0..1), uParam2 = style (0=arcane,1=thunder,2=solar),
// uParam3 = depth pass (0=full with pill-front cut, -1=back, +1=front)
// =========================================================================
vec4 modeBrushRibbon(vec2 px, vec2 sizeCss) {
  vec2 rel = px - uBox.xy;
  float dPill = sdRR(rel, uBox.zw, uRad);
  float t = uTime * uSpeed;
  float lvl = clamp(uLevel, 0.0, 1.5);
  float style = uParam2;

  float mFade = smoothstep(0.0, 16.0, px.x) * (1.0 - smoothstep(sizeCss.x - 16.0, sizeCss.x, px.x))
              * smoothstep(0.0, 16.0, px.y) * (1.0 - smoothstep(sizeCss.y - 16.0, sizeCss.y, px.y));
  if (mFade < 0.002 || lvl < 0.01) return vec4(0.0);

  // Tilted 3D elliptical brushstroke orbit wrapping organically around the Obsidian Glass pill
  float tilt = -0.26;
  float ct = cos(tilt), st = sin(tilt);
  vec2 rp = vec2(rel.x * ct - rel.y * st, rel.x * st + rel.y * ct);

  float rx = max(uBox.z + 24.0, 48.0);
  float ry = max(uBox.w + 26.0, 34.0);
  vec2 ep = vec2(rp.x / rx, rp.y / ry);
  float eRad = length(ep);
  float ang = atan(ep.y, ep.x); // -PI..PI

  // Quick reject far from orbital band
  if (eRad < 0.35 || eRad > 1.72) return vec4(0.0);

  // Continuous sweeping arc head rotating smoothly (or surging faster on interaction uParam1!)
  float sweepHead = -t * (1.55 + uParam1 * 2.2);
  // Arc coordinate uArc in [0..1] along the 285-degree calligraphic stroke
  float dAng = mod(ang - sweepHead + 6.2831853, 6.2831853);
  float arcSpan = 4.95; // ~284 deg open calligraphic C-sweep (leaving a dramatic breathing gap!)
  float uArc = dAng / arcSpan;
  float inArc = smoothstep(0.0, 0.05, uArc) * (1.0 - smoothstep(0.95, 1.0, uArc));

  // Tapered calligraphic brush width: needle tail -> sweeping crest -> razor-whip leading tip!
  float taper = pow(sin(clamp(uArc, 0.0, 1.0) * 3.14159265), 0.70) * inArc;

  // Approximate Euclidean distance to ellipse curve (strictly bounded by eRad!)
  vec2 grad = vec2(ep.x / rx, ep.y / ry);
  float distToArc = (eRad - 1.0) / max(length(grad), 1e-4);

  // Organic calligraphic edge modulation per element style!
  float scrollU = uArc * 5.2 - t * 2.6;
  float edgeNoise = fbm2(vec2(scrollU * 1.4, distToArc * 0.05 + 2.3));
  float lick = 0.0;
  if (style > 1.5) {
    // Solar: curling stepped fire tongues licking off outer edge!
    float flameLick = fbm2(vec2(scrollU * 2.2, (distToArc - t * 22.0) * 0.055));
    lick = smoothstep(0.42, 0.85, flameLick) * 9.5 * smoothstep(-2.0, 8.0, distToArc);
  } else if (style > 0.5) {
    // Thunder: sharp angular electric notch spurs!
    float jag = abs(snoise(vec2(scrollU * 3.6, 1.7)));
    lick = smoothstep(0.55, 0.92, jag) * 5.2;
  } else {
    // Arcane Void: silky trailing speed-whip split strands!
    float silk = fbm2(vec2(scrollU * 1.9, distToArc * 0.08));
    lick = (silk - 0.45) * 6.5;
  }

  float halfW = (11.5 * lvl) * taper + lick * taper;
  float ribField = (halfW - abs(distToArc)) / max(halfW + 3.0, 1.0);

  // Secondary delicate trailing whip filament offset cleanly outside the main brush sweep!
  float distWhip = distToArc - (7.5 + 3.5 * sin(scrollU * 2.2));
  float whipW = (2.8 * lvl) * pow(sin(clamp(uArc * 1.08 - 0.04, 0.0, 1.0) * 3.14159265), 0.9) * inArc;
  float whipField = (whipW - abs(distWhip)) / max(whipW + 2.0, 1.0);
  float field = max(ribField, whipField * 0.85);

  float aa = 0.05;
  float outerMask = smoothstep(-aa, aa, field);
  // Bold Japanese calligraphy sumi-ink outline on EVERY ribbon edge (crisp on Paper & Dark!)
  float inkT = mix(0.20, 0.14, uDark);
  float innerBody = smoothstep(inkT - aa, inkT + aa, field);
  vec3 cInk = mix(vec3(0.08, 0.06, 0.12), uRim * 0.45, uDark);

  // Normalized cross-ribbon coordinate vRib in [-1..1]
  float vRib = clamp(distToArc / max(halfW, 1.0), -1.0, 1.0);
  vec3 ribCol = uOuter;

  if (style > 1.5) {
    // SOLAR: vermilion outer -> blazing gold mid -> incandescent core + black sumi inner swirl!
    float fireBand = fbm2(vec2(scrollU * 2.6, vRib * 1.8));
    float midStep = smoothstep(0.35, 0.45, (1.0 - abs(vRib)) * 0.72 + fireBand * 0.45);
    float hotStep = smoothstep(0.72, 0.80, (1.0 - abs(vRib)) * 0.88 + fireBand * 0.25);
    ribCol = mix(uOuter, uMid, midStep);
    ribCol = mix(ribCol, mix(uCore, vec3(1.0), 0.70), hotStep);
    // Crisp dark sumi calligraphic swirl line weaving inside the fire ribbon
    float sumiLine = (1.0 - smoothstep(0.04, 0.14, abs(vRib - 0.34 * sin(scrollU * 2.4)))) * smoothstep(0.25, 0.75, taper);
    ribCol = mix(ribCol, cInk, sumiLine * mix(0.82, 0.55, uDark));
  } else if (style > 0.5) {
    // THUNDER BREATHING: turquoise cyan body + RAZOR-SHARP GOLDEN-WHITE ZIGZAG LIGHTNING VEIN!
    float zig = sin(scrollU * 5.5) * 0.38 + (fract(scrollU * 2.1) - 0.5) * 0.42;
    float dVein = abs(vRib - zig * 0.65);
    float veinMask = 1.0 - smoothstep(0.12, 0.24, dVein);
    float veinCore = 1.0 - smoothstep(0.03, 0.10, dVein);
    float cyanBand = smoothstep(-0.3, 0.45, 0.55 - abs(vRib) + edgeNoise * 0.25);
    ribCol = mix(uOuter, mix(uMid, vec3(0.20, 0.94, 1.0), 0.5), cyanBand);
    ribCol = mix(ribCol, vec3(1.0, 0.84, 0.22), veinMask);
    ribCol = mix(ribCol, vec3(1.0, 1.0, 0.94), veinCore);
  } else {
    // ARCANE VOID: stepped royal violet -> orchid magenta -> razor white silk speed-streaks!
    float streak1 = 1.0 - smoothstep(0.10, 0.22, abs(vRib + 0.16 * sin(scrollU * 2.0)));
    float streak2 = 1.0 - smoothstep(0.05, 0.14, abs(vRib - 0.42));
    float midBand = smoothstep(0.26, 0.36, (1.0 - abs(vRib)) * 0.72 + edgeNoise * 0.34);
    ribCol = mix(uOuter, uMid, midBand);
    ribCol = mix(ribCol, mix(uCore, vec3(1.0), 0.88), max(streak1 * 0.85, streak2 * 0.55));
  }

  vec3 fillCol = mix(cInk, ribCol, innerBody);

  // Subtle luminous glow behind the ribbon on Midnight Dojo
  float outside = max(0.0, -field);
  float haloFall = exp(-outside * mix(7.0, 3.4, uDark)) * inArc;
  float haloA = (1.0 - outerMask) * haloFall * mix(0.14, 0.52, uDark);
  vec3 haloCol = mix(uOuter, uMid, 0.5);

  float a = clamp(outerMask + haloA * (1.0 - outerMask), 0.0, 1.0);
  vec3 rgb = (fillCol * outerMask + haloCol * haloA * (1.0 - outerMask)) / max(a, 0.0001);

  // Floating 4-point diamond sparks / embers orbiting just outside the brush ribbon!
  vec2 spP = vec2(uArc * 10.0 - t * 1.4, (distToArc + 14.0) / 14.0);
  vec2 si = floor(spP), sf = fract(spP) - 0.5;
  if (hash21(si + vec2(3.7, 8.1)) > 0.74 && inArc > 0.2) {
    vec2 dp = sf - (hash22(si + 2.1) - 0.5) * 0.45;
    float dDia = abs(dp.x) * 1.8 + abs(dp.y) * 1.8;
    float sM = (1.0 - smoothstep(0.12, 0.20, dDia)) * inArc;
    vec3 sCol = style > 0.5 ? vec3(1.0, 0.86, 0.28) : mix(uMid, vec3(1.0), 0.75);
    rgb = mix(rgb, sCol, sM);
    a = max(a, sM * 0.95);
  }

  // True 3D wrap illusion: keep pill interior text crisp while front lower sweep hugs outer rim cleanly!
  // (When uParam3 == -1 back half; when +1 front half; when 0 duck behind pill interior!)
  float isFrontHalf = smoothstep(-0.08, 0.14, rp.y);
  if (uParam3 < -0.5) {
    a *= (1.0 - isFrontHalf) * smoothstep(-2.0, 1.5, dPill);
  } else if (uParam3 > 0.5) {
    a *= isFrontHalf;
  } else {
    float insidePill = 1.0 - smoothstep(-1.5, 1.5, dPill);
    float hideBehind = mix(insidePill, insidePill * 0.82, isFrontHalf);
    a *= (1.0 - hideBehind);
  }

  a *= clamp(lvl, 0.0, 1.0) * mFade;
  return vec4(rgb, a);
}

void main() {
  vec2 sizeCss = uRes / uDpr;
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;

  vec4 c = vec4(0.0);
  if (uMode == 0)      c = modeFlameBar(px, sizeCss);
  else if (uMode == 1) c = modeSpectralRing(px, sizeCss);
  else if (uMode == 2) c = modeKiAura(px, sizeCss);
  else if (uMode == 3) c = modeBeamClash(px, sizeCss);
  else if (uMode == 4) c = modeSealVortex(px, sizeCss);
  else if (uMode == 5) c = modeBurstFlare(px, sizeCss);
  else if (uMode == 6) c = modeCelKiFlame(px, sizeCss);
  else if (uMode == 8) c = modeBrushRibbon(px, sizeCss);

  float alpha = clamp(c.a * uLit, 0.0, 1.0);
  outColor = vec4(c.rgb * alpha, alpha);

  // Selective HDR bloom extraction: incandescent cores & neon inner energy ONLY (never dark ink outlines!)
  float peak = max(c.r, max(c.g, c.b));
  float bMask = smoothstep(0.54, 0.94, peak) * alpha;
  float boost = 0.90 + 0.95 * smoothstep(0.84, 1.0, peak);
  outBloom = vec4(c.rgb * bMask * boost, bMask);
}`,St=`#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform vec2 uUvMax;
uniform float uOff;
out vec4 fragColor;
vec2 cl(vec2 uv) {
  return clamp(uv, uTexel * 0.5, max(uTexel * 0.5, uUvMax - uTexel * 0.5));
}
void main() {
  vec2 uv = vUv * uUvMax;
  vec2 d = uTexel * uOff;
  vec4 c = texture(uTex, cl(uv)) * 0.25;
  c += texture(uTex, cl(uv + vec2( d.x,  d.y))) * 0.1875;
  c += texture(uTex, cl(uv + vec2(-d.x,  d.y))) * 0.1875;
  c += texture(uTex, cl(uv + vec2( d.x, -d.y))) * 0.1875;
  c += texture(uTex, cl(uv + vec2(-d.x, -d.y))) * 0.1875;
  fragColor = c;
}`,At=`#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uB1;
uniform sampler2D uB2;
uniform vec2 uScMax;
uniform vec2 uB1Max;
uniform vec2 uB2Max;
uniform vec2 uScTexel;
uniform vec2 uB1Texel;
uniform vec2 uB2Texel;
uniform float uDark;
out vec4 fragColor;

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec2 uvSc = clamp(vUv * uScMax, uScTexel * 0.5, max(uScTexel * 0.5, uScMax - uScTexel * 0.5));
  vec2 uvB1 = clamp(vUv * uB1Max, uB1Texel * 0.5, max(uB1Texel * 0.5, uB1Max - uB1Texel * 0.5));
  vec2 uvB2 = clamp(vUv * uB2Max, uB2Texel * 0.5, max(uB2Texel * 0.5, uB2Max - uB2Texel * 0.5));

  vec4 sc = texture(uScene, uvSc);
  vec3 b1 = texture(uB1, uvB1).rgb;
  vec3 b2 = texture(uB2, uvB2).rgb;
  vec3 bloom = b1 * 0.44 + b2 * 0.62;

  if (uDark > 0.5) {
    // Theatrical selective Dual-Kawase HDR bloom + ACES tone-mapping while preserving razor-sharp dark-ink strokes!
    vec3 straight = sc.a > 0.002 ? (sc.rgb / sc.a) : vec3(0.0);
    float darkInk = (1.0 - smoothstep(0.08, 0.24, max(straight.r, max(straight.g, straight.b)))) * sc.a;
    vec3 bloomAdd = bloom * 0.72 * (1.0 - darkInk * 0.85);
    vec3 hdrPremul = sc.rgb + bloomAdd;
    float bLum = max(bloomAdd.r, max(bloomAdd.g, bloomAdd.b));
    float outA = clamp(max(sc.a, bLum * 0.86), 0.0, 1.0);
    vec3 unpremul = outA > 0.002 ? (hdrPremul / outA) : vec3(0.0);
    vec3 mapped = mix(aces(unpremul * 1.12), straight, darkInk);
    fragColor = vec4(mapped * outA, outA);
  } else {
    // Warm Paper: ultra-crisp cel art + subtle incandescent core gleam (zero muddy bloom halo!)
    vec3 gleam = bloom * 0.20 * sc.a;
    vec3 rgb = clamp(sc.rgb + gleam, 0.0, sc.a);
    fragColor = vec4(rgb, sc.a);
  }
}`,Be=L=>[parseInt(L.slice(1,3),16)/255,parseInt(L.slice(3,5),16)/255,parseInt(L.slice(5,7),16)/255],Et={solar:{outer:"#e8194a",mid:"#ff9e18",core:"#fff5b8",rim:"#2a0610"},overdrive:{outer:"#ff2442",mid:"#ffb420",core:"#fff5a8",rim:"#2e0812"},spectral:{outer:"#7b4dff",mid:"#14e09e",core:"#e6fff6",rim:"#160d34"},volt:{outer:"#0ea5e9",mid:"#28f2ff",core:"#fffad0",rim:"#07182c"},arcane:{outer:"#6e24f4",mid:"#e84aff",core:"#fff2ff",rim:"#16072c"},gale:{outer:"#0fa880",mid:"#48f2b8",core:"#ecfff8",rim:"#092a22"},plasma:{outer:"#7e3aff",mid:"#1ad8ff",core:"#ecfeff",rim:"#140b34"},parryGold:{outer:"#14bfff",mid:"#ffcb30",core:"#fffbe0",rim:"#140e28"}},Mt={flameBar:0,spectralRing:1,kiAura:2,beamClash:3,sealVortex:4,burstFlare:5,celKiFlame:6,brushRibbon:8},Ue=class{constructor(){if(this.cv=document.createElement("canvas"),this.gl=this.cv.getContext("webgl2",{alpha:!0,premultipliedAlpha:!0,antialias:!1,depth:!1,stencil:!1,powerPreference:"high-performance"}),!this.gl)return;let e=this.gl;this.halfFloat=!!e.getExtension("EXT_color_buffer_float"),this.internalFmt=this.halfFloat?e.RGBA16F:e.RGBA8,this.texType=this.halfFloat?e.HALF_FLOAT:e.UNSIGNED_BYTE;let o=(a,n)=>{let l=e.createShader(a);if(e.shaderSource(l,n),e.compileShader(l),!e.getShaderParameter(l,e.COMPILE_STATUS))throw new Error("AuraGL shader error: "+e.getShaderInfoLog(l));return l},t=(a,n)=>{let l=e.createProgram();if(e.attachShader(l,o(e.VERTEX_SHADER,a)),e.attachShader(l,o(e.FRAGMENT_SHADER,n)),e.linkProgram(l),!e.getProgramParameter(l,e.LINK_STATUS))throw new Error("AuraGL link error: "+e.getProgramInfoLog(l));return l};this.pr=t(_e,Rt),this.prKawase=t(_e,St),this.prComp=t(_e,At);let s=e.createBuffer();e.bindBuffer(e.ARRAY_BUFFER,s),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,2,e.FLOAT,!1,0,0);let i=(a,n)=>{let l={};for(let p of n)l[p]=e.getUniformLocation(a,p);return l};this.u=i(this.pr,["uRes","uTime","uDpr","uDark","uMode","uBox","uRad","uLit","uLevel","uHeight","uSpeed","uParam1","uParam2","uParam3","uOuter","uMid","uCore","uRim"]),this.uKawase=i(this.prKawase,["uTex","uTexel","uUvMax","uOff"]),this.uComp=i(this.prComp,["uScene","uB1","uB2","uScMax","uB1Max","uB2Max","uScTexel","uB1Texel","uB2Texel","uDark"]),this.w=0,this.h=0,this.targets=null}_makeTex(e,o){let t=this.gl,s=t.createTexture();return t.bindTexture(t.TEXTURE_2D,s),t.texImage2D(t.TEXTURE_2D,0,this.internalFmt,e,o,0,t.RGBA,this.texType,null),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MIN_FILTER,t.LINEAR),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MAG_FILTER,t.LINEAR),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_S,t.CLAMP_TO_EDGE),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_T,t.CLAMP_TO_EDGE),s}_makeFbo(e){let o=this.gl,t=o.createFramebuffer();o.bindFramebuffer(o.FRAMEBUFFER,t);let s=[];return e.forEach((i,a)=>{o.framebufferTexture2D(o.FRAMEBUFFER,o.COLOR_ATTACHMENT0+a,o.TEXTURE_2D,i,0),s.push(o.COLOR_ATTACHMENT0+a)}),o.drawBuffers(s),o.bindFramebuffer(o.FRAMEBUFFER,null),t}_ensureTargets(e,o){if(this.w>=e&&this.h>=o&&this.targets)return;let t=this.gl;if(this.targets)for(let r of Object.keys(this.targets)){let y=this.targets[r];y.fbo&&t.deleteFramebuffer(y.fbo),y.tex&&t.deleteTexture(y.tex),y.tex2&&t.deleteTexture(y.tex2)}this.w=Math.max(this.w,e),this.h=Math.max(this.h,o),this.cv.width=this.w,this.cv.height=this.h;let s=this._makeTex(this.w,this.h),i=this._makeTex(this.w,this.h),a=Math.max(4,this.w>>1),n=Math.max(4,this.h>>1),l=Math.max(4,this.w>>2),p=Math.max(4,this.h>>2),v=this._makeTex(a,n),w=this._makeTex(l,p);this.targets={scene:{fbo:this._makeFbo([s,i]),tex:s,tex2:i,w:this.w,h:this.h},b1:{fbo:this._makeFbo([v]),tex:v,w:a,h:n},b2:{fbo:this._makeFbo([w]),tex:w,w:l,h:p}}}renderTo(e,o,t,s,i){let a=this.gl;if(!a)return;this._ensureTargets(o,t);let n=this.targets,l=Math.max(2,o>>1),p=Math.max(2,t>>1),v=Math.max(2,o>>2),w=Math.max(2,t>>2);a.disable(a.BLEND),a.enable(a.SCISSOR_TEST),a.bindFramebuffer(a.FRAMEBUFFER,n.scene.fbo),a.viewport(0,0,o,t),a.scissor(0,0,o,t),a.clearColor(0,0,0,0),a.clear(a.COLOR_BUFFER_BIT),a.useProgram(this.pr);let r=this.u;a.uniform2f(r.uRes,o,t),a.uniform1f(r.uTime,i.time),a.uniform1f(r.uDpr,s),a.uniform1f(r.uDark,i.dark?1:0),a.uniform1i(r.uMode,i.mode),a.uniform4f(r.uBox,i.box.cx,i.box.cy,i.box.hw,i.box.hh),a.uniform1f(r.uRad,i.box.r??12),a.uniform1f(r.uLit,i.lit),a.uniform1f(r.uLevel,i.level),a.uniform1f(r.uHeight,i.height),a.uniform1f(r.uSpeed,i.speed),a.uniform1f(r.uParam1,i.p1??0),a.uniform1f(r.uParam2,i.p2??0),a.uniform1f(r.uParam3,i.p3??0),a.uniform3fv(r.uOuter,i.pal.outer),a.uniform3fv(r.uMid,i.pal.mid),a.uniform3fv(r.uCore,i.pal.core),a.uniform3fv(r.uRim,i.pal.rim),a.drawArrays(a.TRIANGLES,0,3),a.bindFramebuffer(a.FRAMEBUFFER,n.b1.fbo),a.viewport(0,0,l,p),a.scissor(0,0,l,p),a.useProgram(this.prKawase),a.activeTexture(a.TEXTURE0),a.bindTexture(a.TEXTURE_2D,n.scene.tex2),a.uniform1i(this.uKawase.uTex,0),a.uniform2f(this.uKawase.uTexel,1/n.scene.w,1/n.scene.h),a.uniform2f(this.uKawase.uUvMax,o/n.scene.w,t/n.scene.h),a.uniform1f(this.uKawase.uOff,1.35),a.drawArrays(a.TRIANGLES,0,3),a.bindFramebuffer(a.FRAMEBUFFER,n.b2.fbo),a.viewport(0,0,v,w),a.scissor(0,0,v,w),a.activeTexture(a.TEXTURE0),a.bindTexture(a.TEXTURE_2D,n.b1.tex),a.uniform2f(this.uKawase.uTexel,1/n.b1.w,1/n.b1.h),a.uniform2f(this.uKawase.uUvMax,l/n.b1.w,p/n.b1.h),a.uniform1f(this.uKawase.uOff,1.95),a.drawArrays(a.TRIANGLES,0,3),a.bindFramebuffer(a.FRAMEBUFFER,null),a.viewport(0,0,o,t),a.scissor(0,0,o,t),a.clearColor(0,0,0,0),a.clear(a.COLOR_BUFFER_BIT),a.useProgram(this.prComp),a.activeTexture(a.TEXTURE0),a.bindTexture(a.TEXTURE_2D,n.scene.tex),a.uniform1i(this.uComp.uScene,0),a.activeTexture(a.TEXTURE1),a.bindTexture(a.TEXTURE_2D,n.b1.tex),a.uniform1i(this.uComp.uB1,1),a.activeTexture(a.TEXTURE2),a.bindTexture(a.TEXTURE_2D,n.b2.tex),a.uniform1i(this.uComp.uB2,2),a.uniform2f(this.uComp.uScMax,o/n.scene.w,t/n.scene.h),a.uniform2f(this.uComp.uB1Max,l/n.b1.w,p/n.b1.h),a.uniform2f(this.uComp.uB2Max,v/n.b2.w,w/n.b2.h),a.uniform2f(this.uComp.uScTexel,1/n.scene.w,1/n.scene.h),a.uniform2f(this.uComp.uB1Texel,1/n.b1.w,1/n.b1.h),a.uniform2f(this.uComp.uB2Texel,1/n.b2.w,1/n.b2.h),a.uniform1f(this.uComp.uDark,i.dark?1:0),a.drawArrays(a.TRIANGLES,0,3),a.disable(a.SCISSOR_TEST),e.clearRect(0,0,o,t),e.drawImage(this.cv,0,this.h-t,o,t,0,0,o,t)}},Ct=null,Lt=()=>Ct||=new Ue,De=class{constructor(e,{mode:o="flameBar",palette:t="solar",height:s=34,speed:i=1.15,z:a=1,quality:n=1}={}){this.cv=document.createElement("canvas"),Object.assign(this.cv.style,{position:"absolute",pointerEvents:"none",zIndex:String(a),opacity:"0"}),e.appendChild(this.cv),this.ctx=this.cv.getContext("2d"),this.mode=typeof o=="number"?o:Mt[o],this.height=s,this.speed=i,this.quality=n,this.setPalette(t),this.x=0,this.y=0,this.w=0,this.h=0,this.box=null,this.lit=0,this.target=0,this.level=1,this.p1=0,this.p2=0,this.p3=0,this.visible=!0,this.dirty=!1,this.t0=performance.now(),this.stepped=!1,this.dark=!1,typeof IntersectionObserver<"u"&&new IntersectionObserver(l=>{this.visible=l[0]?.isIntersecting??!0},{rootMargin:"80px"}).observe(this.cv)}setPalette(e){let o=typeof e=="string"?Et[e]:e;this.pal={outer:Be(o.outer),mid:Be(o.mid),core:Be(o.core),rim:Be(o.rim)}}place(e,o,t,s,i){this.x=e,this.y=o,this.w=t,this.h=s,this.box=i,Object.assign(this.cv.style,{left:e+"px",top:o+"px",width:t+"px",height:s+"px"})}set on(e){this.target=e?1:0}snap(e){this.lit=this.target=e}render(e,o){if(!this.box||this.w<2||this.h<2)return;let t=Math.min(1,o*10.5);if(this.lit+=(this.target-this.lit)*t,this.lit<.008&&this.target===0){this.lit=0,this.dirty&&(this.cv.style.opacity="0",this.ctx.clearRect(0,0,this.cv.width,this.cv.height),this.dirty=!1);return}if(!this.visible)return;this.cv.style.opacity="1",this.dirty=!0;let s=Lt(),i=Math.min(2,(window.devicePixelRatio||1)*this.quality),a=Math.max(2,Math.round(this.w*i)),n=Math.max(2,Math.round(this.h*i));(this.cv.width!==a||this.cv.height!==n)&&(this.cv.width=a,this.cv.height=n);let l=(e-this.t0)/1e3;this.stepped&&(l=Math.floor(l*12)/12),s.renderTo(this.ctx,a,n,i,{time:l,dark:this.dark,mode:this.mode,box:this.box,lit:Math.min(1,this.lit),level:this.level,height:this.height,speed:this.speed,p1:this.p1,p2:this.p2,p3:this.p3,pal:this.pal})}},lt=new Set,Ne=performance.now(),it=!1;function nt(L){let e=Math.min(.05,Math.max(.001,(L-Ne)/1e3));Ne=L;for(let o of lt)o.render(L,e);requestAnimationFrame(nt)}function pt(L){return lt.add(L),it||(it=!0,Ne=performance.now(),requestAnimationFrame(nt)),L}var O=(L,e)=>L+Math.random()*(e-L),re=(L,e,o)=>Math.max(e,Math.min(o,L));function Re(L,e,o,t,s,i=0){L.save(),L.translate(e,o),L.rotate(i),L.beginPath(),L.moveTo(0,-t),L.quadraticCurveTo(0,0,s,0),L.quadraticCurveTo(0,0,0,t),L.quadraticCurveTo(0,0,-s,0),L.quadraticCurveTo(0,0,0,-t),L.closePath(),L.restore()}function ft(L,e,o,t,s=.24,i=5){let a=Math.hypot(o-L,t-e)||1,n=[],l=0;function p(w,r,y,x,f,k,u,d){if(k<=0){u.push([y,x]);return}let h=y-w,M=x-r,c=Math.hypot(h,M)||1,b=-M/c,P=h/c,E=(Math.random()-.5)*f,S=.42+Math.random()*.16,g=w+h*S+b*E,T=r+M*S+P*E;if(p(w,r,g,T,f*.54,k-1,u,d),d<2&&k>=2&&l<i&&Math.random()<(d===0?.34:.22)){l++;let I=Math.atan2(x-r,y-w)+(Math.random()<.5?-1:1)*O(.32,.88),G=c*O(.55,1.05)*(d===0?.85:.65),q=g+Math.cos(I)*G,C=T+Math.sin(I)*G,Y=[[g,T]];p(g,T,q,C,f*.58,Math.max(2,k-1),Y,d+1),n.push({pts:Y,level:d+1})}p(g,T,y,x,f*.54,k-1,u,d)}let v=[[L,e]];return p(L,e,o,t,a*s*1.15,5,v,0),[{pts:v,level:0},...n]}var dt=new Set,ct=!1;function ht(L){for(let e of dt)e.frame(L);requestAnimationFrame(ht)}var ze=class{constructor(e,{z:o=6,bleed:t=0}={}){this.host=e,this.bleed=t,this.cv=document.createElement("canvas"),Object.assign(this.cv.style,{position:"absolute",left:-t+"px",top:-t+"px",pointerEvents:"none",zIndex:String(o)}),e.appendChild(this.cv),this.ctx=this.cv.getContext("2d"),this.items=[],this.persistent=[],this.stepped=!1,this.dark=!1,this.dirty=!1,this.visible=!0,typeof IntersectionObserver<"u"&&new IntersectionObserver(s=>{this.visible=s[0]?.isIntersecting??!0},{rootMargin:"120px"}).observe(this.cv),dt.add(this),ct||(ct=!0,requestAnimationFrame(ht))}size(){let e=this.host.clientWidth+this.bleed*2,o=this.host.clientHeight+this.bleed*2,t=Math.min(2,window.devicePixelRatio||1),s=Math.max(2,Math.round(e*t)),i=Math.max(2,Math.round(o*t));(this.cv.width!==s||this.cv.height!==i)&&(this.cv.width=s,this.cv.height=i,this.cv.style.width=e+"px",this.cv.style.height=o+"px"),this.ctx.setTransform(t,0,0,t,this.bleed*t,this.bleed*t)}add(e){return e.t0=performance.now()+(e.delay||0),this.items.push(e),e}addPersistent(e){return this.persistent.push(e),()=>{let o=this.persistent.indexOf(e);o>=0&&this.persistent.splice(o,1)}}clear(){this.items.length=0,this.dirty=!0}frame(e){if(!(this.items.length>0||this.persistent.length>0)){this.dirty&&(this.size(),this.ctx.clearRect(-this.bleed,-this.bleed,this.host.clientWidth+this.bleed*2,this.host.clientHeight+this.bleed*2),this.dirty=!1);return}if(!this.visible&&this.items.length===0)return;this.size(),this.dirty=!0;let t=this.ctx;t.clearRect(-this.bleed,-this.bleed,this.host.clientWidth+this.bleed*2,this.host.clientHeight+this.bleed*2);let s=this.stepped?Math.floor(e/83.33)*83.33:e;for(let i of this.persistent)i(t,s,this.dark);this.items=this.items.filter(i=>{let a=(s-i.t0)/i.dur;return a>=1?(i.onDone&&!i._done&&(i._done=!0,i.onDone()),!1):(a>=0&&(t.save(),i.draw(t,re(a,0,1),s,this.dark),t.restore()),!0)})}bolt(e,o,t,s,{dur:i=270,width:a=2.6,jag:n=.22,coreColor:l="#ffffff",midColor:p="#66e4ff",outerColor:v="#2542e8",outerColorDark:w="#3a86ff",anchorFlare:r=!0,taper:y="both",delay:x=0}={}){let f=ft(e,o,t,s,n,5),k=0,u=d=>d<.14?1:d<.25?.28:d<.4?.96:d<.56?.42:d<.66?.78:Math.max(0,(1-(d-.66)/.34)*.72);return this.add({dur:i,delay:x,draw(d,h,M,c){M-k>72&&h>.22&&h<.72&&Math.random()<.65&&(f=ft(e,o,t,s,n*1.08,4),k=M);let b=u(h);if(b<=.01)return;d.lineCap="round",d.lineJoin="round";let P=(E,S,g,T="source-over")=>{d.save(),d.globalCompositeOperation=T,d.strokeStyle=E;for(let{pts:A,level:I}of f){let G=A.length-1,q=I===0?1:I===1?.52:.3;for(let C=0;C<G;C++){let Y=(C+.5)/G,W=1;I>0||y==="tip"?W=Math.max(.18,1-Y*.85):y==="both"&&(W=.58+.52*Math.sin(Y*Math.PI));let D=Math.max(.45,a*q*W*S);d.globalAlpha=re(b*g*(I===0?1:.82),0,1),d.lineWidth=D,d.beginPath(),d.moveTo(A[C][0],A[C][1]),d.lineTo(A[C+1][0],A[C+1][1]),d.stroke()}}d.restore()};if(c?(P(w,4.6,.17,"lighter"),P(p,2,.56,"lighter"),P(l,.72,1,"lighter")):(P(v,3.6,.11,"source-over"),P(v,1.65,.72,"source-over"),P(p,1.05,.94,"source-over"),P(l,.48,1,"source-over")),r&&h<.65){let E=(1-h/.65)*b,S=[[e,o],[t,s]];for(let[g,T]of S)d.save(),d.globalCompositeOperation=c?"lighter":"source-over",d.globalAlpha=E*.65,d.fillStyle=c?p:v,Re(d,g,T,9*E+3,2.2*E+.8,.2),d.fill(),d.globalAlpha=E,d.fillStyle="#ffffff",Re(d,g,T,5.5*E+2,1.3*E+.5,.2),d.fill(),d.restore()}}})}slash(e,o,t,s,{dur:i=280,bend:a=-28,width:n=16,color:l="#e8194a",midColor:p="#ffbe2e",coreColor:v="#ffffff",inkColor:w="#2a0918",delay:r=0}={}){let y=(e+t)/2,x=(o+s)/2,f=t-e,k=s-o,u=Math.hypot(f,k)||1,d=-k/u,h=f/u,M=y+d*a,c=x+h*a,b=S=>{let g=1-S;return[g*g*e+2*g*S*M+S*S*t,g*g*o+2*g*S*c+S*S*s]},P=S=>{let g=2*(1-S)*(M-e)+2*S*(t-M),T=2*(1-S)*(c-o)+2*S*(s-c),A=Math.hypot(g,T)||1;return[-T/A,g/A]},E=(S,g,T,A,I)=>{let q=[],C=[];for(let Y=0;Y<=18;Y++){let W=Y/18,D=g+(T-g)*W,[xe,R]=b(D),[ce,se]=P(D),be=Math.pow(Math.sin(W*Math.PI),.72)*(.65+.55*W),ge=A*be*.5;q.push([xe+ce*ge,R+se*ge]),C.push([xe-ce*ge,R-se*ge])}S.beginPath(),S.moveTo(q[0][0],q[0][1]);for(let Y=1;Y<q.length;Y++)S.lineTo(q[Y][0],q[Y][1]);for(let Y=C.length-1;Y>=0;Y--)S.lineTo(C[Y][0],C[Y][1]);S.closePath(),S.fillStyle=I,S.fill()};return this.add({dur:i,delay:r,draw(S,g,T,A){let I=re(Math.pow(g*1.45,.55),0,1),G=re((g-.16)/.84,0,1),q=g<.6?1:1-(g-.6)/.4;if(I-G<.02)return;let C=n*(1-g*.45);S.save(),A?(S.globalCompositeOperation="lighter",S.globalAlpha=q*.35,E(S,G,I,C*2.1,l)):(S.globalAlpha=q*.25,E(S,G,I,C*1.75,l),S.globalAlpha=q*.75,E(S,G,I,C*1.15,w)),S.globalAlpha=q*.96,E(S,G,I,C,l),S.globalAlpha=q,E(S,G,I,C*.62,p),E(S,G,I,C*.32,v),S.restore()}})}hexShatter(e,o,t=34,{dur:s=580,delay:i=0}={}){let a=[];for(let p=0;p<14;p++){let v=p/14*Math.PI*2+O(-.1,.1),w=v+O(.28,.56),r=O(.15,.48)*t,y=O(.75,1.12)*t,x=(v+w)/2,f=(r+y)*.5,k=Math.cos(x)*f,u=Math.sin(x)*f,d=[[Math.cos(v)*r-k,Math.sin(v)*r-u],[Math.cos(v)*y-k,Math.sin(v)*y-u],[Math.cos(w)*y-k,Math.sin(w)*y-u],[Math.cos(w)*r-k,Math.sin(w)*r-u]];a.push({px0:k,py0:u,poly:d,vx:Math.cos(x)*O(110,235),vy:Math.sin(x)*O(110,235)-O(20,65),rotSpd:O(-11,11),flipSpd:O(5,13),tint:p%3===0?"#a8f8ff":p%3===1?"#3ee0ff":"#c4a8ff"})}let l=[...Array(7)].map((p,v)=>{let w=v/7*Math.PI*2+O(-.2,.2),r=[[0,0]],y=0;for(let x=1;x<=3;x++){y=x/3*t;let f=w+O(-.22,.22);r.push([Math.cos(f)*y,Math.sin(f)*y])}return r});return this.add({dur:s,delay:i,draw(p,v,w,r){if(v<.24){let u=v/.24;p.save(),p.translate(e,o),p.beginPath();for(let d=0;d<6;d++){let h=d/6*Math.PI*2-Math.PI/6,M=Math.cos(h)*t*(.94+.1*u),c=Math.sin(h)*t*(.94+.1*u);d===0?p.moveTo(M,c):p.lineTo(M,c)}p.closePath(),p.fillStyle=r?"rgba(56, 224, 255, 0.24)":"rgba(32, 190, 240, 0.22)",p.fill(),p.strokeStyle=r?"#7ef4ff":"#1680c8",p.lineWidth=2.6,p.stroke(),p.strokeStyle="#ffffff",p.lineWidth=2.2;for(let d of l){p.beginPath(),p.moveTo(d[0][0],d[0][1]);for(let h=1;h<d.length;h++)p.lineTo(d[h][0]*(.4+.65*u),d[h][1]*(.4+.65*u));p.stroke()}p.restore();return}let y=(v-.24)/.76,x=y*(s*.76)/1e3,f=y<.55?1:1-(y-.55)/.45,k=(1-Math.exp(-x*3.8))/3.8;for(let u of a){let d=e+u.px0+u.vx*k,h=o+u.py0+u.vy*k+220*x*x,M=u.rotSpd*x,c=.28+.72*Math.abs(Math.cos(u.flipSpd*x));p.save(),p.translate(d,h),p.rotate(M),p.scale(1,c),p.globalAlpha=f*.92,p.beginPath(),p.moveTo(u.poly[0][0],u.poly[0][1]);for(let b=1;b<u.poly.length;b++)p.lineTo(u.poly[b][0],u.poly[b][1]);p.closePath(),p.fillStyle=u.tint,p.fill(),p.strokeStyle=r?"#ffffff":"#1b3b72",p.lineWidth=1.4,p.stroke(),p.restore()}}})}impactFrame(e,o,{rMax:t=136,spikes:s=28,dur:i=480,colors:a=["#24f0ff","#a84dff","#ffca2c","#ffffff"],delay:n=0}={}){let l=[...Array(s)].map((r,y)=>({a:y/s*Math.PI*2+O(-.08,.08),len:O(.56,1.06),w:O(.028,.074),col:a[y%a.length]})),p=[...Array(56)].map((r,y)=>({a:y/56*Math.PI*2+O(-.025,.025),inR:O(.32,.62),w:O(.01,.036)})),v=[...Array(4)].map((r,y)=>{let x=y*(Math.PI*.5)+O(-.35,.35),f=[];for(let k=0;k<=6;k++){let u=k/6,d=x+(k>0&&k<6?O(-.22,.22):0);f.push({a:d,r:u*.96})}return f}),w=[...Array(14)].map(()=>({a:O(0,Math.PI*2),dist0:O(.28,.62),dist1:O(.88,1.28),sz:O(2.2,5.2),col:a[Math.floor(O(0,a.length))]}));return this.add({dur:i,delay:n,draw(r,y,x,f){let k=a[0]||"#24f0ff",u=a[1]||"#a84dff",d=a[2]||"#ffca2c";if(y<.24){let E=y<.12,S=.84+.2*(y/.24),g=t*S;r.save(),r.translate(e,o),r.beginPath(),r.arc(0,0,g,0,Math.PI*2),r.clip(),r.fillStyle=E?"#ffffff":"#0b0a14",r.fillRect(-g,-g,g*2,g*2),r.fillStyle=E?"#090812":"#ffffff";for(let T of p){let A=g*T.inR;r.beginPath(),r.moveTo(Math.cos(T.a-T.w)*(g*1.05),Math.sin(T.a-T.w)*(g*1.05)),r.lineTo(Math.cos(T.a)*A,Math.sin(T.a)*A),r.lineTo(Math.cos(T.a+T.w)*(g*1.05),Math.sin(T.a+T.w)*(g*1.05)),r.closePath(),r.fill()}r.beginPath();for(let T=0;T<s;T++){let A=l[T],I=g*A.len*.88,G=g*(T%2===0?.24:.34),q=A.a+Math.PI/s,C=Math.cos(A.a)*I,Y=Math.sin(A.a)*I,W=Math.cos(q)*G,D=Math.sin(q)*G;T===0?r.moveTo(C,Y):r.lineTo(C,Y),r.lineTo(W,D)}r.closePath(),r.fillStyle=E?"#090812":"#ffffff",r.fill(),r.beginPath(),r.arc(0,0,g*(E?.28:.22),0,Math.PI*2),r.fillStyle=E?"#ffffff":"#090812",r.fill(),r.save(),r.strokeStyle=k,r.lineWidth=6.5,r.shadowColor=k,r.shadowBlur=22,r.beginPath(),r.arc(0,0,g*.62,0,Math.PI*2),r.stroke(),r.strokeStyle="#ffffff",r.lineWidth=2,r.stroke(),r.restore(),r.save(),r.strokeStyle="#ffffff",r.shadowColor=k,r.shadowBlur=12,r.lineWidth=2.6,r.lineJoin="miter";for(let T of v){r.beginPath();for(let A=0;A<T.length;A++){let I=Math.cos(T[A].a)*g*T[A].r,G=Math.sin(T[A].a)*g*T[A].r;A===0?r.moveTo(I,G):r.lineTo(I,G)}r.stroke()}r.restore(),r.restore();return}let h=(y-.24)/.76,M=1-Math.pow(1-h,3),c=Math.pow(1-h,1.25),b=t*(.44+.72*M);if(r.save(),r.translate(e,o),c>.08){r.save(),r.beginPath(),r.arc(0,0,b,0,Math.PI*2),r.clip();let E=r.createRadialGradient(0,0,b*.52,0,0,b);E.addColorStop(0,"rgba(255,255,255,0)"),E.addColorStop(.76,f?"rgba(255,255,255,0.03)":"rgba(20,16,38,0.02)"),E.addColorStop(.94,k),E.addColorStop(1,"rgba(255,255,255,0)"),r.globalAlpha=c*(f?.24:.14),r.fillStyle=E,r.fillRect(-b,-b,b*2,b*2),r.strokeStyle=f?"rgba(180, 232, 255, 0.22)":"rgba(40, 32, 68, 0.12)",r.lineWidth=1,r.globalAlpha=c*(1-h*.5);let S=Math.max(18,b*.26);for(let T=-b;T<=b;T+=S){let A=T/b*b*.22*(1-h*.4);r.beginPath(),r.moveTo(-b,T),r.quadraticCurveTo(0,T+A,b,T),r.stroke(),r.beginPath(),r.moveTo(T,-b),r.quadraticCurveTo(T+A,0,T,b),r.stroke()}r.save(),r.rotate(-.62);let g=r.createLinearGradient(-b,0,b,0);g.addColorStop(0,"rgba(255,255,255,0)"),g.addColorStop(.5,f?"rgba(220,235,255,0.28)":"rgba(60,55,88,0.14)"),g.addColorStop(1,"rgba(255,255,255,0)"),r.globalAlpha=c*.65,r.fillStyle=g,r.beginPath(),r.ellipse(b*.15*h,-b*.08,b*.85,11*(1-h*.4),0,0,Math.PI*2),r.fill(),r.restore(),r.restore()}f&&(r.globalCompositeOperation="lighter");let P=Math.max(1.2,7.5-5.5*h);if(r.globalAlpha=c*(f?.72:.48),r.strokeStyle=u,r.lineWidth=P*.85,r.beginPath(),r.arc(2.4*(1-h*.5),1.6*(1-h*.5),Math.max(2,b-2.2),0,Math.PI*2),r.stroke(),r.globalAlpha=c*(f?.92:.72),r.strokeStyle=k,r.lineWidth=P,f&&(r.shadowColor=k,r.shadowBlur=14),r.beginPath(),r.arc(0,0,b,0,Math.PI*2),r.stroke(),r.shadowBlur=0,r.globalAlpha=c*.88,r.strokeStyle="#ffffff",r.lineWidth=Math.max(1,P*.36),r.beginPath(),r.arc(0,0,b-.5,-Math.PI*.82,-Math.PI*.24),r.stroke(),r.beginPath(),r.arc(0,0,b-.5,Math.PI*.16,Math.PI*.64),r.stroke(),h<.55){let E=h/.55;for(let S=0;S<l.length;S+=2){let g=l[S],T=t*(.22+.48*E),A=t*g.len*(.68+.38*E),I=g.w*(1-E*.75);r.globalAlpha=(1-E)*.68,r.beginPath(),r.moveTo(Math.cos(g.a-I)*T,Math.sin(g.a-I)*T),r.lineTo(Math.cos(g.a)*A,Math.sin(g.a)*A),r.lineTo(Math.cos(g.a+I)*T,Math.sin(g.a+I)*T),r.closePath(),r.fillStyle=g.col,r.fill()}}for(let E of w){let S=t*(E.dist0+(E.dist1-E.dist0)*M),g=Math.cos(E.a)*S,T=Math.sin(E.a)*S-h*14;r.save(),r.translate(g,T),r.rotate(E.a),r.globalAlpha=c*.92,r.fillStyle=E.col,r.beginPath(),r.ellipse(0,0,E.sz*1.45,E.sz*.58,0,0,Math.PI*2),r.fill(),r.fillStyle="#ffffff",r.beginPath(),r.ellipse(0,0,E.sz*.65,E.sz*.25,0,0,Math.PI*2),r.fill(),r.restore()}r.restore()}})}compressRings(e,o,{hw:t=74,hh:s=26,dur:i=360,pri:a="#24f0ff",sec:n="#a84dff",delay:l=0}={}){return this.add({dur:i,delay:l,draw(p,v,w,r){let y=1-Math.pow(v,1.5),x=Math.sin(v*Math.PI)*(r?.82:.62);if(!(x<=.01)){p.save(),p.translate(e,o),r&&(p.globalCompositeOperation="lighter");for(let f=0;f<3;f++){let k=(12+f*16)*(.28+.72*y),u=t+k,d=s+k*.85;p.globalAlpha=x*(1-f*.25),p.strokeStyle=f%2===0?a:n,p.lineWidth=Math.max(1.1,2.4-f*.5),p.beginPath(),p.ellipse(0,0,u,d,0,Math.PI*.64,Math.PI*1.36),p.stroke(),p.beginPath(),p.ellipse(0,0,u,d,0,-Math.PI*.36,Math.PI*.36),p.stroke()}p.restore()}}})}ring(e,o,{r0:t=12,r1:s=96,dur:i=380,color:a="#ffbe2e",outerColor:n="#e8194a",width:l=8,aspect:p=1,tilt:v=0,delay:w=0}={}){return this.add({dur:i,delay:w,draw(r,y,x,f){let k=1-Math.pow(1-y,3),u=t+(s-t)*k,d=Math.max(.8,l*(1-y*.88)),h=1-y*y;r.save(),r.translate(e,o),r.rotate(v),r.scale(1,p),f&&(r.globalCompositeOperation="lighter"),r.beginPath(),r.arc(0,0,u,0,Math.PI*2);let M=f?1:.68;r.strokeStyle=n,r.globalAlpha=h*(f?.34:.2),r.lineWidth=d*2.4*M,r.stroke(),r.strokeStyle=a,r.globalAlpha=h*(f?.94:.85),r.lineWidth=d*1.05*M,r.stroke(),r.strokeStyle="#ffffff",r.globalAlpha=h,r.lineWidth=Math.max(.8,d*.36*M),r.stroke(),r.restore()}})}sparks(e,o,{n:t=16,speed:s=240,dur:i=520,colors:a=["#ffbe2e","#ff2855","#34d8ff","#ffffff"],dir:n=0,spread:l=Math.PI*2,size:p=4.5,gravity:v=190,debris:w=!1,delay:r=0}={}){let y=[...Array(t)].map((x,f)=>{let k=n+O(-l/2,l/2),u=s*O(.38,1.15);return{vx:Math.cos(k)*u,vy:Math.sin(k)*u,col:a[f%a.length],sz:p*O(.65,1.35),rot:O(0,Math.PI*2),rotV:O(-10,10),isCube:w&&f%3===0}});return this.add({dur:i,delay:r,draw(x,f,k,u){let d=f*i/1e3,h=3.4,M=(1-Math.exp(-d*h))/h,c=Math.exp(-d*h),b=f<.55?1:1-(f-.55)/.45;x.save();for(let P of y){let E=e+P.vx*M,S=o+P.vy*M+.5*v*d*d;if(P.isCube){let q=P.sz*1.45*(1-f*.55);x.save(),x.translate(E,S),x.rotate(P.rot+P.rotV*d),x.globalAlpha=b,x.fillStyle=u?"#2a3048":"#262033",x.fillRect(-q*.5,-q*.5,q,q*.72),x.fillStyle=P.col,x.fillRect(-q*.5,-q*.5,q,q*.26),x.restore();continue}let g=P.vx*c,T=P.vy*c+v*d,A=.042,I=E-g*A,G=S-T*A;x.save(),u&&(x.globalCompositeOperation="lighter"),x.lineCap="round",x.strokeStyle=P.col,x.globalAlpha=b*(u?.5:.4),x.lineWidth=P.sz*1.65*(1-f*.5),x.beginPath(),x.moveTo(I,G),x.lineTo(E,S),x.stroke(),x.globalAlpha=b*.95,x.lineWidth=P.sz*.85*(1-f*.5),x.stroke(),x.strokeStyle="#ffffff",x.globalAlpha=b,x.lineWidth=Math.max(.8,P.sz*.38*(1-f*.5)),x.beginPath(),x.moveTo((I+E)*.5,(G+S)*.5),x.lineTo(E,S),x.stroke(),x.restore()}x.restore()}})}smoke(e,o,{n:t=8,dur:s=760,r:i=14,spread:a=24,rise:n=44,tint:l="cool",delay:p=0}={}){let v=[...Array(t)].map((w,r)=>{let y=r/t*Math.PI*2+O(-.35,.35);return{ox:Math.cos(y)*O(.25,1)*a,oy:Math.sin(y)*O(.2,.8)*a*.6,vx:Math.cos(y)*O(18,52),vy:-O(n*.55,n*1.25),r:i*O(.75,1.38),phase:O(0,6.28)}});return this.add({dur:s,delay:p,draw(w,r,y,x){let f=r*s/1e3,k=r<.28?.45+r/.28*.72:1.17+(r-.28)*.32,u=r<.32?r/.32:Math.pow(1-(r-.32)/.68,1.35);for(let d of v){let h=e+d.ox+d.vx*f*.75+Math.sin(f*4+d.phase)*3,M=o+d.oy+d.vy*f,c=d.r*k,b=w.createRadialGradient(h-c*.25,M-c*.28,c*.08,h,M,c);if(x){let P=l==="spectral"?`rgba(180, 245, 225, ${.55*u})`:`rgba(210, 206, 232, ${.52*u})`,E=l==="spectral"?`rgba(92, 74, 155, ${.28*u})`:`rgba(108, 102, 134, ${.26*u})`;b.addColorStop(0,P),b.addColorStop(.62,E),b.addColorStop(1,"rgba(80, 76, 110, 0)")}else{let P=l==="spectral"?`rgba(145, 210, 194, ${.65*u})`:`rgba(220, 214, 228, ${.72*u})`,E=l==="spectral"?`rgba(96, 84, 136, ${.42*u})`:`rgba(132, 124, 148, ${.42*u})`;b.addColorStop(0,P),b.addColorStop(.65,E),b.addColorStop(1,"rgba(120, 112, 138, 0)")}w.fillStyle=b,w.beginPath(),w.arc(h,M,c,0,Math.PI*2),w.fill()}}})}homingBolt(e,o,t,s,{dur:i=300,bend:a=55,color:n="#ff2454",midColor:l="#ffbe2e",onHit:p=null,delay:v=0}={}){let w=t-e,r=s-o,y=Math.hypot(w,r)||1,x=-r/y,f=w/y,k=e+w*.28+x*a,u=o+r*.28+f*a,d=e+w*.72+x*(a*.55),h=o+r*.72+f*(a*.55),M=c=>{let b=1-c;return[b*b*b*e+3*b*b*c*k+3*b*c*c*d+c*c*c*t,b*b*b*o+3*b*b*c*u+3*b*c*c*h+c*c*c*s]};return this.add({dur:i,delay:v,onDone:p,draw(c,b,P,E){let S=re(Math.pow(b,.78),0,1),g=re(S-.44,0,1),T=16;c.save(),E&&(c.globalCompositeOperation="lighter"),c.lineCap="round";for(let G=0;G<T;G++){let q=g+(S-g)*G/T,C=g+(S-g)*(G+1)/T,Y=M(q),W=M(C),D=(G+1)/T;c.strokeStyle=n,c.globalAlpha=D*(E?.55:.42),c.lineWidth=D*12,c.beginPath(),c.moveTo(Y[0],Y[1]),c.lineTo(W[0],W[1]),c.stroke(),c.strokeStyle=l,c.globalAlpha=D*.95,c.lineWidth=D*5.5,c.stroke(),c.strokeStyle="#ffffff",c.globalAlpha=D,c.lineWidth=Math.max(1,D*2.4),c.stroke()}let[A,I]=M(S);c.fillStyle="#ffffff",c.globalAlpha=1,Re(c,A,I,11,3.4,S*4),c.fill(),c.restore()}})}speedLines(e,o,t,s,{n:i=9,spreadY:a=22,dur:n=240,color:l="#24d8ff",delay:p=0}={}){let v=[...Array(i)].map(()=>({oy:O(-a,a),s0:O(0,.25),s1:O(.75,1.08),w:O(1.2,2.8)}));return this.add({dur:n,delay:p,draw(w,r,y,x){let f=1-r;w.save(),x&&(w.globalCompositeOperation="lighter");for(let k of v){let u=k.s0+(k.s1-k.s0)*re(r*.9,0,1),d=re(k.s1+r*.15,0,1.15),h=e+(t-e)*u,M=o+(s-o)*u+k.oy,c=e+(t-e)*d,b=o+(s-o)*d+k.oy,P=w.createLinearGradient(h,M,c,b);P.addColorStop(0,"rgba(36, 216, 255, 0)"),P.addColorStop(.6,l),P.addColorStop(1,"#ffffff"),w.strokeStyle=P,w.globalAlpha=f*(x?.95:.85),w.lineWidth=k.w*(1-r*.4),w.beginPath(),w.moveTo(h,M),w.lineTo(c,b),w.stroke()}w.restore()}})}glint(e,o,{r:t=24,dur:s=240,color:i="#ffbe2e",rot:a=.25,delay:n=0}={}){return this.add({dur:s,delay:n,draw(l,p,v,w){let r=p<.35?p/.35:1-(p-.35)/.65;l.save(),w&&(l.globalCompositeOperation="lighter"),l.globalAlpha=r*.85,l.fillStyle=i,Re(l,e,o,t*r*1.25,t*.22*r,a+p*.35),l.fill(),l.globalAlpha=r,l.fillStyle="#ffffff",Re(l,e,o,t*r*.85,t*.12*r,a+p*.35),l.fill(),l.restore()}})}drawPentagram(e,o,t,s,i,a,n){if(i<=.01)return;let l=re(i,0,1);e.save(),e.translate(o,t),n&&(e.globalCompositeOperation="lighter");let p=n?"#7c3aed":"#4a26d4",v=n?"#c084fc":"#8b3dff",w="#eefaff",r=(k,u)=>{e.lineCap="round",e.lineJoin="round",e.strokeStyle=p,e.globalAlpha=(n?.32:.24)*Math.min(1,l*2.2),e.lineWidth=u*4.2,e.beginPath(),k(),e.stroke(),e.strokeStyle=v,e.globalAlpha=.88*Math.min(1,l*2),e.lineWidth=u*1.7,e.beginPath(),k(),e.stroke(),e.strokeStyle=w,e.globalAlpha=.96*Math.min(1,l*2),e.lineWidth=Math.max(1,u*.68),e.beginPath(),k(),e.stroke()},y=Math.PI*2*re(l*1.25,0,1),x=a*(.45+l*.9);if(r(()=>{e.arc(0,0,s,-Math.PI/2+x*.35,-Math.PI/2+x*.35+y)},2.4),l>.12){let k=Math.PI*2*re((l-.12)*1.3,0,1);r(()=>{e.arc(0,0,s*.86,Math.PI/2-x*.5,Math.PI/2-x*.5+k)},1.5)}if(l>.22){let u=Math.floor(24*re((l-.22)/.68,0,1));e.save(),e.rotate(x*.25),r(()=>{for(let d=0;d<u;d++){let h=d/24*Math.PI*2,M=s*(d%4===0?.82:.87),c=s*(d%4===0?1.03:.98);e.moveTo(Math.cos(h)*M,Math.sin(h)*M),e.lineTo(Math.cos(h)*c,Math.sin(h)*c)}},1.2),e.restore()}let f=re((l-.15)/.8,0,1);if(f>0){let k=[0,2,4,1,3,0],u=[...Array(5)].map((M,c)=>{let b=-Math.PI/2+c*Math.PI*2/5+x*.15;return[Math.cos(b)*s*.84,Math.sin(b)*s*.84]}),d=5,h=f*d;r(()=>{for(let M=0;M<d;M++){let c=re(h-M,0,1);if(c<=0)break;let b=u[k[M]],P=u[k[M+1]];e.moveTo(b[0],b[1]),e.lineTo(b[0]+(P[0]-b[0])*c,b[1]+(P[1]-b[1])*c)}},2.6);for(let M=0;M<5;M++)if(h>=M+.25){let[c,b]=u[k[M]];e.save(),e.globalAlpha=.95,e.fillStyle="#ffffff",Re(e,c,b,9+l*6,2.5+l*1.5,a*2),e.fill(),e.restore()}}e.restore()}drawCrater(e,o,t,s,i,a){if(i<=.01)return;e.save(),e.translate(o,t),e.globalAlpha=i;let n=e.createRadialGradient(0,0,s*.35,0,0,s*1.12);a?(n.addColorStop(0,"rgba(6, 5, 14, 0.8)"),n.addColorStop(.58,"rgba(34, 26, 62, 0.42)"),n.addColorStop(1,"rgba(18, 14, 34, 0)")):(n.addColorStop(0,"rgba(36, 28, 48, 0.32)"),n.addColorStop(.55,"rgba(72, 62, 86, 0.16)"),n.addColorStop(1,"rgba(72, 62, 86, 0)")),e.fillStyle=n,e.beginPath(),e.arc(0,0,s*1.12,0,Math.PI*2),e.fill();let l=[{a:.18,len:1.02,w:5,kinks:[.06,-.09,.07,-.04],fork:.42},{a:.92,len:.88,w:4.2,kinks:[-.08,.11,-.05,.03],fork:-.48},{a:1.62,len:1.08,w:5.4,kinks:[.09,-.07,.08,-.06],fork:.38},{a:2.38,len:.82,w:3.8,kinks:[-.07,-.05,.1,-.03],fork:0},{a:3.04,len:1.04,w:4.8,kinks:[.05,.09,-.1,.05],fork:-.4},{a:3.82,len:.9,w:4.2,kinks:[-.09,.06,-.08,.04],fork:.46},{a:4.62,len:1,w:5,kinks:[.08,-.1,.06,-.05],fork:-.44},{a:5.42,len:.86,w:3.6,kinks:[-.06,.08,-.04,.03],fork:0}],p=a?"#7e76a8":"#241c30",v=a?"rgba(180,170,230,0.35)":"rgba(255,250,242,0.55)";for(let r of l){let y=s*.46,x=s*r.len*.68,f=[[Math.cos(r.a)*y,Math.sin(r.a)*y]],k=r.a;for(let h=0;h<r.kinks.length;h++){k+=r.kinks[h];let M=y+x*(h+1)/r.kinks.length;f.push([Math.cos(k)*M,Math.sin(k)*M])}let u=[],d=[];for(let h=0;h<f.length;h++){let M=h/(f.length-1),c=r.w*Math.pow(1-M,1.35)*.5,b=f[h],P=f[Math.min(f.length-1,h+1)],E=f[Math.max(0,h-1)],S=P[0]-E[0],g=P[1]-E[1],T=Math.hypot(S,g)||1,A=-g/T,I=S/T;u.push([b[0]+A*c,b[1]+I*c]),d.push([b[0]-A*c,b[1]-I*c])}e.strokeStyle=v,e.lineWidth=1.1,e.beginPath(),e.moveTo(u[0][0]+.8,u[0][1]+.8);for(let h=1;h<u.length;h++)e.lineTo(u[h][0]+.8,u[h][1]+.8);e.stroke(),e.fillStyle=p,e.beginPath(),e.moveTo(u[0][0],u[0][1]);for(let h=1;h<u.length;h++)e.lineTo(u[h][0],u[h][1]);for(let h=d.length-1;h>=0;h--)e.lineTo(d[h][0],d[h][1]);if(e.closePath(),e.fill(),r.fork){let h=f[2],M=r.a+r.fork,c=s*.24,b=h[0]+Math.cos(M+.08)*c*.5,P=h[1]+Math.sin(M+.08)*c*.5,E=h[0]+Math.cos(M-.06)*c,S=h[1]+Math.sin(M-.06)*c,g=-Math.sin(M),T=Math.cos(M);e.beginPath(),e.moveTo(h[0]+g*1.4,h[1]+T*1.4),e.lineTo(b+g*.7,P+T*.7),e.lineTo(E,S),e.lineTo(b-g*.7,P-T*.7),e.lineTo(h[0]-g*1.4,h[1]-T*1.4),e.closePath(),e.fill()}}e.strokeStyle=a?"rgba(130, 118, 172, 0.45)":"rgba(32, 24, 44, 0.5)",e.lineWidth=2;for(let r=0;r<5;r++){let y=r*1.26+.15;e.beginPath(),e.arc(0,0,s*.68,y,y+.65),e.stroke()}let w=[[.78,-.32,11,7,.4],[-.76,.36,12,8,-.5],[.4,.8,10,7,1.1],[-.52,-.72,11,7,.8],[.68,.58,8,5,-.2],[-.82,-.2,8,5,.5],[.14,-.82,9,6,-.9],[-.22,.82,8,5,.3]];for(let[r,y,x,f,k]of w)e.save(),e.translate(r*s*.9,y*s*.9),e.rotate(k),e.fillStyle=a?"#383254":"#554c66",e.strokeStyle=a?"#110e1c":"#1b1526",e.lineWidth=1.5,e.beginPath(),e.moveTo(-x*.55,f*.32),e.lineTo(-x*.22,-f*.58),e.lineTo(x*.52,-f*.22),e.lineTo(x*.36,f*.52),e.closePath(),e.fill(),e.fillStyle=a?"#5b5282":"#857b98",e.beginPath(),e.moveTo(-x*.52,f*.1),e.lineTo(-x*.22,-f*.56),e.lineTo(x*.48,-f*.22),e.lineTo(0,-f*.05),e.closePath(),e.fill(),e.stroke(),e.restore();e.restore()}};var He=`#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`,Pt=`#version 300 es
precision highp float;

in vec2 vUv;
uniform vec2 uRes;
uniform float uTime;
uniform float uDark;
uniform float uSolo;
uniform vec3 uElPri;
uniform vec3 uElSec;
uniform vec3 uElDeep;
uniform vec3 uElHot;
uniform float uWaveU;
uniform vec3 uPrevPri;
uniform vec3 uPrevSec;
uniform vec3 uPrevDeep;
uniform int uPillCount;
uniform vec4 uPills[16];     // cx, cy, hw, hh (CSS px, y-down)
uniform vec4 uPillMeta[16];  // radius, energy, active, pad

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outBloom;

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439,
                     -0.577350269189626, 0.024390243902439);
  vec2 i  = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

const mat2 ROT = mat2(0.80, 0.60, -0.60, 0.80);

float fbm2(vec2 p) {
  float f = 0.64 * (snoise(p) * 0.5 + 0.5);
  p = ROT * p * 2.02 + vec2(13.1, 7.7);
  f += 0.36 * (snoise(p) * 0.5 + 0.5);
  return f;
}

float sdRR(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

// Flowing multi-ribbon anime ki energy currents sweeping diagonally across the viewport
vec4 evalKiStreams(vec2 uv, float t, vec3 pri, vec3 sec, vec3 deep) {
  // Diagonal flow coordinate (bottom-left -> top-right, sweeping gently behind controls)
  vec2 p = vec2(uv.x * 1.45 - 0.22, uv.y * 1.15 - 0.08);
  float warpA = snoise(vec2(p.x * 1.35 - t * 0.16, p.y * 1.55 + t * 0.11));
  float warpB = fbm2(vec2(p.x * 2.4 - t * 0.28 + warpA * 0.45, p.y * 2.1 + t * 0.19));

  // Stream 1: Broad hero primary silk ribbon sweeping lower-left to upper-right
  float y1 = 0.72 - p.x * 0.46 + 0.13 * sin(p.x * 3.6 - t * 0.45) + (warpA * 0.09);
  float d1 = abs(p.y - y1);
  float w1 = 0.055 + 0.045 * warpB;
  float s1Body = exp(-pow(d1 / max(0.015, w1), 1.65));
  float s1Silk = pow(clamp(1.0 - abs(sin((p.y - y1) * 44.0 + warpB * 4.5 - t * 1.6)), 0.0, 1.0), 3.2) * s1Body;

  // Stream 2: Secondary accent ribbon weaving gracefully across mid-screen
  float y2 = 0.34 + p.x * 0.26 + 0.11 * cos(p.x * 4.2 + t * 0.38) - (warpA * 0.08);
  float d2 = abs(p.y - y2);
  float w2 = 0.044 + 0.036 * (1.0 - warpB);
  float s2Body = exp(-pow(d2 / max(0.015, w2), 1.75));
  float s2Silk = pow(clamp(1.0 - abs(sin((p.y - y2) * 52.0 - warpB * 3.8 + t * 1.9)), 0.0, 1.0), 3.5) * s2Body;

  // Stream 3: Lower sweeping luminous counter-ribbon near bottom cards
  float y3 = 0.88 - p.x * 0.20 + 0.08 * sin(p.x * 5.0 - t * 0.52 + 1.4) + (warpB - 0.5) * 0.09;
  float d3 = abs(p.y - y3);
  float w3 = 0.038 + 0.028 * warpB;
  float s3Body = exp(-pow(d3 / max(0.014, w3), 1.8));
  float s3Silk = pow(clamp(1.0 - abs(sin((p.y - y3) * 58.0 + warpA * 4.2 - t * 2.1)), 0.0, 1.0), 3.6) * s3Body;

  // Rich elemental silk color ramp (never flat noise, pure luminous silk)
  vec3 c1 = mix(deep, pri, smoothstep(0.10, 0.72, s1Body)) + sec * (s1Silk * 0.72) + uElHot * (s1Silk * s1Silk * 0.85);
  vec3 c2 = mix(pri, sec, smoothstep(0.15, 0.80, s2Body)) + uElHot * (s2Silk * 0.92);
  vec3 c3 = mix(sec, pri, 0.55) * (0.75 + 0.45 * warpB) + uElHot * (s3Silk * 0.80);

  vec3 col = c1 * (s1Body * 0.62 + s1Silk * 0.55)
           + c2 * (s2Body * 0.48 + s2Silk * 0.52)
           + c3 * (s3Body * 0.36 + s3Silk * 0.42);
  float density = clamp(s1Body * 0.62 + s2Body * 0.46 + s3Body * 0.34 + (s1Silk + s2Silk + s3Silk) * 0.45, 0.0, 1.0);
  return vec4(col, density);
}

void main() {
  vec2 px = vec2(vUv.x * uRes.x, (1.0 - vUv.y) * uRes.y);
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  float t = uTime;

  float soloAtten = mix(1.0, 0.45, uSolo);

  // Diagonal Elemental Shockwave Transition Curtain (0..1 sweep across viewport)
  bool waveActive = (uWaveU >= 0.0 && uWaveU <= 1.0);
  float diag = uv.x * 0.78 + uv.y * 0.42;
  float waveFront = -10.0;
  float waveDelta = -10.0;
  float waveEnv = 0.0;
  vec3 curPri = uElPri;
  vec3 curSec = uElSec;
  vec3 curDeep = uElDeep;

  if (waveActive) {
    float ripple = snoise(vec2(uv.y * 5.6 - uWaveU * 3.8, uv.x * 3.4 + t * 1.4)) * 0.032;
    waveFront = mix(-0.18, 1.38, uWaveU) + ripple;
    waveDelta = diag - waveFront; // < 0: behind slash (NEW element), > 0: ahead (PREV element)
    waveEnv = sin(clamp(uWaveU, 0.0, 1.0) * 3.14159265);
    float side = smoothstep(-0.025, 0.025, waveDelta);
    curPri = mix(uElPri, uPrevPri, side);
    curSec = mix(uElSec, uPrevSec, side);
    curDeep = mix(uElDeep, uPrevDeep, side);
  }

  vec4 stream = evalKiStreams(uv, t, curPri, curSec, curDeep);

  // Balanced ambient energy visibility (silky luminous currents on Midnight Dojo that never wash out captions;
  // ultra-clean pure pastel tinted ribbons on Warm Paper with ZERO grey muddiness!)
  float baseStrength = mix(0.18, 0.34, uDark) * soloAtten;
  vec3 paperTint = mix(curPri, curSec, 0.45);
  vec3 scRgb = uDark > 0.5 ? (stream.rgb * baseStrength) : (paperTint * 0.92);
  float scA = uDark > 0.5
    ? clamp(stream.a * 0.48 * soloAtten, 0.0, 0.72)
    : clamp(smoothstep(0.28, 0.92, stream.a) * 0.13 * soloAtten, 0.0, 0.15);
  vec3 bloomRgb = stream.rgb * max(0.0, stream.a - 0.42) * mix(0.08, 0.58, uDark) * soloAtten;

  // Blazing 3-Band Sakuga Diagonal Energy Shockwave Slash + Turbulent Elemental Plasma Wake!
  if (waveActive && waveEnv > 0.01) {
    float wakeN = fbm2(vec2(uv.x * 11.5 - uWaveU * 9.0, uv.y * 11.5 + t * 2.8));
    // Razor-thin hot blade core + vivid colored elemental plasma edge + silky trailing wake (never foggy white!)
    float leadCore = exp(-pow(waveDelta / 0.0042, 2.0)) * waveEnv;
    float midBlade = exp(-pow((waveDelta + 0.011) / 0.016, 2.0)) * waveEnv;
    float backDist = max(0.0, -waveDelta);
    float wakeBand = (1.0 - smoothstep(0.0, 0.13, backDist)) * (1.0 - smoothstep(-0.006, 0.010, waveDelta)) * (0.35 + 0.65 * wakeN) * waveEnv;
    float streakLine = pow(clamp(1.0 - abs(sin((uv.y - uv.x * 0.48) * 72.0 + wakeN * 4.5 - uWaveU * 20.0)), 0.0, 1.0), 4.5) * wakeBand;

    vec3 slashCol = mix(uElSec, uElHot, 0.72) * (leadCore * mix(1.05, 1.55, uDark))
                  + mix(uElPri, uElSec, 0.55) * (midBlade * mix(0.85, 1.45, uDark))
                  + mix(uElDeep, uElPri, wakeN) * ((wakeBand * 0.62 + streakLine * 0.95) * mix(0.55, 1.15, uDark));
    float slashA = clamp(leadCore * 0.94 + midBlade * 0.76 + wakeBand * 0.44 + streakLine * 0.48, 0.0, 0.92);

    scRgb = mix(scRgb, slashCol, clamp(slashA * mix(0.52, 0.88, uDark), 0.0, 0.90)) + uElHot * (leadCore * mix(0.20, 0.45, uDark));
    scA = max(scA, slashA * mix(0.42, 0.90, uDark));
    bloomRgb += (mix(uElSec, uElHot, 0.45) * (leadCore * 1.05) + mix(uElPri, uElSec, 0.45) * (midBlade * 1.15 + wakeBand * 0.48 + streakLine * 0.72)) * mix(0.28, 0.95, uDark);
  }

  // --- DOM-SYNCED PRISMATIC OBSIDIAN GLASS BEVEL REFRACTION ---
  // For every visible Obsidian Glass pill, compute smooth rounded-box SDF bevel normal
  // and refract the underlying WebGL2 ki stream prismatically (R/G/B dispersion!) along the bevel!
  for (int i = 0; i < 16; i++) {
    if (i >= uPillCount) break;
    vec4 box = uPills[i];
    vec4 meta = uPillMeta[i];
    vec2 rel = px - box.xy;
    float d = sdRR(rel, box.zw, meta.x);

    // Quick reject far outside pill influence halo
    if (d > 38.0) continue;

    // Bevel band right along the glass perimeter (-7px inside to +4px outside)
    float bevelMask = exp(-pow((d + 1.2) / 4.2, 2.0));
    // Soft exterior Fresnel spill aura hugging the pill
    float outerAura = (1.0 - smoothstep(0.0, 32.0, max(0.0, d))) * smoothstep(-2.0, 2.0, d);

    if (bevelMask > 0.015 || outerAura > 0.015) {
      // Analytic rounded-box outward normal for prismatic refraction
      vec2 q = abs(rel) - box.zw + meta.x;
      vec2 g = (q.x > 0.0 || q.y > 0.0)
        ? normalize(max(q, 0.0) + 1e-5) * sign(rel)
        : (q.x > q.y ? vec2(sign(rel.x), 0.0) : vec2(0.0, sign(rel.y)));

      // Prismatic RGB chromatic dispersion sampling the live ki streams through the glass bevel!
      vec2 offR = g * (0.012);
      vec2 offG = g * (0.004);
      vec2 offB = g * (-0.010);
      float sR = evalKiStreams(uv + offR, t, curPri, curSec, curDeep).r;
      float sG = evalKiStreams(uv + offG, t, curPri, curSec, curDeep).g;
      float sB = evalKiStreams(uv + offB, t, curPri, curSec, curDeep).b;
      vec3 refrCol = vec3(sR, sG, sB) * 1.45;

      // Extra incandescent bezel ignition right as the diagonal elemental wave hits this pill!
      float waveHit = waveActive ? exp(-pow(waveDelta / 0.065, 2.0)) * waveEnv : 0.0;

      // Top-edge specular glass glint + chromatic Fresnel corner highlight
      float topSpec = (1.0 - smoothstep(-0.85, 0.35, g.y)) * (0.55 + 0.45 * meta.y);
      vec3 fresCol = mix(curPri, curSec, 0.5 + 0.5 * g.x) * (0.65 + 0.55 * meta.y + waveHit * 1.1)
                   + refrCol * (0.75 + 0.5 * uDark)
                   + uElHot * (topSpec * 0.42 + waveHit * 0.95);

      float bAmt = bevelMask * mix(0.24, 0.92, uDark) * (0.65 + 0.55 * meta.y + waveHit * 0.85);
      float aAmt = outerAura * (0.14 + 0.34 * stream.a + 0.24 * meta.y + waveHit * 0.65) * mix(0.18, 0.65, uDark);

      scRgb += fresCol * bAmt + mix(curPri, curSec, 0.35) * aAmt;
      scA = clamp(scA + bAmt * 0.72 + aAmt * 0.55, 0.0, 0.96);

      // Selective HDR Bloom feeds ONLY the luminous glass rim refraction & active corner highlights!
      bloomRgb += fresCol * (bAmt * mix(0.18, 1.15, uDark)) + mix(curPri, curSec, 0.4) * (aAmt * mix(0.10, 0.68, uDark));
    }
  }

  // On Warm Paper, keep strictly non-muddy tinted color without dark premultiply halos
  outColor = vec4(scRgb, scA);
  outBloom = vec4(bloomRgb, clamp(max(bloomRgb.r, max(bloomRgb.g, bloomRgb.b)), 0.0, 1.0));
}`,Bt=`#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uOff;
out vec4 fragColor;
void main() {
  vec2 d = uTexel * uOff;
  vec4 c = texture(uTex, vUv) * 0.25;
  c += texture(uTex, vUv + vec2( d.x,  d.y)) * 0.1875;
  c += texture(uTex, vUv + vec2(-d.x,  d.y)) * 0.1875;
  c += texture(uTex, vUv + vec2( d.x, -d.y)) * 0.1875;
  c += texture(uTex, vUv + vec2(-d.x, -d.y)) * 0.1875;
  fragColor = c;
}`,Dt=`#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uB1;
uniform sampler2D uB2;
uniform sampler2D uB3;
uniform float uDark;
out vec4 fragColor;

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec4 sc = texture(uScene, vUv);
  vec3 b1 = texture(uB1, vUv).rgb;
  vec3 b2 = texture(uB2, vUv).rgb;
  vec3 b3 = texture(uB3, vUv).rgb;
  vec3 bloom = b1 * 0.42 + b2 * 0.55 + b3 * 0.65;

  if (uDark > 0.5) {
    vec3 hdr = sc.rgb + bloom * 0.85;
    vec3 col = aces(hdr);
    float bLum = max(bloom.r, max(bloom.g, bloom.b));
    float a = clamp(max(sc.a, bLum * 0.78), 0.0, 1.0);
    fragColor = vec4(col * a, a);
  } else {
    // Warm Paper: ultra-clean tinted editorial silk (zero grey muddiness!)
    vec3 rgb = clamp(sc.rgb, 0.0, 1.0);
    float a = clamp(sc.a, 0.0, 0.22);
    fragColor = vec4(rgb * a, a);
  }
}`,Ie=class{constructor(){if(this.cv=document.createElement("canvas"),this.cv.id="glass-field-gl",this.cv.setAttribute("aria-hidden","true"),Object.assign(this.cv.style,{position:"fixed",inset:"0",width:"100vw",height:"100vh",pointerEvents:"none",zIndex:"0"}),document.body.prepend(this.cv),this.gl=this.cv.getContext("webgl2",{alpha:!0,premultipliedAlpha:!0,antialias:!1,depth:!1,stencil:!1,powerPreference:"high-performance"}),this.ok=!1,!this.gl)return;let e=this.gl;this.halfFloat=!!e.getExtension("EXT_color_buffer_float"),this.internalFmt=this.halfFloat?e.RGBA16F:e.RGBA8,this.texType=this.halfFloat?e.HALF_FLOAT:e.UNSIGNED_BYTE;let o=(a,n)=>{let l=e.createShader(a);if(e.shaderSource(l,n),e.compileShader(l),!e.getShaderParameter(l,e.COMPILE_STATUS))throw new Error("GlassFieldGL shader error: "+e.getShaderInfoLog(l));return l},t=(a,n)=>{let l=e.createProgram();if(e.attachShader(l,o(e.VERTEX_SHADER,a)),e.attachShader(l,o(e.FRAGMENT_SHADER,n)),e.linkProgram(l),!e.getProgramParameter(l,e.LINK_STATUS))throw new Error("GlassFieldGL link error: "+e.getProgramInfoLog(l));return l};this.prScene=t(He,Pt),this.prKawase=t(He,Bt),this.prComp=t(He,Dt),this.vao=e.createVertexArray(),e.bindVertexArray(this.vao);let s=e.createBuffer();e.bindBuffer(e.ARRAY_BUFFER,s),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,2,e.FLOAT,!1,0,0),e.bindVertexArray(null);let i=(a,n)=>{let l={};for(let p of n)l[p]=e.getUniformLocation(a,p);return l};this.uScene=i(this.prScene,["uRes","uTime","uDark","uSolo","uElPri","uElSec","uElDeep","uElHot","uWaveU","uPrevPri","uPrevSec","uPrevDeep","uPillCount"]),this.uScene.uPills=e.getUniformLocation(this.prScene,"uPills[0]"),this.uScene.uPillMeta=e.getUniformLocation(this.prScene,"uPillMeta[0]"),this.uKawase=i(this.prKawase,["uTex","uTexel","uOff"]),this.uComp=i(this.prComp,["uScene","uB1","uB2","uB3","uDark"]),this.dark=!1,this.solo=!1,this.stepped=!1,this.el={id:"arcane",pri:[.64,.22,1],sec:[.95,.34,1],deep:[.3,.06,.64],hot:[1,.94,1]},this.prevEl={pri:[...this.el.pri],sec:[...this.el.sec],deep:[...this.el.deep]},this.waveStart=-1,this.waveDur=580,this.waveFreeze=null,this.pillData=new Float32Array(16*4),this.pillMeta=new Float32Array(16*4),this.pillCount=0,this.pillNodes=[],this.rectsDirty=!0,this.w=0,this.h=0,this.cssW=1,this.cssH=1,this.targets=null,this.t0=performance.now(),this.ok=!0,this._bindEvents(),this._resize(),this._start()}_bindEvents(){let e=()=>{this.rectsDirty=!0};window.addEventListener("scroll",e,{passive:!0}),window.addEventListener("resize",()=>{this._resize(),this.rectsDirty=!0},{passive:!0})}trackPills(e){this.pillNodes=[...e].filter(Boolean),this.rectsDirty=!0}setElement(e,{wave:o=!1}={}){e&&(o&&this.el&&e.id!==this.el.id&&(this.prevEl={pri:[...this.el.pri],sec:[...this.el.sec],deep:[...this.el.deep]},this.waveStart=performance.now(),this.waveFreeze=null,this.rectsDirty=!0),this.el=e)}triggerWave(e=null,o=null){e&&(this.prevEl={pri:[...e.pri],sec:[...e.sec],deep:[...e.deep]}),this.waveFreeze=typeof o=="number"?o:null,this.waveStart=performance.now(),this.rectsDirty=!0}setTheme(e){this.dark=!!e}setSolo(e){this.solo=!!e}_makeTex(e,o){let t=this.gl,s=t.createTexture();return t.bindTexture(t.TEXTURE_2D,s),t.texImage2D(t.TEXTURE_2D,0,this.internalFmt,e,o,0,t.RGBA,this.texType,null),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MIN_FILTER,t.LINEAR),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MAG_FILTER,t.LINEAR),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_S,t.CLAMP_TO_EDGE),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_T,t.CLAMP_TO_EDGE),s}_makeFbo(e){let o=this.gl,t=o.createFramebuffer();o.bindFramebuffer(o.FRAMEBUFFER,t);let s=[];return e.forEach((i,a)=>{o.framebufferTexture2D(o.FRAMEBUFFER,o.COLOR_ATTACHMENT0+a,o.TEXTURE_2D,i,0),s.push(o.COLOR_ATTACHMENT0+a)}),o.drawBuffers(s),o.bindFramebuffer(o.FRAMEBUFFER,null),t}_destroyTargets(){if(!this.targets)return;let e=this.gl;for(let o of Object.keys(this.targets)){let t=this.targets[o];t.fbo&&e.deleteFramebuffer(t.fbo),t.tex&&e.deleteTexture(t.tex),t.tex2&&e.deleteTexture(t.tex2)}this.targets=null}_resize(){if(!this.ok)return;this.cssW=Math.max(1,window.innerWidth),this.cssH=Math.max(1,window.innerHeight);let e=Math.min(1,window.devicePixelRatio||1),o=Math.max(64,Math.round(this.cssW*e)),t=Math.max(64,Math.round(this.cssH*e));if(o===this.w&&t===this.h&&this.targets)return;this.w=o,this.h=t,this.cv.width=o,this.cv.height=t,this._destroyTargets();let s=this._makeTex(o,t),i=this._makeTex(o,t),a=Math.max(16,o>>1),n=Math.max(16,t>>1),l=Math.max(8,o>>2),p=Math.max(8,t>>2),v=Math.max(4,o>>3),w=Math.max(4,t>>3),r=this._makeTex(a,n),y=this._makeTex(l,p),x=this._makeTex(v,w);this.targets={scene:{fbo:this._makeFbo([s,i]),tex:s,tex2:i,w:o,h:t},b1:{fbo:this._makeFbo([r]),tex:r,w:a,h:n},b2:{fbo:this._makeFbo([y]),tex:y,w:l,h:p},b3:{fbo:this._makeFbo([x]),tex:x,w:v,h:w}}}_syncPills(){if(!this.rectsDirty)return;this.rectsDirty=!1;let e=0,o=this.cssH,t=this.cssW;for(let s=0;s<this.pillNodes.length&&e<16;s++){let i=this.pillNodes[s];if(!i||!i.isConnected)continue;let a=i.getBoundingClientRect();if(a.width<12||a.height<10||a.bottom<-40||a.top>o+40||a.right<-40||a.left>t+40)continue;let n=e*4;this.pillData[n]=a.left+a.width*.5,this.pillData[n+1]=a.top+a.height*.5,this.pillData[n+2]=a.width*.5,this.pillData[n+3]=a.height*.5;let l=Math.min(a.height*.5,Number(i.dataset.glassRad)||18),p=i.classList.contains("on")||i.classList.contains("lit")||i.classList.contains("checked")||i.classList.contains("charging")?1:.45;this.pillMeta[n]=l,this.pillMeta[n+1]=p,this.pillMeta[n+2]=1,this.pillMeta[n+3]=0,e++}this.pillCount=e}_kawasePass(e,o,t,s,i){let a=this.gl;a.bindFramebuffer(a.FRAMEBUFFER,o.fbo),a.viewport(0,0,o.w,o.h),a.useProgram(this.prKawase),a.activeTexture(a.TEXTURE0),a.bindTexture(a.TEXTURE_2D,e),a.uniform1i(this.uKawase.uTex,0),a.uniform2f(this.uKawase.uTexel,1/t,1/s),a.uniform1f(this.uKawase.uOff,i),a.drawArrays(a.TRIANGLES,0,3)}_render(e){if(!this.ok||!this.targets||document.hidden)return;this._syncPills();let o=this.gl,t=this.targets,s=(e-this.t0)*.001;this.stepped&&(s=Math.floor(s*12)/12),o.bindVertexArray(this.vao),o.disable(o.BLEND),o.bindFramebuffer(o.FRAMEBUFFER,t.scene.fbo),o.viewport(0,0,t.scene.w,t.scene.h),o.useProgram(this.prScene);let i=this.uScene;o.uniform2f(i.uRes,this.cssW,this.cssH),o.uniform1f(i.uTime,s),o.uniform1f(i.uDark,this.dark?1:0),o.uniform1f(i.uSolo,this.solo?1:0),o.uniform3fv(i.uElPri,this.el.pri),o.uniform3fv(i.uElSec,this.el.sec),o.uniform3fv(i.uElDeep,this.el.deep),o.uniform3fv(i.uElHot,this.el.hot);let a=-1;if(typeof this.waveFreeze=="number")a=this.waveFreeze;else if(this.waveStart>=0){let n=(e-this.waveStart)/this.waveDur;n>=1?this.waveStart=-1:n>=0&&(a=1-Math.pow(1-n,2.2))}o.uniform1f(i.uWaveU,a),o.uniform3fv(i.uPrevPri,this.prevEl.pri),o.uniform3fv(i.uPrevSec,this.prevEl.sec),o.uniform3fv(i.uPrevDeep,this.prevEl.deep),o.uniform1i(i.uPillCount,this.pillCount),o.uniform4fv(i.uPills,this.pillData),o.uniform4fv(i.uPillMeta,this.pillMeta),o.drawArrays(o.TRIANGLES,0,3),this._kawasePass(t.scene.tex2,t.b1,t.scene.w,t.scene.h,1.25),this._kawasePass(t.b1.tex,t.b2,t.b1.w,t.b1.h,1.75),this._kawasePass(t.b2.tex,t.b3,t.b2.w,t.b2.h,2.25),o.bindFramebuffer(o.FRAMEBUFFER,null),o.viewport(0,0,this.w,this.h),o.clearColor(0,0,0,0),o.clear(o.COLOR_BUFFER_BIT),o.useProgram(this.prComp),o.activeTexture(o.TEXTURE0),o.bindTexture(o.TEXTURE_2D,t.scene.tex),o.uniform1i(this.uComp.uScene,0),o.activeTexture(o.TEXTURE1),o.bindTexture(o.TEXTURE_2D,t.b1.tex),o.uniform1i(this.uComp.uB1,1),o.activeTexture(o.TEXTURE2),o.bindTexture(o.TEXTURE_2D,t.b2.tex),o.uniform1i(this.uComp.uB2,2),o.activeTexture(o.TEXTURE3),o.bindTexture(o.TEXTURE_2D,t.b3.tex),o.uniform1i(this.uComp.uB3,3),o.uniform1f(this.uComp.uDark,this.dark?1:0),o.drawArrays(o.TRIANGLES,0,3),o.bindVertexArray(null)}_start(){let e=0,o=t=>{t-e>450&&(this.rectsDirty=!0,e=t),this._render(t),requestAnimationFrame(o)};requestAnimationFrame(o)}};var me={arcane:{id:"arcane",label:"Arcane",aura:"arcane",sfx:"arcane",pri:[.64,.22,1],sec:[.95,.34,1],deep:[.3,.06,.64],hot:[1,.94,1],ink:[.16,.05,.28],hex:{pri:"#a84dff",sec:"#f056ff",light:"#f0c4ff",deep:"#4c129e",darkInk:"#18082e",sparks:["#a84dff","#f056ff","#e4b6ff","#ffffff"],ring:"#f0c4ff",ringOut:"#9c2eff",boltMid:"#e8b6ff",boltOut:"#7e22ff",boltDark:"#d874ff",slash:"#a83dff",slashMid:"#f486ff",cubeRim:"#d874ff",crest0:"#f2c4ff",crest1:"#a83dff",crest2:"#5812b8"},crystal:{f0D:"#df8cff",f0L:"#cc66ff",f1D:"#9a36f0",f1L:"#8020d8",f2D:"#4c1288",f2L:"#3a0c6e",f3D:"#2d0a56",f3L:"#240748",f4D:"#6e20c4",f4L:"#5814a8",f5D:"#f8dcff",f5L:"#efc6ff",t0D:"#fff2ff",t0L:"#f7d8ff",t1D:"#b850ff",t1L:"#9c34f2",t2D:"#4c1494",t2L:"#400e7e",glow:"#d45cff",glint:"#e69cff",runeD:"rgba(238, 198, 255, 0.78)",runeL:"rgba(138, 52, 214, 0.62)",lineD:"rgba(212, 152, 255, 0.54)",lineL:"rgba(148, 62, 224, 0.46)",innerD:"rgba(196, 128, 255, 0.36)",innerL:"rgba(156, 76, 228, 0.34)",nodeD:"rgba(236, 196, 255, 0.70)",nodeL:"rgba(154, 62, 232, 0.60)"},zCleave:{g0:"#9c28ff",g1:"#f062ff",g2:"#6a12d8",glow:"#d454ff",ink:"#1a062c",whipD:"#f8d2ff",whipL:"#a838ff"}},thunder:{id:"thunder",label:"Thunder",aura:"volt",sfx:"cyan",pri:[.08,.9,.96],sec:[1,.76,.16],deep:[.05,.32,.56],hot:[1,.99,.88],ink:[.05,.18,.24],hex:{pri:"#24f0ff",sec:"#ffca2c",light:"#c2fcff",deep:"#0e4c86",darkInk:"#091826",sparks:["#24f0ff","#ffca2c","#98f8ff","#ffffff"],ring:"#b8fcff",ringOut:"#1698ff",boltMid:"#c4fbff",boltOut:"#1688ff",boltDark:"#38f2ff",slash:"#1698ff",slashMid:"#ffcf38",cubeRim:"#38f2ff",crest0:"#e2ffff",crest1:"#24dcff",crest2:"#0e58b8"},crystal:{f0D:"#9efcff",f0L:"#62e8ff",f1D:"#18a8f0",f1L:"#1084d8",f2D:"#0d4488",f2L:"#0a3670",f3D:"#07224d",f3L:"#051a3c",f4D:"#1c78c8",f4L:"#1462b0",f5D:"#fff6c4",f5L:"#ffe68c",t0D:"#ffffff",t0L:"#e6fcff",t1D:"#38dcff",t1L:"#18b4f0",t2D:"#0d4288",t2L:"#0a3674",glow:"#28f0ff",glint:"#9ef8ff",runeD:"rgba(196, 250, 255, 0.82)",runeL:"rgba(14, 124, 178, 0.68)",lineD:"rgba(92, 236, 255, 0.56)",lineL:"rgba(14, 148, 198, 0.48)",innerD:"rgba(255, 212, 92, 0.40)",innerL:"rgba(218, 148, 18, 0.38)",nodeD:"rgba(255, 224, 120, 0.78)",nodeL:"rgba(20, 148, 198, 0.65)"},zCleave:{g0:"#ff8c12",g1:"#ffd838",g2:"#ff5c10",glow:"#ffaa18",ink:"#1a0c04",whipD:"#fff6ba",whipL:"#ffae18"}},solar:{id:"solar",label:"Solar",aura:"solar",sfx:"solar",pri:[1,.22,.3],sec:[1,.72,.14],deep:[.48,.04,.14],hot:[1,.96,.84],ink:[.22,.04,.08],hex:{pri:"#ff3454",sec:"#ffbe2e",light:"#ffe0a8",deep:"#7a0c26",darkInk:"#240810",sparks:["#ff3454","#ffbe2e","#ff8c42","#ffffff"],ring:"#ffe0a8",ringOut:"#e8194a",boltMid:"#ffe294",boltOut:"#e8194a",boltDark:"#ff6438",slash:"#e8194a",slashMid:"#ffbe2e",cubeRim:"#ff7040",crest0:"#fff0b8",crest1:"#ff5a30",crest2:"#a80c30"},crystal:{f0D:"#ffcf70",f0L:"#ffb048",f1D:"#ff3856",f1L:"#e62044",f2D:"#8a0e2c",f2L:"#6e0a22",f3D:"#4a0618",f3L:"#3a0412",f4D:"#c81c40",f4L:"#a61432",f5D:"#fff0c2",f5L:"#ffe09a",t0D:"#fff6dc",t0L:"#ffedd0",t1D:"#ff5a3c",t1L:"#e83828",t2D:"#7a0a24",t2L:"#62081c",glow:"#ff4258",glint:"#ffd888",runeD:"rgba(255, 224, 174, 0.82)",runeL:"rgba(196, 32, 64, 0.66)",lineD:"rgba(255, 134, 112, 0.56)",lineL:"rgba(214, 42, 74, 0.48)",innerD:"rgba(255, 198, 78, 0.40)",innerL:"rgba(222, 128, 22, 0.36)",nodeD:"rgba(255, 218, 124, 0.78)",nodeL:"rgba(214, 42, 74, 0.64)"},zCleave:{g0:"#e8194a",g1:"#ffbe2e",g2:"#ff4a18",glow:"#ff5432",ink:"#22060c",whipD:"#ffe8a2",whipL:"#e82848"}}},mt=["arcane","thunder","solar"],xt="arcane",zt=new Set;function ut(){return me[xt]||me.arcane}function Ge(L){let e=me[L]?L:"arcane";xt=e;let o=me[e];for(let t of zt)t(o,e);return o}var bt={solar:{top:"#fffef2",mid:"#ffcf33",bot:"#ff2b55",stroke:"#171122",shadow:"#e5134d"},cyan:{top:"#ffffff",mid:"#78f2ff",bot:"#1e78ff",stroke:"#0c1830",shadow:"#1b85f0"},thunder:{top:"#ffffff",mid:"#ffdf5c",bot:"#18c8ff",stroke:"#0d162c",shadow:"#e89614"},spectral:{top:"#f4fffb",mid:"#3cf0b4",bot:"#7b4dff",stroke:"#151930",shadow:"#7b4dff"},arcane:{top:"#ffffff",mid:"#f08cff",bot:"#7822e8",stroke:"#160a2a",shadow:"#c434ff"},impact:{top:"#ffffff",mid:"#ffe478",bot:"#ff1f4a",stroke:"#110c1c",shadow:"#110c1c"},overdrive:{top:"#ffffff",mid:"#fff08a",bot:"#ff2442",stroke:"#120b1c",shadow:"#ff9618"}},It=0;function gt(L,{x:e="50%",y:o="14%",palette:t="solar",size:s=30,tilt:i=-11,zIndex:a=20}={}){let n=bt[t]||bt.solar,l="sfx-g-"+ ++It,p=[...L],v=Math.max(130,p.length*s*1.12+56),w=s*2.2,r=document.createElement("div");r.className="sfx-pop",Object.assign(r.style,{position:"absolute",left:typeof e=="number"?e+"px":e,top:typeof o=="number"?o+"px":o,width:v+"px",height:w+"px",marginLeft:-v/2+"px",marginTop:-w/2+"px",pointerEvents:"none",zIndex:String(a),transformOrigin:"50% 60%"});let y=p.map((u,d)=>{let h="\u30A1\u30A3\u30A5\u30A7\u30A9\u30C3\u30E3\u30E5\u30E7\u30FB".includes(u),M=u==="!"||u==="\uFF01",c=(d%2===0?-2:2.2)+(h?3.2:0)-(M?2.5:0),b=h?s*.78:M?s*1.16:s*(1+(d===0?.14:0));return`<tspan dx="${(d===0?0:-s*.05).toFixed(1)}" dy="${c.toFixed(1)}" font-size="${b.toFixed(1)}">${u}</tspan>`}).join(""),x=v/2,f=w*.62,k=`font-family="'Noto Sans CJK JP Black', 'Noto Sans CJK JP', 'Noto Sans JP', 'Hiragino Kaku Gothic StdN', ui-sans-serif, system-ui, sans-serif" font-weight="900" font-style="italic" text-anchor="middle"`;return r.innerHTML=`<svg width="${v}" height="${w}" viewBox="0 0 ${v} ${w}" overflow="visible" aria-hidden="true">
    <defs>
      <linearGradient id="${l}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${n.top}"/>
        <stop offset="50%" stop-color="${n.mid}"/>
        <stop offset="100%" stop-color="${n.bot}"/>
      </linearGradient>
    </defs>
    <g transform="translate(${x}, ${f}) skewX(-12) rotate(${i})">
      <text x="5" y="6" ${k} fill="${n.shadow}" stroke="${n.stroke}" stroke-width="${(s*.26).toFixed(1)}" stroke-linejoin="round" paint-order="stroke fill" opacity="0.94">${y}</text>
      <text x="0" y="0" ${k} fill="url(#${l})" stroke="${n.stroke}" stroke-width="${(s*.22).toFixed(1)}" stroke-linejoin="round" paint-order="stroke fill">${y}</text>
    </g>
  </svg>`,r}function vt(L,e,o={}){let{dur:t=780,scale:s=1}=o,i=gt(e,o);L.appendChild(i);let a=i.animate([{opacity:0,transform:`scale(${.35*s}, ${1.55*s}) translateY(10px)`},{opacity:1,transform:`scale(${1.18*s}, ${.88*s}) translateY(-4px)`,offset:.14},{opacity:1,transform:`scale(${.98*s}, ${1.03*s}) translate(-2px, -2px)`,offset:.28},{opacity:1,transform:`scale(${1.02*s}, ${.99*s}) translate(2px, -4px)`,offset:.48},{opacity:1,transform:`scale(${1*s}) translateY(-6px)`,offset:.72},{opacity:0,transform:`scale(${1.12*s}, ${.86*s}) translateY(-16px)`}],{duration:t,easing:"cubic-bezier(0.16, 1, 0.3, 1)",fill:"forwards"});return a.onfinish=()=>i.remove(),i}function wt(L,e,o={}){let{tremble:t=2.2,scale:s=1}=o,i=gt(e,{zIndex:14,...o});L.appendChild(i),i.animate([{opacity:0,transform:`scale(${.4*s}, ${1.5*s}) translateY(12px)`},{opacity:1,transform:`scale(${1.15*s}, ${.92*s}) translateY(-3px)`,offset:.55},{opacity:1,transform:`scale(${s}) translateY(0)`}],{duration:240,easing:"cubic-bezier(0.16, 1, 0.3, 1)",fill:"forwards"});let a=i.animate([{transform:`scale(${s}) translate(${-t}px, ${-t*.6}px)`},{transform:`scale(${s*1.04}) translate(${t}px, ${t*.5}px)`},{transform:`scale(${s*.99}) translate(${-t*.6}px, ${t*.7}px)`},{transform:`scale(${s*1.03}) translate(${t*.8}px, ${-t*.5}px)`}],{duration:190,iterations:1/0,delay:230,easing:"steps(2)"});return{el:i,remove(){a.cancel(),i.remove()}}}var Ot={lv1:"sounds/lv1-ignite.wav",lv2:"sounds/lv2-overclock.wav",lv3:"sounds/lv3-max.wav",lv3Alt:"sounds/lv3-max-alt.wav",aura:"sounds/aura-storm.wav",bolt1:"sounds/bolt-1.wav",bolt2:"sounds/bolt-2.wav",bolt3:"sounds/bolt-3.wav",flash:"sounds/flash-step.wav",beamDeadlock:"sounds/beam-deadlock.wav",beamSweep:"sounds/beam-sweep.wav",beamPush:"sounds/beam-push.wav",beamBreak:"sounds/beam-break.wav",beamBreakAlt:"sounds/beam-break-alt.wav",sealAwake:"sounds/seal-awake.wav",sealImplode:"sounds/seal-implode.wav",sealDetonate:"sounds/seal-detonate.wav",sealEmbers:"sounds/seal-embers.wav",toggleFlashStep:"sounds/toggle-flashstep.wav",toggleBoom:"sounds/toggle-boom.wav",toggleLock:"sounds/toggle-lock.wav",toggleOff:"sounds/toggle-off.wav",parryClang:"sounds/parry-clang.wav",parryCrush:"sounds/parry-crush.wav",parryChain:"sounds/parry-chain.wav",dropHover:"sounds/drop-hover.wav",dropImpact:"sounds/drop-impact.wav",dropVerify:"sounds/drop-verify.wav"},Ve=class{constructor(){this.ctx=null,this.muted=!1,this.noiseBuf=null,this.onEvent=null,this.buffers=new Map,this._loading=!1,this._boltIdx=0}_emit(e,...o){this.onEvent&&this.onEvent(e,...o)}_loadSamples(e){if(!(this._loading||!e||typeof fetch!="function")){this._loading=!0;for(let[o,t]of Object.entries(Ot))fetch(new URL(t.replace(/^sounds\//,""),this.base||new URL("sounds/",document.baseURI))).then(s=>s.ok?s.arrayBuffer():null).then(s=>s?e.decodeAudioData(s):null).then(s=>{s&&this.buffers.set(o,s)}).catch(()=>{})}}_playSample(e,{vol:o=.72,rate:t=1}={}){let s=this.ensure();if(!s)return!1;let i=this.buffers.get(e);if(!i)return!1;let a=s.createBufferSource();a.buffer=i,a.playbackRate.value=t;let n=s.createGain();return n.gain.value=o,a.connect(n).connect(s.destination),a.start(s.currentTime),!0}ensure(){if(this.muted)return null;if(!this.ctx){let e=window.AudioContext||window.webkitAudioContext;if(!e)return null;this.ctx=new e,this._loadSamples(this.ctx)}if(this.ctx.state==="suspended"&&this.ctx.resume().catch(()=>{}),!this.noiseBuf&&this.ctx){let e=this.ctx.sampleRate,o=this.ctx.createBuffer(1,e*1.2,e),t=o.getChannelData(0);for(let s=0;s<t.length;s++)t[s]=Math.random()*2-1;this.noiseBuf=o}return this.ctx}unleash(){if(this._emit("unleash"),this._playSample("lv3Alt",{vol:.72,rate:1.04}))return;let e=this.ensure();if(!e)return;let o=e.currentTime,t=e.createOscillator(),s=e.createGain();t.type="sawtooth",t.frequency.setValueAtTime(175,o),t.frequency.exponentialRampToValueAtTime(34,o+.34),s.gain.setValueAtTime(.28,o),s.gain.exponentialRampToValueAtTime(.001,o+.38);let i=e.createBiquadFilter();i.type="lowpass",i.frequency.setValueAtTime(420,o),t.connect(i).connect(s).connect(e.destination),t.start(o),t.stop(o+.4);let a=e.createBufferSource();a.buffer=this.noiseBuf;let n=e.createBiquadFilter();n.type="bandpass",n.frequency.setValueAtTime(1800,o),n.frequency.exponentialRampToValueAtTime(280,o+.25);let l=e.createGain();l.gain.setValueAtTime(.24,o),l.gain.exponentialRampToValueAtTime(.001,o+.28),a.connect(n).connect(l).connect(e.destination),a.start(o),a.stop(o+.3)}crackle(e=1){this._emit("crackle",e);let o=["bolt1","bolt2","bolt3"],t=o[this._boltIdx++%o.length];if(this._playSample(t,{vol:.36,rate:.94+Math.random()*.14*e}))return;let s=this.ensure();if(!s)return;let i=s.currentTime,a=s.createBufferSource();a.buffer=this.noiseBuf;let n=s.createBiquadFilter();n.type="bandpass",n.frequency.setValueAtTime(2400*e,i),n.Q.value=3.2;let l=s.createGain();l.gain.setValueAtTime(.08,i),l.gain.exponentialRampToValueAtTime(.001,i+.065),a.connect(n).connect(l).connect(s.destination),a.start(i),a.stop(i+.07)}beamSweep(e=1){this._emit("beamSweep",e),!this._playSample("beamSweep",{vol:.44,rate:.92+e*.16})&&this.crackle(e)}beamPush(){this._emit("beamPush"),!this._playSample("beamPush",{vol:.78})&&this.levelUp(2)}beamBreak(){this._emit("beamBreak"),!this._playSample("beamBreak",{vol:.92})&&this.levelUp(3)}sealAwake(){this._emit("sealAwake"),!this._playSample("sealAwake",{vol:.72})&&this.levelUp(1)}sealImplode(){this._emit("sealImplode"),!this._playSample("sealImplode",{vol:.78})&&this.sealPulse(.75)}sealDetonate(){this._emit("sealDetonate"),!this._playSample("sealDetonate",{vol:.94})&&this.unleash()}toggleFlashStep(){this._emit("toggleFlashStep"),!this._playSample("toggleFlashStep",{vol:.78})&&this.flashStep(!0)}toggleBoom(){this._emit("toggleBoom"),!this._playSample("toggleBoom",{vol:.88})&&this.levelUp(2)}toggleOff(){this._emit("toggleOff"),!this._playSample("toggleOff",{vol:.72})&&this.flashStep(!1)}parryClang(){this._emit("parryClang"),!this._playSample("parryClang",{vol:.84})&&this.crackle(1.5)}parryCrush(){this._emit("parryCrush"),!this._playSample("parryCrush",{vol:.9})&&this.shatter()}parryChain(){this._emit("parryChain"),!this._playSample("parryChain",{vol:.94})&&this.levelUp(3)}dropHover(){this._emit("dropHover"),!this._playSample("dropHover",{vol:.78})&&this.sealImplode()}dropImpact(){this._emit("dropImpact"),!this._playSample("dropImpact",{vol:.95})&&this.unleash()}dropVerify(){this._emit("dropVerify"),!this._playSample("dropVerify",{vol:.86})&&this.parryClang()}levelUp(e){if(this._emit("levelUp",e),e===1&&this._playSample("lv1",{vol:.72})||e===2&&this._playSample("lv2",{vol:.8})||e===3&&this._playSample("lv3",{vol:.9}))return;let o=this.ensure();if(!o)return;let t=o.currentTime;(e===1?[523.25,659.25]:e===2?[659.25,880]:[587.33,880,1174.66,1760]).forEach((i,a)=>{let n=o.createOscillator(),l=o.createGain();n.type=e===3?"triangle":"sine",n.frequency.setValueAtTime(i,t+a*.035),e===3&&n.frequency.exponentialRampToValueAtTime(i*1.015,t+.45),l.gain.setValueAtTime(e===3?.12:.09,t+a*.035),l.gain.exponentialRampToValueAtTime(.001,t+(e===3?.55:.22)+a*.035),n.connect(l).connect(o.destination),n.start(t+a*.035),n.stop(t+.65)}),e===3&&this.unleash()}shatter(){let e=this.ensure();if(!e)return;let o=e.currentTime;[1920,2640,3380,4120].forEach((t,s)=>{let i=e.createOscillator(),a=e.createGain();i.type="sine",i.frequency.setValueAtTime(t,o+s*.018),i.frequency.exponentialRampToValueAtTime(t*.72,o+.18+s*.018),a.gain.setValueAtTime(.07,o+s*.018),a.gain.exponentialRampToValueAtTime(.001,o+.2+s*.018),i.connect(a).connect(e.destination),i.start(o+s*.018),i.stop(o+.24)}),this.slash(1.15)}puff(){let e=this.ensure();if(!e)return;let o=e.currentTime,t=e.createBufferSource();t.buffer=this.noiseBuf;let s=e.createBiquadFilter();s.type="lowpass",s.frequency.setValueAtTime(900,o),s.frequency.exponentialRampToValueAtTime(220,o+.22);let i=e.createGain();i.gain.setValueAtTime(.11,o),i.gain.exponentialRampToValueAtTime(.001,o+.24),t.connect(s).connect(i).connect(e.destination),t.start(o),t.stop(o+.25)}flashStep(e){if(this._emit("flashStep",e),this._playSample("flash",{vol:.72,rate:e?1.04:.92}))return;let o=this.ensure();if(!o)return;let t=o.currentTime,s=o.createOscillator(),i=o.createGain();s.type="sine",s.frequency.setValueAtTime(e?540:1280,t),s.frequency.exponentialRampToValueAtTime(e?1960:420,t+.085),i.gain.setValueAtTime(.13,t),i.gain.exponentialRampToValueAtTime(.001,t+.11),s.connect(i).connect(o.destination),s.start(t),s.stop(t+.12),this.crackle(1.4)}slash(e=1){let o=this.ensure();if(!o)return;let t=o.currentTime,s=o.createBufferSource();s.buffer=this.noiseBuf;let i=o.createBiquadFilter();i.type="bandpass",i.Q.value=2.4,i.frequency.setValueAtTime(3600*e,t),i.frequency.exponentialRampToValueAtTime(620*e,t+.14);let a=o.createGain();a.gain.setValueAtTime(.16,t),a.gain.exponentialRampToValueAtTime(.001,t+.16),s.connect(i).connect(a).connect(o.destination),s.start(t),s.stop(t+.18)}homing(){let e=this.ensure();if(!e)return;let o=e.currentTime,t=e.createOscillator(),s=e.createGain();t.type="triangle",t.frequency.setValueAtTime(920,o),t.frequency.exponentialRampToValueAtTime(1640,o+.24),s.gain.setValueAtTime(.08,o),s.gain.exponentialRampToValueAtTime(.001,o+.27),t.connect(s).connect(e.destination),t.start(o),t.stop(o+.28)}jab(){let e=this.ensure();if(!e)return;let o=e.currentTime,t=e.createOscillator(),s=e.createGain();t.type="triangle",t.frequency.setValueAtTime(480+Math.random()*240,o),t.frequency.exponentialRampToValueAtTime(160,o+.04),s.gain.setValueAtTime(.06,o),s.gain.exponentialRampToValueAtTime(.001,o+.045),t.connect(s).connect(e.destination),t.start(o),t.stop(o+.05)}sealPulse(e){let o=this.ensure();if(!o)return;let t=o.currentTime,s=o.createOscillator(),i=o.createGain();s.type="sine";let a=220+e*540;s.frequency.setValueAtTime(a,t),s.frequency.exponentialRampToValueAtTime(a*1.18,t+.09),i.gain.setValueAtTime(.06+e*.05,t),i.gain.exponentialRampToValueAtTime(.001,t+.11),s.connect(i).connect(o.destination),s.start(t),s.stop(t+.12)}cutIn(){let e=this.ensure();if(!e)return;let o=e.currentTime;[440,659.25,1108.73,1760].forEach((t,s)=>{let i=e.createOscillator(),a=e.createGain();i.type="sawtooth";let n=e.createBiquadFilter();n.type="lowpass",n.frequency.value=2600,i.frequency.setValueAtTime(t,o+s*.015),a.gain.setValueAtTime(.055,o+s*.015),a.gain.exponentialRampToValueAtTime(.001,o+.34),i.connect(n).connect(a).connect(e.destination),i.start(o+s*.015),i.stop(o+.36)})}elementShift(e="arcane"){this._emit("elementShift",e);let o=this.ensure();if(!o)return;let t=o.currentTime;if(e==="thunder"){let a=o.createOscillator(),n=o.createGain();a.type="sawtooth";let l=o.createBiquadFilter();l.type="bandpass",l.Q.value=3.2,l.frequency.setValueAtTime(2800,t),l.frequency.exponentialRampToValueAtTime(720,t+.14),a.frequency.setValueAtTime(2180,t),a.frequency.exponentialRampToValueAtTime(340,t+.09),a.frequency.exponentialRampToValueAtTime(1640,t+.22),n.gain.setValueAtTime(.14,t),n.gain.exponentialRampToValueAtTime(.001,t+.26),a.connect(l).connect(n).connect(o.destination),a.start(t),a.stop(t+.28),this.crackle(1.65),setTimeout(()=>this.crackle(1.25),70);return}if(e==="solar"){let a=o.createBufferSource();a.buffer=this.noiseBuf;let n=o.createBiquadFilter();n.type="bandpass",n.Q.value=1.6,n.frequency.setValueAtTime(340,t),n.frequency.exponentialRampToValueAtTime(2150,t+.14),n.frequency.exponentialRampToValueAtTime(520,t+.42);let l=o.createGain();l.gain.setValueAtTime(.001,t),l.gain.linearRampToValueAtTime(.22,t+.07),l.gain.exponentialRampToValueAtTime(.001,t+.44),a.connect(n).connect(l).connect(o.destination),a.start(t),a.stop(t+.46);let p=o.createOscillator(),v=o.createGain();p.type="sine",p.frequency.setValueAtTime(132,t),p.frequency.exponentialRampToValueAtTime(42,t+.3),v.gain.setValueAtTime(.26,t),v.gain.exponentialRampToValueAtTime(.001,t+.34),p.connect(v).connect(o.destination),p.start(t),p.stop(t+.36);return}[587.33,880,1318.51,1760].forEach((a,n)=>{let l=o.createOscillator(),p=o.createGain();l.type=n%2===0?"sine":"triangle",l.frequency.setValueAtTime(a*.996,t+n*.022),l.frequency.exponentialRampToValueAtTime(a*1.012,t+.36),p.gain.setValueAtTime(.001,t+n*.022),p.gain.linearRampToValueAtTime(.068-n*.01,t+n*.022+.035),p.gain.exponentialRampToValueAtTime(.001,t+.44),l.connect(p).connect(o.destination),l.start(t+n*.022),l.stop(t+.46)});let s=o.createOscillator(),i=o.createGain();s.type="sine",s.frequency.setValueAtTime(155,t),s.frequency.exponentialRampToValueAtTime(56,t+.32),i.gain.setValueAtTime(.18,t),i.gain.exponentialRampToValueAtTime(.001,t+.36),s.connect(i).connect(o.destination),s.start(t),s.stop(t+.38)}comboTick(e=1){let o=this.ensure();if(!o)return;let t=o.currentTime,s=[0,2,4,7,9,12,14,16,19,21,24],i=s[Math.min(s.length-1,Math.max(0,(e-1)%s.length))],a=e>11?1.25:1,n=440*Math.pow(2,i/12)*a,l=o.createOscillator(),p=o.createGain();if(l.type="triangle",l.frequency.setValueAtTime(n,t),l.frequency.exponentialRampToValueAtTime(n*1.12,t+.055),p.gain.setValueAtTime(.075,t),p.gain.exponentialRampToValueAtTime(.001,t+.085),l.connect(p).connect(o.destination),l.start(t),l.stop(t+.095),e>0&&e%5===0){let v=o.createOscillator(),w=o.createGain();v.type="sine",v.frequency.setValueAtTime(n*2,t),w.gain.setValueAtTime(.055,t),w.gain.exponentialRampToValueAtTime(.001,t+.16),v.connect(w).connect(o.destination),v.start(t),v.stop(t+.18)}}},pe=new Ve;var qe=`/* Aura Clash UI: the stylesheet every control's shadow root adopts.
   Made once from the original showcase page. .ac-body stands in for the page's <body>, so
   ".ac-body.dark" is Midnight theme and ".ac-body[data-el=thunder]" is the Thunder element. */
:host { display: block; position: relative; }
:host([hidden]) { display: none; }
.ac-body {
  font: 15px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans JP", sans-serif;
  color: var(--ink);
  -webkit-font-smoothing: antialiased;
}
.ac-body *, .ac-body *::before, .ac-body *::after { box-sizing: border-box; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.ac-body {
    --bg: #f6f1e7;
    --bg-grid: rgba(23, 18, 31, 0.035);
    --surface: #ffffff;
    --surface-sub: #efe8da;
    --ink: #17121f;
    --muted: #686074;
    --line: rgba(23, 18, 31, 0.14);
    --crimson: #e8194a;
    --gold: #ffbe2e;
    --gold-hi: #ffe98a;
    --cyan: #1fc8f0;
    --violet: #7b4dff;
    --emerald: #14d898;
    --pill-bg: #171c36;
    --shadow-ink: #17121f;
  }

  .ac-body.dark {
    --bg: #0b0d17;
    --bg-grid: rgba(145, 165, 255, 0.04);
    --surface: #15192b;
    --surface-sub: #101322;
    --ink: #f4f2fc;
    --muted: #9894b2;
    --line: rgba(255, 255, 255, 0.12);
    --pill-bg: #0d1020;
    --shadow-ink: #05060c;
  }

  * { box-sizing: border-box; }

  /* Header */

  /* Main showcase grid */

  .cell {
    position: relative;
    padding: 18px 0 16px;
    min-height: 340px;
    display: flex;
    flex-direction: column;
  }
  .cell.hot { z-index: 6; }
  .cell-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
  }
  .cell h2 {
    margin: 0;
    font-size: 14px;
    font-weight: 800;
    color: var(--ink);
  }
  .cell .move-tag {
    font-size: 11.5px;
    font-weight: 700;
    color: var(--muted);
    letter-spacing: 0.02em;
  }
  .stage {
    position: relative;
    flex: 1;
    display: grid;
    place-items: center;
    min-height: 245px;
  }
  .line {
    margin: 4px 0 0;
    min-height: 2.85em;
    line-height: 1.4;
    font-size: 13.5px;
    color: var(--muted);
    text-align: center;
  }

  /* =====================================================================
     01 \xB7 PRIMARY BUTTON (UNLEASH \u2014 FINISHING IMPACT FLASH)
     ===================================================================== */
  .unleash {
    position: relative;
    z-index: 3;
    font: inherit;
    font-size: 22px;
    font-weight: 900;
    font-style: italic;
    letter-spacing: 0.03em;
    color: #fff;
    background: linear-gradient(180deg, #ff335f 0%, #e5134d 58%, #bd0b3d 100%);
    border: 3px solid var(--shadow-ink);
    border-radius: 14px;
    padding: 14px 40px;
    box-shadow: 0 6px 0 var(--shadow-ink), inset 0 3px 0 rgba(255, 255, 255, 0.34), inset 0 -5px 0 rgba(0, 0, 0, 0.2);
    cursor: pointer;
    overflow: hidden;
    user-select: none;
    transition: transform 95ms cubic-bezier(.2, 1.6, .4, 1), box-shadow 95ms ease;
  }
  .unleash::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(112deg, transparent 20%, rgba(255,255,255,0.45) 48%, transparent 70%);
    transform: translateX(-130%);
    pointer-events: none;
  }
  .unleash.sheen::after {
    animation: btn-sheen 420ms ease-out forwards;
  }
  @keyframes btn-sheen {
    from { transform: translateX(-120%); }
    to   { transform: translateX(130%); }
  }
  .unleash.down {
    transform: translateY(5px) scale(1.06, 0.91);
    box-shadow: 0 1px 0 var(--shadow-ink), inset 0 -4px 0 rgba(0, 0, 0, 0.25);
  }
  .unleash.rebound {
    transform: translateY(-3px) scale(0.97, 1.05);
  }
  .unleash:focus-visible { outline: 3px solid var(--cyan); outline-offset: 5px; }

  /* =====================================================================
     02 \xB7 SLIDER (CONCEPT A \xB7 ESCALATING DUAL ENERGY BEAM CLASH)
     ===================================================================== */
  .clash-wrap {
    position: relative;
    width: min(440px, 88vw);
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .clash {
    position: relative;
    width: 100%;
    height: 196px;
    user-select: none;
  }
  .clash .rail {
    position: absolute;
    left: 16px;
    right: 16px;
    top: 98px;
    height: 28px;
    border: 3px solid var(--shadow-ink);
    border-radius: 999px;
    background: var(--pill-bg);
    box-shadow: 0 4.5px 0 var(--shadow-ink);
    z-index: 3;
    transition: box-shadow 160ms ease, border-color 160ms ease;
  }
  .ac-body.dark .clash .rail {
    border-color: rgba(255, 255, 255, 0.28);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.7);
  }
  .clash.ovp-cyan .rail {
    border-color: #78f2ff;
    box-shadow: 0 0 0 2.5px var(--shadow-ink), 0 4.5px 0 var(--shadow-ink), 0 0 26px rgba(40, 224, 255, 0.72);
    animation: clash-hum 0.10s steps(2) infinite;
  }
  .clash.ovp-red .rail {
    border-color: #ffe588;
    box-shadow: 0 0 0 2.5px var(--shadow-ink), 0 4.5px 0 var(--shadow-ink), 0 0 26px rgba(255, 148, 24, 0.75);
    animation: clash-hum 0.10s steps(2) infinite;
  }
  .clash.brk-cyan .rail {
    border-color: #ffffff;
    box-shadow: 0 0 0 3px var(--shadow-ink), 0 5px 0 var(--shadow-ink), 0 0 38px rgba(56, 228, 255, 0.96), 0 0 72px rgba(255, 200, 46, 0.65);
    animation: clash-hum-max 0.065s steps(2) infinite;
  }
  .clash.brk-red .rail {
    border-color: #ffffff;
    box-shadow: 0 0 0 3px var(--shadow-ink), 0 5px 0 var(--shadow-ink), 0 0 38px rgba(255, 190, 46, 0.96), 0 0 72px rgba(232, 25, 74, 0.75);
    animation: clash-hum-max 0.065s steps(2) infinite;
  }
  @keyframes clash-hum {
    0%   { transform: translate(-0.8px, -0.5px); }
    50%  { transform: translate(0.9px, 0.5px); }
    100% { transform: translate(-0.4px, 0.6px); }
  }
  @keyframes clash-hum-max {
    0%   { transform: translate(-1.9px, -1.1px) scale(1.005, 0.995); }
    50%  { transform: translate(1.9px, 1.1px) scale(0.995, 1.006); }
    100% { transform: translate(-1.0px, 1.2px) scale(1.004, 0.996); }
  }
  .clash .thumb {
    position: absolute;
    top: 89px;
    left: 50%;
    width: 15px;
    height: 46px;
    margin-left: -7.5px;
    border-radius: 8px;
    background: linear-gradient(180deg, #323c6e 0%, #171c36 55%, #0c1022 100%);
    border: 3px solid var(--shadow-ink);
    box-shadow: 0 3px 0 var(--shadow-ink), inset 0 2px 0 rgba(255, 255, 255, 0.28);
    z-index: 6;
    pointer-events: none;
    transition: opacity 140ms ease, border-color 140ms ease, box-shadow 140ms ease;
  }
  .ac-body.dark .clash .thumb {
    border-color: rgba(255, 255, 255, 0.45);
    box-shadow: 0 0 12px rgba(56, 228, 255, 0.45);
  }
  .clash.brk-cyan .thumb,
  .clash.brk-red .thumb {
    opacity: 0;
  }
  .clash .val {
    position: absolute;
    z-index: 16;
    top: 28px;
    font-family: "Noto Sans CJK JP Black", "Noto Sans CJK JP", ui-sans-serif, system-ui, sans-serif;
    font-weight: 900;
    font-style: italic;
    font-size: 16px;
    letter-spacing: 0.02em;
    background: var(--surface);
    color: var(--ink);
    border: 2.5px solid var(--shadow-ink);
    border-radius: 9px;
    padding: 2px 10px;
    transform: translateX(-50%) skewX(-10deg);
    box-shadow: 3px 3px 0 var(--cyan);
    pointer-events: none;
    white-space: nowrap;
    transition: box-shadow 120ms ease, background-color 140ms ease, color 140ms ease, font-size 140ms ease;
  }
  .clash .val.red-lead { box-shadow: 3px 3px 0 var(--crimson); }
  .clash.brk-cyan .val,
  .clash.brk-red .val {
    font-size: 20px;
    background: #17121f;
    color: #fff6b8;
    border-color: #ffffff;
    box-shadow: 3px 3px 0 var(--crimson), 0 0 22px rgba(255, 200, 46, 0.9);
  }
  .clash.brk-cyan .val {
    box-shadow: 3px 3px 0 #24dcff, 0 0 24px rgba(56, 228, 255, 0.95);
  }
  .clash input[type="range"] {
    position: absolute;
    left: 6px;
    right: 6px;
    top: 72px;
    height: 78px;
    width: calc(100% - 12px);
    margin: 0;
    opacity: 0;
    cursor: ew-resize;
    touch-action: pan-y;
    z-index: 14;
  }
  .clash:focus-within .rail { outline: 3px solid var(--cyan); outline-offset: 5px; }
  .clash-chips {
    position: relative;
    display: flex;
    gap: 6px;
    margin-top: 2px;
    z-index: 12;
  }

  /* =====================================================================
     03 \xB7 LOADING BAR (SUPER METER \xB7 LV.0 \u2192 LV.3)
     ===================================================================== */
  .meter-wrap {
    position: relative;
    width: min(440px, 88vw);
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .meter {
    position: relative;
    width: 100%;
    height: 220px;
    cursor: pointer;
    user-select: none;
  }
  .meter:focus-visible { outline: 3px solid var(--cyan); outline-offset: 6px; border-radius: 12px; }
  .meter .lv {
    position: absolute;
    left: 6px;
    top: 74px;
    font-family: "Noto Sans CJK JP Black", "Noto Sans CJK JP", "Noto Sans JP", ui-sans-serif, system-ui, sans-serif;
    font-weight: 900;
    font-style: italic;
    font-size: 21px;
    letter-spacing: 0.03em;
    z-index: 11;
    transform-origin: left center;
    paint-order: stroke fill;
    -webkit-text-stroke: 4px var(--bg);
    transition: transform 140ms cubic-bezier(.2, 1.7, .4, 1), color 140ms;
  }
  .meter.l1 .lv {
    font-size: 22px;
    color: #fff2b2;
    -webkit-text-stroke: 4.5px #17121f;
    text-shadow: 2px 2px 0 #d95d00;
  }
  .meter.l2 .lv {
    font-size: 25px;
    color: #fff2a8;
    -webkit-text-stroke: 5px #17121f;
    text-shadow: 2.5px 2.5px 0 #e8194a, 0 0 16px rgba(255, 165, 24, 0.9);
    animation: lv2-pulse 0.32s ease-in-out infinite alternate;
  }
  @keyframes lv2-pulse {
    from { transform: scale(1.0) rotate(-2deg); }
    to   { transform: scale(1.07) rotate(-4.5deg); }
  }
  .meter.l3 .lv {
    font-size: 28px;
    color: #fff8cc;
    -webkit-text-stroke: 6px #17121f;
    text-shadow: 3px 3px 0 #e8194a, 0 0 24px rgba(255, 200, 60, 1), 0 0 44px rgba(56, 228, 255, 0.8);
    animation: lv3-pulse 0.19s ease-in-out infinite alternate;
  }
  @keyframes lv3-pulse {
    from { transform: scale(1.0) rotate(-3deg); }
    to   { transform: scale(1.13) rotate(-6deg); }
  }
  .meter .lv.pop { transform: scale(1.52) rotate(-8deg); }

  .meter .pill {
    position: absolute;
    left: 0;
    right: 0;
    top: 140px;
    height: 36px;
    border: 3px solid var(--shadow-ink);
    border-radius: 18px;
    background: var(--pill-bg);
    overflow: hidden;
    z-index: 3;
    box-shadow: 0 4.5px 0 var(--shadow-ink);
    transition: box-shadow 180ms ease, right 260ms cubic-bezier(.2, 1.2, .35, 1);
  }
  .meter.has-dragon .pill {
    right: 112px;
  }
  .chip.active {
    border-color: var(--crimson);
    color: var(--crimson);
    background: rgba(232, 25, 74, 0.08);
  }
  .ac-body.dark .chip.active {
    border-color: var(--gold);
    color: var(--gold);
    background: rgba(255, 190, 46, 0.12);
  }
  .ac-body.dark .meter .pill {
    border-color: rgba(255, 255, 255, 0.25);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.65);
  }
  .meter.l2 .pill {
    border-color: #ffe588;
    box-shadow:
      0 0 0 2.5px var(--shadow-ink),
      0 4.5px 0 var(--shadow-ink),
      0 0 24px rgba(255, 148, 24, 0.72),
      0 0 44px rgba(232, 25, 74, 0.38);
    animation: pill-hum-l2 0.11s steps(2) infinite;
  }
  @keyframes pill-hum-l2 {
    0%   { transform: translate(-0.9px, -0.5px); }
    50%  { transform: translate(0.9px, 0.5px); }
    100% { transform: translate(-0.4px, 0.6px); }
  }
  .meter.l3 .pill {
    border-color: #ffffff;
    box-shadow:
      0 0 0 3px var(--shadow-ink),
      0 5px 0 var(--shadow-ink),
      0 0 36px rgba(255, 200, 46, 0.98),
      0 0 68px rgba(232, 25, 74, 0.72),
      0 0 96px rgba(56, 228, 255, 0.45);
    animation: pill-hum 0.065s steps(2) infinite;
  }
  @keyframes pill-hum {
    0%   { transform: translate(-2.0px, -1.2px) scale(1.006, 0.994); }
    50%  { transform: translate(2.0px, 1.1px) scale(0.995, 1.008); }
    100% { transform: translate(-1.1px, 1.4px) scale(1.004, 0.996); }
  }

  .meter .fill {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 0%;
    border-right: 2.5px solid var(--shadow-ink);
    background:
      linear-gradient(108deg, transparent 0 38%, rgba(255, 255, 255, 0.65) 47%, rgba(255, 255, 255, 0) 56%) 0 0 / 160px 100% repeat-x,
      linear-gradient(180deg, #fff09e 0%, #ffc42c 44%, #f2880a 100%);
    box-shadow: inset 0 6px 0 rgba(255, 255, 230, 0.62), inset 0 -5px 0 rgba(205, 74, 0, 0.45);
    animation: meter-sheen 1.1s linear infinite;
  }
  @keyframes meter-sheen {
    from { background-position: 0 0, 0 0; }
    to   { background-position: 160px 0, 0 0; }
  }
  .meter.l2 .fill {
    background:
      linear-gradient(108deg, transparent 0 34%, rgba(255, 255, 255, 0.78) 46%, rgba(255, 255, 255, 0) 58%) 0 0 / 135px 100% repeat-x,
      linear-gradient(180deg, #fff7c2 0%, #ffd23a 42%, #ff7d14 100%);
  }
  .meter.l3 .fill {
    border-right: 0;
    background:
      linear-gradient(108deg, transparent 0 30%, rgba(255, 255, 255, 0.9) 45%, rgba(255, 255, 255, 0) 58%) 0 0 / 110px 100% repeat-x,
      linear-gradient(180deg, #ffffff 0%, #ffef8a 34%, #ffaa1e 76%, #ff4e26 100%);
    animation-duration: 0.65s;
  }
  .meter .seg {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2.5px;
    background: var(--shadow-ink);
    opacity: 0.6;
    z-index: 2;
  }
  .meter .num {
    position: absolute;
    top: 50%;
    transform: translate(-50%, -50%);
    font-size: 13px;
    font-weight: 900;
    font-style: italic;
    color: #eef0ff;
    mix-blend-mode: difference;
    z-index: 3;
    pointer-events: none;
  }
  .meter-chips {
    position: relative;
    display: flex;
    gap: 6px;
    margin-top: 2px;
    z-index: 12;
  }
  .chip {
    font: inherit;
    font-size: 11px;
    font-weight: 800;
    padding: 3px 9px;
    border-radius: 999px;
    border: 2px solid var(--line);
    background: var(--surface);
    color: var(--muted);
    cursor: pointer;
    transition: border-color 140ms, color 140ms, transform 90ms;
  }
  .chip:hover { border-color: var(--ink); color: var(--ink); transform: translateY(-1px); }

  /* =====================================================================
     04 \xB7 CHECKBOXES (CONCEPT F \xB7 PERFECT PARRY / GUARD CRUSH / 3x CHAIN)
     ===================================================================== */
  .parry-wrap {
    position: relative;
    width: min(372px, 86vw);
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 34px 18px 18px;
  }
  .parry-list {
    position: relative;
    z-index: 4;
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 11px;
  }
  .parry-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px 16px 10px 12px;
    border-radius: 14px;
    background: linear-gradient(180deg, #1b243f 0%, #101628 100%);
    border: 2.5px solid #0b0e18;
    box-shadow: 0 4px 0 rgba(14, 10, 24, 0.85), inset 0 1px 0 rgba(160, 210, 255, 0.16);
    color: #eef5ff;
    cursor: pointer;
    user-select: none;
    transition: transform 130ms cubic-bezier(.2, 1.6, .4, 1), border-color 180ms, box-shadow 180ms;
  }
  .ac-body.dark .parry-row {
    background: linear-gradient(180deg, #19213c 0%, #0d1224 100%);
    border-color: rgba(118, 178, 255, 0.28);
    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(180, 232, 255, 0.18);
  }
  .parry-row:hover {
    border-color: #38e4ff;
    box-shadow: 0 4px 0 rgba(14, 10, 24, 0.85), 0 0 16px rgba(56, 228, 255, 0.35);
  }
  .parry-row.checked {
    border-color: #38e4ff;
    box-shadow: 0 4px 0 rgba(14, 10, 24, 0.85), 0 0 18px rgba(56, 228, 255, 0.32), inset 0 0 18px rgba(56, 228, 255, 0.12);
  }
  .parry-row.crushed.checked {
    border-color: #ffcf38;
    box-shadow: 0 4px 0 rgba(14, 10, 24, 0.85), 0 0 20px rgba(255, 207, 56, 0.38), inset 0 0 18px rgba(255, 190, 46, 0.14);
  }
  .parry-row.chained {
    border-color: #ffe278;
    box-shadow: 0 4px 0 rgba(14, 10, 24, 0.85), 0 0 24px rgba(56, 228, 255, 0.45), 0 0 12px rgba(255, 207, 56, 0.42);
  }
  .parry-row input { position: absolute; opacity: 0; width: 1px; height: 1px; }
  .parry-row .box {
    position: relative;
    z-index: 4;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    border: 2.5px solid rgba(118, 220, 255, 0.62);
    background: #0b1020;
    box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.7);
    flex: none;
    transition: transform 130ms cubic-bezier(.2, 1.7, .4, 1), border-color 160ms, background-color 160ms, box-shadow 160ms;
  }
  .parry-row .box.on {
    background: #102438;
    border-color: #58ecff;
    box-shadow: 0 0 14px rgba(56, 228, 255, 0.65), inset 0 0 10px rgba(56, 228, 255, 0.25);
  }
  .parry-row.crushed .box.on {
    background: #221c14;
    border-color: #ffcf38;
    box-shadow: 0 0 16px rgba(255, 207, 56, 0.72), inset 0 0 10px rgba(255, 207, 56, 0.28);
  }
  .parry-row .box.punch { transform: scale(1.28) rotate(-5deg); }
  .parry-row input:focus-visible + .box { outline: 3px solid var(--cyan); outline-offset: 4px; }
  .parry-row .box svg {
    position: absolute;
    left: -7px;
    top: -12px;
    width: 44px;
    height: 44px;
    overflow: visible;
    pointer-events: none;
    filter: drop-shadow(0 0 6px rgba(56, 232, 255, 0.75));
  }
  .parry-row.crushed .box svg {
    left: -9px;
    top: -16px;
    width: 52px;
    height: 52px;
    filter: drop-shadow(0 0 8px rgba(255, 207, 56, 0.85)) drop-shadow(0 0 14px rgba(232, 25, 74, 0.55));
  }
  .parry-row .box path {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-dasharray: 76;
    stroke-dashoffset: 76;
  }
  .parry-row .box .ink  { stroke: #0d0a16; stroke-width: 9.2; }
  .parry-row .box .hot  { stroke: #24dcff; stroke-width: 5.8; }
  .parry-row .box .core { stroke: #f2ffff; stroke-width: 2.2; }
  .parry-row.crushed .box .hot  { stroke: #ffbe2e; stroke-width: 6.4; }
  .parry-row.crushed .box .core { stroke: #fffde6; stroke-width: 2.6; }
  .parry-row .word {
    position: relative;
    z-index: 3;
    font-size: 16.5px;
    font-weight: 800;
    letter-spacing: -0.005em;
    color: #f3f7ff;
    white-space: nowrap;
  }
  .parry-row.checked .word {
    color: #ffffff;
    text-shadow: 0 0 10px rgba(88, 236, 255, 0.35);
  }
  .parry-tag {
    margin-left: auto;
    font-size: 10px;
    font-weight: 900;
    letter-spacing: 0.11em;
    text-transform: uppercase;
    padding: 3px 8px;
    border-radius: 999px;
    opacity: 0;
    transform: scale(0.75) translateX(6px);
    transition: opacity 140ms ease, transform 180ms cubic-bezier(.2, 1.8, .4, 1);
    pointer-events: none;
    white-space: nowrap;
  }
  .parry-tag.show { opacity: 1; transform: scale(1) translateX(0); }
  .parry-tag.t-parry {
    background: linear-gradient(135deg, #18d4ff, #2660ff);
    color: #ffffff;
    border: 1.5px solid #0b0e18;
    box-shadow: 0 0 12px rgba(36, 220, 255, 0.65);
  }
  .parry-tag.t-crush {
    background: linear-gradient(135deg, #ffbe2e, #e8194a);
    color: #ffffff;
    border: 1.5px solid #0b0e18;
    box-shadow: 0 0 14px rgba(255, 160, 32, 0.7);
  }
  .parry-tag.t-chain {
    background: linear-gradient(135deg, #ffe268, #24dcff);
    color: #0b0e18;
    border: 1.5px solid #0b0e18;
    box-shadow: 0 0 16px rgba(255, 224, 104, 0.78);
  }
  .all-clear-pill {
    position: absolute;
    top: -6px;
    right: 12px;
    z-index: 14;
    padding: 5px 13px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 900;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    background: linear-gradient(135deg, #fff4a8 0%, #ffbe2e 48%, #24dcff 100%);
    color: #0d0c18;
    border: 2.5px solid #0e0b18;
    box-shadow: 0 4px 18px rgba(255, 196, 46, 0.62), 0 0 18px rgba(36, 220, 255, 0.55);
    opacity: 0;
    transform: scale(0.6) rotate(-4deg);
    pointer-events: none;
    transition: opacity 180ms ease, transform 240ms cubic-bezier(.2, 1.85, .4, 1);
  }
  .all-clear-pill.show { opacity: 1; transform: scale(1) rotate(-3deg); }
  .parry-chips {
    position: relative;
    z-index: 8;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin-top: 16px;
  }

  /* =====================================================================
     05 \xB7 TOGGLE SWITCH (CONCEPT E \xB7 FLASH-STEP & SONIC BOOM)
     ===================================================================== */
  .tp-wrap {
    position: relative;
    width: min(360px, 86vw);
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 36px 24px 16px;
  }
  .tp-row {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 28px 54px;
  }
  .tp-cap {
    position: relative;
    z-index: 5;
    font-size: 12px;
    font-weight: 900;
    letter-spacing: 0.20em;
    text-transform: uppercase;
    color: var(--ink);
    opacity: 0.72;
    transition: color 180ms, opacity 180ms, text-shadow 180ms;
  }
  .ac-body.dark .tp-cap { color: #b8c6ea; }
  .tp-row.on .tp-cap {
    opacity: 0;
  }
  .tp-row.dashing .tp-cap {
    opacity: 0.85;
    transform: translateY(0);
    color: #1698d8;
  }
  .ac-body.dark .tp-row.dashing .tp-cap {
    color: #66f0ff;
    text-shadow: 0 0 12px rgba(56, 232, 255, 0.65);
  }
  .tp {
    position: relative;
    z-index: 4;
    width: 148px;
    height: 68px;
    border-radius: 999px;
    border: 2.5px solid #161d36;
    background: linear-gradient(180deg, #19213c 0%, #0d1224 100%);
    box-shadow: inset 0 2px 8px rgba(0, 0, 0, 0.72), inset 0 -1.5px 0 rgba(130, 185, 255, 0.16);
    cursor: pointer;
    padding: 0;
    transition: background 160ms ease, border-color 160ms ease, box-shadow 160ms ease;
  }
  .ac-body.dark .tp {
    border-color: rgba(140, 198, 255, 0.34);
    box-shadow: inset 0 2px 10px rgba(0, 0, 0, 0.85), inset 0 -1px 0 rgba(160, 220, 255, 0.22);
  }
  .tp[aria-checked="true"]:not(.dashing) {
    background: linear-gradient(100deg, #0ea5e9 0%, #2a48d8 48%, #7b35ff 100%);
    border-color: #54ecff;
    box-shadow:
      0 0 24px rgba(36, 220, 255, 0.65),
      0 0 44px rgba(126, 58, 255, 0.45),
      inset 0 2px 10px rgba(205, 250, 255, 0.48);
  }
  .tp:focus-visible { outline: 3px solid var(--cyan); outline-offset: 6px; }
  .tp-on-txt {
    position: absolute;
    left: 22px;
    top: 50%;
    transform: translateY(-50%) scale(0.8);
    font-size: 20px;
    font-weight: 900;
    letter-spacing: 0.08em;
    color: #ffffff;
    text-shadow: 0 0 12px rgba(255, 255, 255, 0.85), 0 0 22px rgba(56, 232, 255, 0.9);
    opacity: 0;
    pointer-events: none;
    transition: opacity 140ms ease, transform 200ms cubic-bezier(.2, 1.7, .4, 1);
  }
  .tp[aria-checked="true"]:not(.dashing) .tp-on-txt { opacity: 1; transform: translateY(-50%) scale(1); }
  .tp .k,
  .tp .ghost {
    position: absolute;
    top: 6px;
    width: 51px;
    height: 51px;
    border-radius: 50%;
    pointer-events: none;
  }
  .tp .k {
    left: 7px;
    z-index: 4;
    border: 2.5px solid #16182c;
    background: radial-gradient(circle at 38% 34%, #ffffff 0%, #f0f9ff 62%, #bfeaff 100%);
    box-shadow: 0 0 14px rgba(200, 245, 255, 0.7);
  }
  .tp[aria-checked="true"] .k {
    left: 84px;
    border-color: #e8fcff;
    box-shadow: 0 0 22px #ffffff, 0 0 36px rgba(56, 232, 255, 0.98);
  }
  .tp .ghost {
    display: none;
    z-index: 2;
    background: rgba(56, 232, 255, 0.55);
    border: 2.5px solid rgba(56, 232, 255, 0.85);
  }
  .tp-chips {
    position: relative;
    z-index: 8;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin-top: 12px;
  }

  /* =====================================================================
     06 \xB7 TABS (TAG-IN ENERGY SLASH + STANCE KI AURA)
     ===================================================================== */
  .tabs-wrap {
    position: relative;
    padding: 46px 20px 12px;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .tabs {
    position: relative;
    z-index: 3;
    display: flex;
    border-bottom: 3px solid var(--shadow-ink);
  }
  .ac-body.dark .tabs { border-bottom-color: rgba(255, 255, 255, 0.28); }
  .tabs button {
    position: relative;
    z-index: 2;
    font: inherit;
    font-weight: 900;
    font-size: 16px;
    padding: 10px 22px;
    min-width: 108px;
    background: var(--surface);
    color: var(--muted);
    border: 3px solid var(--shadow-ink);
    border-bottom: 0;
    margin-right: -3px;
    border-radius: 11px 11px 0 0;
    cursor: pointer;
    transition: transform 150ms cubic-bezier(.2, 1.6, .4, 1), background-color 140ms, color 140ms;
  }
  .ac-body.dark .tabs button { border-color: rgba(255, 255, 255, 0.25); }
  .tabs button[aria-selected="true"] {
    z-index: 4;
    color: var(--ink);
    background: #fff8df;
    transform: translateY(-5px);
    box-shadow: inset 0 -4px 0 var(--gold);
  }
  .ac-body.dark .tabs button[aria-selected="true"] {
    background: #222842;
    color: #fff;
  }
  .tabs button[data-stance="volt"][aria-selected="true"] {
    box-shadow: inset 0 -4px 0 var(--cyan);
  }
  .tabs button[data-stance="void"][aria-selected="true"] {
    box-shadow: inset 0 -4px 0 var(--violet);
  }
  .tabs button:focus-visible { outline: 3px solid var(--cyan); outline-offset: 2px; }
  .tabpanel {
    margin-top: 14px;
    font-weight: 800;
    font-size: 14.5px;
    text-align: center;
    min-height: 1.4em;
  }

  /* =====================================================================
     07 \xB7 TEXT INPUT (KI AURA POWER CHARGE + LEVITATING PEBBLES)
     ===================================================================== */
  .ki {
    position: relative;
    width: min(350px, 84vw);
    padding: 44px 18px 22px;
  }
  .ki input {
    position: relative;
    z-index: 4;
    width: 100%;
    font: inherit;
    font-size: 17px;
    font-weight: 700;
    padding: 13px 16px;
    border: 3px solid var(--shadow-ink);
    border-radius: 12px;
    background: var(--surface);
    color: var(--ink);
    box-shadow: 0 4.5px 0 var(--shadow-ink);
    caret-color: var(--crimson);
    transition: border-color 160ms, box-shadow 160ms;
  }
  .ac-body.dark .ki input { border-color: rgba(255, 255, 255, 0.28); }
  .ki input:focus {
    outline: none;
    border-color: #d97800;
    box-shadow: 0 4.5px 0 var(--shadow-ink), 0 0 18px rgba(255, 190, 46, 0.42);
  }
  .ac-body.dark .ki input:focus {
    border-color: var(--gold);
    box-shadow: 0 0 22px rgba(255, 190, 46, 0.55);
  }
  .ki input::placeholder { color: var(--muted); opacity: 0.72; }

  /* =====================================================================
     08 \xB7 RADIO GROUP (HOMING KI-BOLT LOCK-ON)
     ===================================================================== */
  .radio-wrap {
    position: relative;
    width: min(320px, 84vw);
    padding: 20px 10px 20px 88px;
  }
  .radio {
    position: relative;
    z-index: 3;
    border: 0;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 15px;
  }
  .radio label {
    position: relative;
    display: flex;
    align-items: center;
    gap: 14px;
    font-size: 20px;
    font-weight: 900;
    cursor: pointer;
    user-select: none;
  }
  .radio input { position: absolute; opacity: 0; width: 1px; height: 1px; }
  .radio .dot {
    position: relative;
    z-index: 3;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    border: 3px solid var(--shadow-ink);
    background: var(--surface);
    box-shadow: 2.5px 2.5px 0 var(--shadow-ink);
    flex: none;
    transition: transform 140ms cubic-bezier(.2, 1.7, .4, 1);
  }
  .ac-body.dark .radio .dot { border-color: rgba(255, 255, 255, 0.34); }
  .radio .dot::after {
    content: "";
    position: absolute;
    inset: 4.5px;
    border-radius: 50%;
    background: var(--crimson);
    transform: scale(0);
    transition: transform 180ms cubic-bezier(.2, 1.8, .4, 1);
  }
  .radio label[data-el="Volt"] .dot::after { background: #1e7eff; }
  .radio label[data-el="Gale"] .dot::after { background: #12c48c; }
  .radio label.lit .dot::after { transform: scale(1); }
  .radio label.hit .dot { transform: scale(1.24); }
  .radio input:focus-visible + .dot { outline: 3px solid var(--cyan); outline-offset: 4px; }

  /* =====================================================================
     09 \xB7 HOLD TO CONFIRM (CONCEPT B \xB7 SELF-CONTAINED SINGULARITY HOLD)
     ===================================================================== */
  .seal-wrap {
    position: relative;
    width: min(440px, 88vw);
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .seal {
    position: relative;
    width: 100%;
    height: 316px;
    display: flex;
    align-items: center;
    justify-content: center;
    touch-action: none;
    user-select: none;
  }
  .seal-btn {
    position: relative;
    z-index: 5;
    width: 230px;
    height: 56px;
    border-radius: 999px;
    border: 3px solid var(--shadow-ink);
    background: linear-gradient(180deg, #2d3766 0%, #171c36 52%, #0c1022 100%);
    color: #ffffff;
    box-shadow:
      0 5px 0 var(--shadow-ink),
      inset 0 2px 0 rgba(210, 228, 255, 0.25),
      inset 0 -4px 8px rgba(0, 0, 0, 0.55);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    margin-top: -16px;
    overflow: hidden;
    transition: transform 110ms ease, box-shadow 160ms ease, border-color 160ms ease;
    -webkit-tap-highlight-color: transparent;
  }
  .ac-body.dark .seal-btn {
    border-color: rgba(185, 200, 255, 0.42);
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.78), inset 0 2px 0 rgba(210, 228, 255, 0.24);
  }
  .seal-btn:focus-visible { outline: 3px solid var(--cyan); outline-offset: 6px; }
  .seal-btn .seal-fill {
    position: absolute;
    inset: 0;
    width: 0%;
    background: linear-gradient(90deg, rgba(255, 190, 46, 0.24) 0%, rgba(168, 85, 247, 0.36) 58%, rgba(56, 228, 255, 0.56) 94%, rgba(255, 255, 255, 0.85) 100%);
    box-shadow: 0 0 14px rgba(100, 232, 255, 0.55);
    pointer-events: none;
    z-index: 0;
    transition: opacity 260ms ease;
  }
  .seal-btn.done .seal-fill { opacity: 0; }
  .seal-btn .en {
    position: relative;
    z-index: 2;
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    font-size: 16px;
    font-weight: 900;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    text-shadow: 0 2px 0 #090a16;
    white-space: nowrap;
  }
  .seal-btn.charging {
    border-color: #ffcf48;
    box-shadow: 0 3px 0 var(--shadow-ink), 0 0 22px rgba(255, 180, 46, 0.65);
  }
  .seal-btn.imploding {
    border-color: #78f2ff;
    box-shadow:
      0 0 0 2.5px var(--shadow-ink),
      0 3px 0 var(--shadow-ink),
      0 0 28px rgba(155, 86, 255, 0.85),
      0 0 48px rgba(56, 228, 255, 0.55);
  }
  .seal-btn.done {
    background: linear-gradient(180deg, #283058 0%, #151932 55%, #0c1022 100%);
    border-color: #58ecff;
    transform: translateY(-5px);
    box-shadow:
      0 5px 0 var(--shadow-ink),
      0 0 22px rgba(56, 228, 255, 0.45),
      inset 0 2px 0 rgba(160, 245, 255, 0.32);
  }
  .seal-btn.done .en {
    color: #d6fbff;
    text-shadow: 0 0 12px rgba(56, 228, 255, 0.65);
  }
  .seal-chips {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin-top: -10px;
    z-index: 12;
  }

  /* =====================================================================
     10 \xB7 NOTIFICATION (SUPER CUT-IN & KATANA BISECT DISMISS)
     ===================================================================== */
  .nm-outer {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: min(440px, 88vw);
  }
  .nm {
    position: relative;
    width: 100%;
    height: 268px;
    border: 3px solid var(--shadow-ink);
    border-radius: 18px;
    background: var(--surface-sub);
    overflow: hidden;
    box-shadow: inset 0 2px 10px rgba(0,0,0,0.06);
  }
  .ac-body.dark .nm {
    border-color: rgba(255, 255, 255, 0.22);
    background: #0f1221;
  }
  .nm .dim {
    position: absolute;
    inset: 0;
    background: #0c0f22;
    opacity: 0;
    pointer-events: none;
    z-index: 3;
  }
  /* Slanted Super Cut-In Strip (pure crisp CSS + SVG vector art) */
  .nm .cutin {
    position: absolute;
    left: -18%;
    right: -18%;
    top: 34%;
    height: 76px;
    background: linear-gradient(90deg, #0b0e20 0%, #1d1545 45%, #e8194a 85%, #ffbe2e 100%);
    border-top: 3px solid #fff;
    border-bottom: 3px solid #34d8ff;
    transform: rotate(-7deg) translateX(-115%);
    opacity: 0;
    z-index: 5;
    pointer-events: none;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    box-shadow: 0 0 28px rgba(232, 25, 74, 0.65);
  }
  .nm .cutin svg {
    width: 100%;
    height: 100%;
  }

  .nm .toast-slot {
    position: absolute;
    left: 18px;
    right: 18px;
    top: 66px;
    z-index: 7;
  }
  .nm .toast {
    position: relative;
    display: flex;
    gap: 12px;
    align-items: center;
    padding: 13px 42px 13px 14px;
    background: linear-gradient(180deg, #1f2547 0%, #141831 100%);
    color: #fff;
    border: 3px solid #090b18;
    border-radius: 14px;
    box-shadow: 0 0 0 2px var(--crimson), 0 6px 0 #090b18;
    opacity: 0;
    pointer-events: none;
  }
  .nm .toast.up { pointer-events: auto; }
  .nm .toast .ico {
    flex: none;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: linear-gradient(180deg, #ff3860, #cf1042);
    border: 2.5px solid #090b18;
    display: grid;
    place-items: center;
    font-weight: 900;
    font-size: 18px;
    box-shadow: 0 0 12px rgba(232, 25, 74, 0.6);
  }
  .nm .toast b {
    display: block;
    font-size: 16px;
    font-style: italic;
    font-weight: 900;
    letter-spacing: 0.04em;
    transform: skewX(-8deg);
    text-shadow: 2px 2px 0 var(--crimson);
  }
  .nm .toast .msg {
    display: block;
    font-size: 13.5px;
    color: #d7dcf5;
  }
  .nm .toast .x {
    position: absolute;
    right: 8px;
    top: 8px;
    width: 30px;
    height: 30px;
    border: 0;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
    font-size: 19px;
    font-weight: 800;
    cursor: pointer;
    transition: background-color 120ms, transform 120ms;
  }
  .nm .toast .x:hover { background: var(--crimson); transform: scale(1.08); }
  .nm .toast .x:focus-visible { outline: 3px solid var(--cyan); outline-offset: 2px; }

  .nm .half {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 8;
  }
  .nm-send {
    margin-top: 14px;
    font: inherit;
    font-weight: 900;
    font-size: 14px;
    padding: 9px 18px;
    border: 3px solid var(--shadow-ink);
    border-radius: 11px;
    background: var(--surface);
    color: var(--ink);
    box-shadow: 0 3.5px 0 var(--shadow-ink);
    cursor: pointer;
    transition: transform 90ms, box-shadow 90ms;
  }
  .ac-body.dark .nm-send { border-color: rgba(255, 255, 255, 0.3); }
  .nm-send:hover { transform: translateY(-1px); box-shadow: 0 4.5px 0 var(--shadow-ink); }
  .nm-send:active { transform: translateY(2px); box-shadow: 0 1px 0 var(--shadow-ink); }
  .nm-send:focus-visible { outline: 3px solid var(--cyan); outline-offset: 3px; }

  /* Solo inspection mode (?only=meter etc.) */

  /* Studio X-video showcase stage (?only=meter&x=1) \u2014 clean 16:9 hero framing */

  /* =====================================================================
     11 \xB7 METEOR FILE DROPZONE (CONCEPT G \xB7 INK FLAME HOVER, CEL SMOKE & PILLAR)
     ===================================================================== */
  .drop-wrap {
    position: relative;
    width: min(400px, 88vw);
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 58px 20px 18px;
  }
  .drop-stage {
    position: relative;
    width: 260px;
    height: 172px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .drop-zone {
    position: relative;
    z-index: 4;
    width: 242px;
    height: 152px;
    border-radius: 18px;
    background: linear-gradient(155deg, #1b223d 0%, #0e1326 100%);
    border: 2.5px solid #12172c;
    box-shadow: inset 0 2px 10px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(160, 198, 255, 0.14);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: #eef4ff;
    cursor: pointer;
    user-select: none;
    transition: transform 220ms cubic-bezier(.2, 1.45, .35, 1), border-color 180ms ease, box-shadow 180ms ease, opacity 160ms ease;
  }
  .ac-body.dark .drop-zone {
    border-color: rgba(145, 185, 255, 0.28);
    box-shadow: inset 0 2px 14px rgba(0, 0, 0, 0.84), inset 0 1px 0 rgba(180, 220, 255, 0.18);
  }
  .drop-zone::before {
    content: "";
    position: absolute;
    inset: 8px;
    border-radius: 12px;
    border: 1.8px dashed rgba(168, 134, 255, 0.45);
    pointer-events: none;
    transition: border-color 180ms ease;
  }
  .drop-zone:hover,
  .drop-zone.hover {
    border-color: #b458ff;
    box-shadow: 0 0 26px rgba(168, 72, 255, 0.52), inset 0 0 22px rgba(152, 58, 255, 0.24);
  }
  .drop-zone.hover {
    transform: rotate(-5deg) scale(1.02);
  }
  .drop-zone.locking {
    border-color: #e478ff;
    box-shadow: 0 0 38px rgba(196, 76, 255, 0.78), inset 0 0 32px rgba(176, 62, 255, 0.44);
    transform: scale(0.98);
  }
  .drop-zone.hover::before { border-color: rgba(212, 160, 255, 0.85); }
  .drop-zone.locking::before { border-color: rgba(255, 220, 255, 0.95); }
  .drop-zone.hidden {
    opacity: 0;
    transform: scale(0.76);
    pointer-events: none;
  }
  .drop-zone svg {
    width: 28px;
    height: 28px;
    stroke: #9b82ff;
    fill: none;
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition: stroke 180ms, transform 180ms, opacity 160ms ease;
  }
  .drop-zone.hover svg {
    stroke: #e4b4ff;
    transform: translateY(-2px);
  }
  .drop-zone .dz-lbl {
    font-size: 15px;
    font-weight: 800;
    letter-spacing: 0.01em;
    color: rgba(238, 244, 255, 0.88);
    transition: opacity 160ms ease;
  }
  .drop-zone.hover .dz-lbl,
  .drop-zone.hover svg,
  .drop-zone.locking .dz-lbl,
  .drop-zone.locking svg {
    opacity: 0;
  }
  .drop-file {
    position: absolute;
    z-index: 12;
    top: 50%;
    left: 50%;
    width: 86px;
    height: 98px;
    margin-left: -43px;
    margin-top: -49px;
    border-radius: 6px 15px 6px 15px;
    background: linear-gradient(155deg, #273156 0%, #11172c 100%);
    border: 2.2px solid #b86eff;
    box-shadow: 0 0 18px rgba(164, 72, 255, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.22);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 8px 6px;
    color: #ffffff;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.01em;
    cursor: grab;
    user-select: none;
    touch-action: none;
    opacity: 1;
    transform: translate(var(--fx, -142px), var(--fy, -118px)) rotate(var(--frot, -7deg)) scale(var(--fsc, 1));
    transition: box-shadow 180ms ease, border-color 180ms ease, opacity 140ms ease;
  }
  .drop-file:hover {
    border-color: #df9eff;
    box-shadow: 0 0 26px rgba(196, 86, 255, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.28);
  }
  .drop-file.dragging {
    cursor: grabbing;
    border-color: #eebcff;
    box-shadow: 0 0 32px rgba(208, 92, 255, 0.88), inset 0 0 16px rgba(186, 72, 255, 0.35);
  }
  .drop-file.dissolving {
    pointer-events: none;
    border-color: #ffffff;
    background: linear-gradient(155deg, #d878ff 0%, #6c1eff 100%);
    box-shadow: 0 0 42px rgba(216, 98, 255, 0.96), inset 0 0 22px rgba(255, 255, 255, 0.85);
  }
  .drop-file.gone {
    opacity: 0;
    pointer-events: none;
  }
  .drop-file .df-ico {
    width: 22px;
    height: 22px;
    stroke: #d2a4ff;
    fill: none;
    stroke-width: 2;
    margin-bottom: 2px;
  }
  .drop-file .df-hint {
    font-size: 8.5px;
    font-weight: 900;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #c692ff;
    opacity: 0.9;
  }
  .drop-file.dragging .df-hint,
  .drop-file.dissolving .df-hint { opacity: 0; }
  .drop-file::after {
    content: "";
    position: absolute;
    left: 12px;
    right: 12px;
    top: 6px;
    height: 2.5px;
    border-radius: 99px;
    background: var(--el-grad);
    opacity: 0.85;
    box-shadow: 0 0 8px var(--el-glow);
    pointer-events: none;
  }
  .drop-cursor {
    position: absolute;
    z-index: 18;
    top: 50%;
    left: 50%;
    width: 26px;
    height: 26px;
    margin-left: -4px;
    margin-top: -4px;
    pointer-events: none;
    opacity: 0;
    transform: translate(var(--cx, -142px), var(--cy, -118px));
    transition: opacity 150ms ease;
    filter: drop-shadow(0 2px 6px rgba(10, 6, 22, 0.55));
  }
  .drop-cursor.show { opacity: 1; }
  .drop-verified {
    position: absolute;
    z-index: 10;
    display: inline-flex;
    align-items: center;
    gap: 11px;
    padding: 11px 22px 11px 13px;
    border-radius: 999px;
    background: linear-gradient(180deg, #1b1631 0%, #0d0a1a 100%);
    border: 2px solid #9d5cff;
    box-shadow: 0 0 24px rgba(164, 72, 255, 0.48), inset 0 1px 0 rgba(236, 206, 255, 0.24);
    color: #f8f4ff;
    font-size: 15.5px;
    font-weight: 800;
    letter-spacing: 0.01em;
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
    cursor: pointer;
    transform: scale(0.72);
    transition: opacity 220ms ease, transform 280ms cubic-bezier(.2, 1.7, .4, 1);
  }
  .drop-verified.show {
    opacity: 1;
    pointer-events: auto;
    transform: scale(1);
  }
  .drop-verified .dv-crest {
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    display: block;
    filter: drop-shadow(0 0 8px rgba(196, 98, 255, 0.85));
  }
  .drop-verified .dv-meta {
    color: rgba(206, 184, 240, 0.78);
    font-weight: 700;
  }
  .drop-chips {
    position: relative;
    z-index: 8;
    margin-top: 26px;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin-top: 16px;
  }

  /* =====================================================================
     12 \xB7 THUNDERCLAP COPY BAR (CONCEPT H \xB7 GROUND ARCS + LIGHTNING FLASH)
     ===================================================================== */
  .copy-wrap {
    position: relative;
    width: min(420px, 90vw);
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 58px 14px 20px;
  }
  .copy-stage {
    position: relative;
    width: min(392px, 86vw);
    height: 62px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .copy-bar {
    position: relative;
    z-index: 5;
    width: 100%;
    height: 60px;
    padding: 0 9px 0 22px;
    border-radius: 15px;
    background: linear-gradient(155deg, #171f38 0%, #0d1224 100%);
    border: 2px solid #243054;
    box-shadow: inset 0 1px 0 rgba(168, 212, 255, 0.14), inset 0 -2px 8px rgba(0, 0, 0, 0.52);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    transition: transform 150ms cubic-bezier(.2, 1.5, .4, 1), border-color 180ms ease, box-shadow 180ms ease;
  }
  .ac-body.dark .copy-bar {
    background: linear-gradient(155deg, rgba(22, 30, 56, 0.92) 0%, rgba(12, 16, 32, 0.94) 100%);
    border-color: rgba(132, 178, 240, 0.28);
  }
  .copy-bar.stance {
    border-color: #2ceeff;
    transform: translateY(1.5px) scale(0.994);
    box-shadow: 0 0 24px rgba(36, 236, 255, 0.36), inset 0 0 18px rgba(36, 236, 255, 0.14);
  }
  .copy-bar.cleaving {
    border-color: #ffe26a;
    transform: scale(1.015);
    box-shadow: 0 0 34px rgba(255, 198, 42, 0.65), 0 0 20px rgba(36, 244, 255, 0.55);
  }
  .copy-bar.copied {
    border-color: rgba(96, 236, 224, 0.48);
    box-shadow: 0 0 18px rgba(72, 232, 218, 0.22), inset 0 1px 0 rgba(196, 255, 244, 0.16);
  }
  .copy-code {
    font-family: 'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 14.5px;
    font-weight: 700;
    letter-spacing: 0.01em;
    color: #eef5ff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    user-select: all;
  }
  .copy-code .cc-cmd { color: #54e8d4; }
  .copy-code .cc-pkg { color: #f6fbff; }
  .copy-code .cc-arg { color: #b8c9ee; }
  .copy-btn {
    position: relative;
    flex-shrink: 0;
    min-width: 102px;
    height: 40px;
    padding: 0 16px;
    border-radius: 999px;
    border: 1.8px solid rgba(154, 188, 244, 0.34);
    background: linear-gradient(180deg, #253055 0%, #141b33 100%);
    color: #f4f8ff;
    font-family: inherit;
    font-size: 12.5px;
    font-weight: 900;
    letter-spacing: 0.10em;
    text-transform: uppercase;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    cursor: pointer;
    transition: transform 140ms cubic-bezier(.2, 1.6, .4, 1), background 180ms ease, border-color 180ms ease, color 180ms ease, box-shadow 180ms ease;
  }
  .copy-btn:hover,
  .copy-bar.stance .copy-btn {
    border-color: #46f6ff;
    background: linear-gradient(180deg, #1b3656 0%, #10203a 100%);
    color: #ffffff;
    box-shadow: 0 0 18px rgba(56, 244, 255, 0.48), inset 0 0 12px rgba(64, 244, 255, 0.22);
  }
  .copy-btn.copied {
    border-color: #ffe28a;
    background: linear-gradient(180deg, #d8fff8 0%, #98f2e8 100%);
    color: #0b1929;
    box-shadow: 0 0 22px rgba(130, 255, 236, 0.65), 0 0 14px rgba(255, 214, 102, 0.55);
  }
  .ac-body.dark .copy-btn.copied {
    border-color: #ffe89a;
    background: linear-gradient(180deg, rgba(64, 148, 152, 0.82) 0%, rgba(34, 86, 98, 0.88) 100%);
    color: #ffffff;
    box-shadow: 0 0 24px rgba(84, 248, 236, 0.58), 0 0 14px rgba(255, 224, 128, 0.50), inset 0 0 12px rgba(176, 255, 246, 0.28);
  }
  .copy-btn .cb-chk {
    display: none;
    font-size: 14px;
    font-weight: 900;
  }
  .copy-btn.copied .cb-chk { display: inline; }
  .copy-cursor {
    position: absolute;
    z-index: 18;
    top: 50%;
    left: 50%;
    width: 24px;
    height: 24px;
    margin-left: -4px;
    margin-top: -4px;
    pointer-events: none;
    opacity: 0;
    transform: translate(var(--cx, 180px), var(--cy, 38px));
    transition: opacity 150ms ease;
    filter: drop-shadow(0 2px 6px rgba(10, 6, 22, 0.55));
  }
  .copy-cursor.show { opacity: 1; }
  .copy-chips {
    position: relative;
    z-index: 8;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin-top: 18px;
  }
  .ac-body.dark .x-top .x-theme {
    background: rgba(255, 255, 255, 0.05);
    border-color: rgba(255, 255, 255, 0.14);
    color: #b8b6d4;
  }
  .ac-body.dark .x-steps span.on[data-st="2"] {
    color: var(--el-sec);
  }
  .ac-body.dark .x-steps span.on[data-st="3"] {
    color: var(--el-pri);
  }

  /* =====================================================================
     UNIFIED DESIGN SYSTEM \xB7 OBSIDIAN GLASS + GLOBAL ELEMENT SWITCHER
    
     ===================================================================== */
  .ac-body,
  .ac-body[data-el="arcane"] {
    --el-pri: #a84dff;
    --el-sec: #f056ff;
    --el-deep: #4c129e;
    --el-hot: #fae8ff;
    --el-glow: rgba(176, 84, 255, 0.52);
    --el-glow-soft: rgba(168, 72, 255, 0.24);
    --el-grad: linear-gradient(100deg, #6e22e8 0%, #a83dff 52%, #e852ff 100%);
    --el-pill-bg: linear-gradient(180deg, #ecd2ff 0%, #c88eff 100%);
    --el-pill-fg: #18082e;
    --el-pill-bg-dark: linear-gradient(180deg, rgba(134, 62, 224, 0.85) 0%, rgba(74, 24, 148, 0.90) 100%);
    --el-tint: #d8a4ff;
    --shell-bg: linear-gradient(155deg, #1a203a 0%, #0d1122 100%);
    --shell-bg-dark: linear-gradient(155deg, rgba(22, 28, 52, 0.94) 0%, rgba(11, 14, 28, 0.96) 100%);
    --shell-border: rgba(154, 178, 236, 0.26);
    --shell-spec: inset 0 1px 0 rgba(226, 236, 255, 0.16), inset 0 -2px 10px rgba(0, 0, 0, 0.56);
  }
  .ac-body[data-el="thunder"] {
    --el-pri: #24f0ff;
    --el-sec: #ffca2c;
    --el-deep: #0e4c86;
    --el-hot: #fffee8;
    --el-glow: rgba(40, 240, 255, 0.48);
    --el-glow-soft: rgba(40, 236, 255, 0.22);
    --el-grad: linear-gradient(100deg, #0ea5e9 0%, #24e4ff 52%, #ffca2c 100%);
    --el-pill-bg: linear-gradient(180deg, #d8fff8 0%, #98f2e8 100%);
    --el-pill-fg: #0b1929;
    --el-pill-bg-dark: linear-gradient(180deg, rgba(58, 146, 154, 0.84) 0%, rgba(30, 82, 98, 0.90) 100%);
    --el-tint: #54f0e0;
  }
  .ac-body[data-el="solar"] {
    --el-pri: #ff3454;
    --el-sec: #ffbe2e;
    --el-deep: #7a0c26;
    --el-hot: #fff6dc;
    --el-glow: rgba(255, 62, 86, 0.50);
    --el-glow-soft: rgba(255, 118, 46, 0.24);
    --el-grad: linear-gradient(100deg, #cf1240 0%, #ff3856 50%, #ffbe2e 100%);
    --el-pill-bg: linear-gradient(180deg, #ffefc2 0%, #ffba66 100%);
    --el-pill-fg: #240810;
    --el-pill-bg-dark: linear-gradient(180deg, rgba(196, 42, 66, 0.86) 0%, rgba(114, 18, 38, 0.92) 100%);
    --el-tint: #ffae68;
  }

  /* Refined Header & Global Element Switcher Pill Rail */

  /* Unified stage jump chips (sleek, zero clunky offset shadows) */
  .chip {
    border: 1.5px solid var(--line);
    box-shadow: none;
    background: var(--surface);
    color: var(--muted);
    transition: border-color 140ms ease, color 140ms ease, box-shadow 140ms ease, transform 100ms ease;
  }
  .chip:hover {
    color: var(--ink);
    border-color: var(--el-pri);
    box-shadow: 0 0 12px var(--el-glow-soft);
    transform: translateY(-1px);
  }
  .chip:active { transform: translateY(0); }

  /* 01 \xB7 Primary Button -> Unified Obsidian Glass Pill with Luminous Element Rim */
  .unleash {
    background: var(--shell-bg);
    border: 2px solid var(--el-pri);
    border-radius: 999px;
    padding: 13px 40px;
    font-size: 18px;
    font-style: normal;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #ffffff;
    box-shadow: 0 0 24px var(--el-glow), var(--shell-spec);
    transition: transform 110ms cubic-bezier(.2, 1.6, .4, 1), box-shadow 160ms ease, border-color 160ms ease;
  }
  .unleash:hover {
    border-color: var(--el-sec);
    box-shadow: 0 0 32px var(--el-glow), inset 0 0 16px var(--el-glow-soft);
    transform: translateY(-1px);
  }
  .unleash.down {
    transform: translateY(2px) scale(0.97);
    box-shadow: 0 0 38px var(--el-glow), inset 0 0 22px var(--el-glow-soft);
  }

  /* 02 \xB7 Beam Clash Slider -> Unified Obsidian Glass Rail & Badge */
  .clash .rail {
    border: 2px solid var(--shell-border);
    background: var(--shell-bg);
    box-shadow: var(--shell-spec);
  }
  .clash .thumb {
    border: 2px solid var(--el-pri);
    box-shadow: 0 0 14px var(--el-glow), inset 0 1px 0 rgba(255, 255, 255, 0.28);
  }
  .clash .val {
    background: var(--shell-bg);
    color: #ffffff;
    border: 1.8px solid var(--el-pri);
    border-radius: 999px;
    padding: 3px 12px;
    font-style: normal;
    font-size: 14px;
    transform: translateX(-50%);
    box-shadow: 0 0 16px var(--el-glow);
  }
  .clash .val.red-lead {
    border-color: var(--el-sec);
    box-shadow: 0 0 18px var(--el-glow);
  }

  /* 04 \xB7 Parry Checkboxes -> Element-Reactive Luminous Rim & Check */
  .parry-row {
    background: var(--shell-bg);
    border: 2px solid var(--shell-border);
    box-shadow: var(--shell-spec);
  }
  .parry-row.checked {
    border-color: var(--el-pri);
    box-shadow: 0 0 22px var(--el-glow-soft), var(--shell-spec);
  }
  .parry-row.crushed {
    border-color: var(--el-sec);
    box-shadow: 0 0 26px var(--el-glow), var(--shell-spec);
  }
  .parry-row .box .hot { stroke: var(--el-pri); }
  .parry-row.crushed .box .hot { stroke: var(--el-sec); }
  .parry-row .box svg { filter: drop-shadow(0 0 7px var(--el-glow)); }
  .parry-tag.t-parry { background: var(--el-grad); border-color: rgba(255, 255, 255, 0.22); box-shadow: 0 0 12px var(--el-glow); }
  .parry-tag.t-crush,
  .parry-tag.t-chain { background: var(--el-pill-bg); color: var(--el-pill-fg); border-color: rgba(255, 255, 255, 0.28); box-shadow: 0 0 14px var(--el-glow); }

  /* 05 \xB7 Flash-Step Toggle -> Element-Reactive Active Track & Thumb */
  .tp {
    border: 2px solid var(--shell-border);
    background: var(--shell-bg);
    box-shadow: var(--shell-spec);
  }
  .tp[aria-checked="true"]:not(.dashing) {
    background: var(--el-grad);
    border-color: var(--el-pri);
    box-shadow: 0 0 26px var(--el-glow), inset 0 1px 10px rgba(255, 255, 255, 0.35);
  }
  .tp[aria-checked="true"] .k {
    box-shadow: 0 0 18px #ffffff, 0 0 30px var(--el-glow);
  }

  /* 06 \xB7 Stance Tabs -> Unified Sleek Obsidian Segmented Rail */
  .tabs {
    border: 2px solid var(--shell-border);
    border-radius: 16px;
    padding: 5px;
    gap: 5px;
    background: var(--shell-bg);
    box-shadow: var(--shell-spec);
  }
  .tabs button {
    font-size: 13.5px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    padding: 9px 20px;
    min-width: 102px;
    background: transparent;
    color: rgba(214, 224, 248, 0.65);
    border: 1.5px solid transparent;
    margin-right: 0;
    border-radius: 11px;
    transition: transform 140ms ease, background 160ms ease, color 160ms ease, border-color 160ms ease, box-shadow 160ms ease;
  }
  .tabs button:hover { color: #ffffff; }
  .tabs button[aria-selected="true"],
  .ac-body.dark .tabs button[aria-selected="true"],
  .tabs button[data-stance="volt"][aria-selected="true"],
  .tabs button[data-stance="void"][aria-selected="true"] {
    color: #ffffff;
    background: rgba(255, 255, 255, 0.09);
    border-color: var(--el-pri);
    transform: translateY(0);
    box-shadow: 0 0 20px var(--el-glow), inset 0 0 12px var(--el-glow-soft);
  }

  /* 07 \xB7 Command Input -> Unified Obsidian Command Bar */
  .ki input {
    font-size: 15.5px;
    font-weight: 700;
    padding: 14px 18px;
    border: 2px solid var(--shell-border);
    border-radius: 15px;
    background: var(--shell-bg);
    color: #f4f7ff;
    box-shadow: var(--shell-spec);
    caret-color: var(--el-pri);
  }
  .ki input::placeholder { color: rgba(186, 198, 232, 0.56); opacity: 1; }
  .ki input:focus,
  .ac-body.dark .ki input:focus {
    outline: none;
    border-color: var(--el-pri);
    box-shadow: 0 0 24px var(--el-glow), inset 0 0 14px var(--el-glow-soft), var(--shell-spec);
  }

  /* 08 \xB7 Radio Group -> Unified Obsidian Lock-On Option Pills */
  .radio-wrap {
    width: min(350px, 88vw);
    padding: 16px 12px 16px 46px;
  }
  .radio { gap: 10px; }
  .radio label {
    padding: 10px 16px;
    border-radius: 14px;
    background: var(--shell-bg);
    border: 2px solid var(--shell-border);
    box-shadow: var(--shell-spec);
    color: rgba(232, 238, 255, 0.85);
    font-size: 15.5px;
    font-weight: 800;
    transition: border-color 160ms ease, box-shadow 160ms ease, color 160ms ease, transform 120ms ease;
  }
  .radio label.lit {
    border-color: var(--el-pri);
    color: #ffffff;
    box-shadow: 0 0 20px var(--el-glow-soft), var(--shell-spec);
  }
  .radio .dot {
    width: 24px;
    height: 24px;
    border: 2px solid rgba(186, 204, 245, 0.42);
    background: rgba(12, 16, 30, 0.85);
    box-shadow: none;
  }
  .radio label.lit .dot {
    border-color: var(--el-pri);
    box-shadow: 0 0 12px var(--el-glow);
  }
  .radio .dot::after,
  .radio label[data-el="Volt"] .dot::after,
  .radio label[data-el="Gale"] .dot::after {
    inset: 4px;
    background: var(--el-pri);
    box-shadow: 0 0 10px var(--el-glow);
  }

  /* 09 \xB7 Singularity Hold -> Unified Obsidian Pill (zero offset shadow, element rim!) */
  .seal-btn {
    border: 2px solid var(--shell-border);
    background: var(--shell-bg);
    box-shadow: var(--shell-spec);
  }
  .seal-btn .seal-fill {
    background: var(--el-grad);
    opacity: 0.42;
    box-shadow: 0 0 16px var(--el-glow);
  }
  .seal-btn.charging,
  .seal-btn.imploding,
  .seal-btn.done {
    border-color: var(--el-pri);
    box-shadow: 0 0 28px var(--el-glow), var(--shell-spec);
    transform: translateY(-2px);
  }
  .seal-btn.done .en {
    color: var(--el-hot);
    text-shadow: 0 0 12px var(--el-glow);
  }

  /* 10 \xB7 Cut-In Alert -> Unified Obsidian Glass Stage & Toast */
  .nm {
    border: 1.5px solid var(--line);
    border-radius: 18px;
    background: rgba(14, 18, 34, 0.04);
    box-shadow: none;
  }
  .ac-body.dark .nm {
    background: rgba(16, 20, 38, 0.42);
    border-color: rgba(255, 255, 255, 0.10);
  }
  .nm .cutin {
    background: var(--el-grad);
    border-top-color: #ffffff;
    border-bottom-color: var(--el-sec);
    box-shadow: 0 0 28px var(--el-glow);
  }
  .nm .toast {
    background: var(--shell-bg);
    border: 2px solid var(--el-pri);
    border-radius: 16px;
    box-shadow: 0 0 24px var(--el-glow), var(--shell-spec);
  }
  .nm .toast .ico {
    background: var(--el-grad);
    border: 1.5px solid rgba(255, 255, 255, 0.45);
    box-shadow: 0 0 14px var(--el-glow);
  }
  .nm .toast b {
    font-style: normal;
    transform: none;
    text-shadow: 0 0 12px var(--el-glow);
  }
  .nm .toast .x:hover { background: var(--el-pri); }
  .nm-send {
    border: 1.5px solid var(--shell-border);
    border-radius: 999px;
    background: var(--shell-bg);
    color: #f4f7ff;
    padding: 8px 18px;
    font-size: 12.5px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    box-shadow: var(--shell-spec);
  }
  .nm-send:hover {
    border-color: var(--el-pri);
    box-shadow: 0 0 16px var(--el-glow-soft), var(--shell-spec);
    transform: translateY(-1px);
  }

  /* 11 \xB7 Dropzone -> Dynamic Global Element Bindings */
  .drop-zone {
    background: var(--shell-bg);
    border-color: var(--shell-border);
    box-shadow: var(--shell-spec);
  }
  .drop-zone::before { border-color: var(--el-glow-soft); }
  .drop-zone svg { stroke: var(--el-tint); }
  .drop-zone:hover,
  .drop-zone.hover {
    border-color: var(--el-pri);
    box-shadow: 0 0 26px var(--el-glow), inset 0 0 20px var(--el-glow-soft);
  }
  .drop-zone.hover::before { border-color: var(--el-pri); }
  .drop-zone.locking {
    border-color: var(--el-sec);
    box-shadow: 0 0 38px var(--el-glow), inset 0 0 30px var(--el-glow-soft);
  }
  .drop-file {
    background: var(--shell-bg);
    border-color: var(--el-pri);
    box-shadow: 0 0 18px var(--el-glow-soft), var(--shell-spec);
  }
  .drop-file .df-ico { stroke: var(--el-tint); }
  .drop-file .df-hint { color: var(--el-tint); }
  .drop-file.dragging {
    border-color: var(--el-sec);
    box-shadow: 0 0 30px var(--el-glow), inset 0 0 14px var(--el-glow-soft);
  }
  .drop-file.dissolving {
    background: var(--el-grad);
    box-shadow: 0 0 42px var(--el-glow), inset 0 0 22px rgba(255, 255, 255, 0.85);
  }
  .drop-verified {
    background: var(--shell-bg);
    border-color: var(--el-pri);
    box-shadow: 0 0 24px var(--el-glow), var(--shell-spec);
  }
  .drop-verified .dv-crest {
    filter: drop-shadow(0 0 8px var(--el-glow));
  }

  /* 12 \xB7 Copy Bar -> Dynamic Global Element Bindings */
  .copy-bar {
    background: var(--shell-bg);
    border-color: var(--shell-border);
    box-shadow: var(--shell-spec);
  }
  .copy-code .cc-cmd { color: var(--el-tint); }
  .copy-bar.stance {
    border-color: var(--el-pri);
    box-shadow: 0 0 24px var(--el-glow), inset 0 0 16px var(--el-glow-soft);
  }
  .copy-bar.cleaving {
    border-color: var(--el-sec);
    box-shadow: 0 0 34px var(--el-glow);
  }
  .copy-bar.copied {
    border-color: var(--el-pri);
    box-shadow: 0 0 18px var(--el-glow-soft), var(--shell-spec);
  }
  .copy-btn:hover,
  .copy-bar.stance .copy-btn {
    border-color: var(--el-pri);
    box-shadow: 0 0 18px var(--el-glow), inset 0 0 12px var(--el-glow-soft);
  }
  .copy-btn.copied {
    border-color: var(--el-sec);
    background: var(--el-pill-bg);
    color: var(--el-pill-fg);
    box-shadow: 0 0 22px var(--el-glow);
  }
  .ac-body.dark .copy-btn.copied {
    border-color: var(--el-sec);
    background: var(--el-pill-bg-dark);
    color: #ffffff;
    box-shadow: 0 0 24px var(--el-glow), inset 0 0 12px var(--el-glow-soft);
  }

  /* =====================================================================
     UPGRADE 04 \xB7 UNIFIED WEBGL2 FIELD + REFRACTIVE SMOKED OBSIDIAN GLASS
     ===================================================================== */
  .ac-body.dark {
    --shell-bg: linear-gradient(155deg, rgba(20, 26, 52, 0.68) 0%, rgba(10, 13, 28, 0.78) 100%);
    --shell-border: rgba(186, 206, 255, 0.30);
    --shell-spec: inset 0 1px 0 rgba(242, 248, 255, 0.24), inset 0 -1px 0 rgba(255, 255, 255, 0.06), inset 0 -4px 14px rgba(0, 0, 0, 0.52);
  }
  .unleash,
  .clash .rail,
  .meter .pill,
  .parry-row,
  .tp,
  .tabs,
  .ki input,
  .radio label,
  .seal-btn,
  .nm .toast,
  .drop-zone,
  .drop-verified,
  .copy-bar {
    backdrop-filter: blur(14px) saturate(1.45);
    -webkit-backdrop-filter: blur(14px) saturate(1.45);
  }
  .ac-body.dark .meter .pill {
    background: var(--shell-bg);
    border-color: var(--shell-border);
    box-shadow: var(--shell-spec), 0 0 22px var(--el-glow-soft);
  }
  .meter .fill,
  .meter.l2 .fill,
  .meter.l3 .fill {
    background:
      linear-gradient(108deg, transparent 0 32%, rgba(255, 255, 255, 0.72) 46%, rgba(255, 255, 255, 0) 58%) 0 0 / 128px 100% repeat-x,
      var(--el-grad);
    box-shadow: inset 0 2px 0 rgba(255, 255, 255, 0.36), 0 0 20px var(--el-glow);
  }
  .meter .lv {
    color: var(--el-hot);
    text-shadow: 0 2px 0 var(--shadow-ink), 0 0 18px var(--el-glow);
  }
  .meter .num {
    mix-blend-mode: normal;
    font-family: var(--font-anime);
    color: #ffffff;
    text-shadow: var(--ink-stroke-sm), 0 0 8px rgba(0, 0, 0, 0.65);
  }
  .tabs-wrap [role="tabpanel"] {
    position: relative;
    z-index: 4;
    margin-top: 26px;
  }

  /* =====================================================================
     ANIME-EXPRESSIVE KINETIC BLADE SHAPES & DISPLAY TYPOGRAPHY
     Angled fighting-game blade geometry
     + heavy italic outlined arcade lettering fused with Obsidian Glass!
     ===================================================================== */
  .ac-body {
    --font-anime: "Noto Sans CJK JP Black", "Noto Sans JP", "Arial Black", "Impact", ui-sans-serif, system-ui, sans-serif;
    --ink-stroke: -1.5px -1.5px 0 #090612, 1.5px -1.5px 0 #090612, -1.5px 1.5px 0 #090612, 2px 2.5px 0 #090612;
    --ink-stroke-sm: -1px -1px 0 #090612, 1px -1px 0 #090612, -1px 1px 0 #090612, 1.5px 1.8px 0 #090612;
  }

  /* 01 \xB7 UNLEASH \u2014 Sculpted Kinetic Katana-Bevel Super Trigger */
  .unleash {
    font-family: var(--font-anime);
    font-size: 22px;
    font-weight: 900;
    font-style: italic;
    letter-spacing: 0.09em;
    padding: 13px 46px 13px 40px;
    border-radius: 5px 22px 5px 22px;
    transform: skewX(-10deg);
    text-shadow: var(--ink-stroke), 0 0 14px var(--el-glow);
    box-shadow: 0 0 26px var(--el-glow), inset 0 1px 0 rgba(255, 255, 255, 0.34), inset 0 -4px 14px rgba(0, 0, 0, 0.62);
  }
  .unleash::before {
    content: "";
    position: absolute;
    left: 7px;
    top: 7px;
    bottom: 7px;
    width: 4.5px;
    border-radius: 2px;
    background: var(--el-grad);
    box-shadow: 0 0 12px var(--el-glow), 0 0 4px #ffffff;
    pointer-events: none;
  }
  .unleash:hover {
    transform: skewX(-12deg) translateY(-2px) scale(1.03);
    border-color: var(--el-sec);
    box-shadow: 0 0 34px var(--el-glow), inset 0 0 18px var(--el-glow-soft);
  }
  .unleash.down {
    transform: skewX(-14deg) translateY(2px) scale(0.96, 0.92);
    box-shadow: 0 0 42px var(--el-glow), inset 0 0 24px var(--el-glow-soft);
  }
  .unleash.rebound {
    transform: skewX(-7deg) translateY(-4px) scale(1.04, 1.07);
  }

  /* 02 \xB7 Beam Clash Rail \u2014 Recessed Slim Track so Pointed Power Beams Never Show Cropped Bar Behind */
  .clash .rail {
    left: 38px;
    right: 38px;
    top: 107px;
    height: 10px;
    border: 1px solid rgba(154, 178, 236, 0.16);
    background: rgba(10, 14, 28, 0.34);
    box-shadow: none;
    opacity: 0.45;
    transition: opacity 180ms ease;
  }
  .clash.ovp-cyan .rail,
  .clash.ovp-red .rail,
  .clash.brk-cyan .rail,
  .clash.brk-red .rail {
    opacity: 0;
    border-color: transparent;
    box-shadow: none;
    animation: none;
  }

  /* 02 \xB7 Beam Clash Badge \u2014 Kinetic Chamfered Arcade Readout */
  .clash .val {
    font-family: var(--font-anime);
    font-size: 16px;
    font-weight: 900;
    font-style: italic;
    letter-spacing: 0.05em;
    padding: 4px 18px 4px 13px;
    border-radius: 4px 14px 4px 14px;
    border: 2px solid var(--el-pri);
    text-shadow: var(--ink-stroke-sm), 0 0 10px var(--el-glow);
    box-shadow: 0 0 18px var(--el-glow), inset 0 1px 0 rgba(255, 255, 255, 0.28);
  }

  /* 04 \xB7 Checkboxes \u2014 Expressive Fighting-Game Combat Badges & Blade Rows */
  .parry-wrap {
    width: min(418px, 92vw);
    padding: 42px 18px 18px;
  }
  .parry-row {
    border-radius: 4px 16px 4px 16px;
    gap: 12px;
    padding: 10px 16px 10px 13px;
    overflow: hidden;
  }
  .parry-row::before {
    content: "";
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 3.5px;
    background: var(--el-grad);
    opacity: 0;
    transition: opacity 160ms ease;
    pointer-events: none;
  }
  .parry-row.checked::before,
  .parry-row.crushed::before {
    opacity: 1;
    box-shadow: 0 0 10px var(--el-glow);
  }
  .parry-row .box {
    border-radius: 4px 9px 4px 9px;
    transform: skewX(-6deg);
  }
  .parry-row .box.punch {
    transform: skewX(-10deg) scale(1.28) rotate(-4deg);
  }
  .parry-row .word {
    font-weight: 850;
    letter-spacing: 0.01em;
    transition: transform 140ms ease, text-shadow 140ms ease;
  }
  .parry-row.checked .word {
    font-style: italic;
    text-shadow: 0 1px 0 #090612, 0 0 12px var(--el-glow-soft);
  }

  /* Expressive Skewed Katana-Slash Combat Callouts: PARRY! / GUARD CRUSH! / 3x CHAIN (balanced italic padding, zero clipping!) */
  .parry-tag {
    position: relative;
    flex: none;
    overflow: hidden;
    font-family: var(--font-anime);
    font-size: 11px;
    font-weight: 900;
    font-style: italic;
    letter-spacing: 0.07em;
    padding: 4px 16px 4px 13px;
    border-radius: 3px 11px 3px 11px;
    border: 2px solid #0b0816;
    transform: skewX(-12deg) scale(0.75) translateX(8px);
    text-shadow: var(--ink-stroke-sm);
    box-shadow: inset 0 1.5px 0 rgba(255, 255, 255, 0.45), 0 0 14px var(--el-glow);
  }
  .parry-tag::after {
    content: "";
    position: absolute;
    top: -4px;
    bottom: -4px;
    left: -35%;
    width: 34%;
    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), transparent);
    transform: skewX(-22deg);
    pointer-events: none;
  }
  .parry-tag.show {
    opacity: 1;
    transform: skewX(-12deg) scale(1) translateX(0);
  }
  .parry-tag.show::after {
    animation: tag-sheen 620ms ease-out 1;
  }
  @keyframes tag-sheen {
    from { left: -40%; }
    to   { left: 125%; }
  }
  .parry-tag.t-parry {
    background: var(--el-grad);
    color: #ffffff;
    border-color: rgba(255, 255, 255, 0.55);
    text-shadow: var(--ink-stroke-sm), 0 0 8px var(--el-glow);
  }
  .parry-tag.t-crush {
    background: linear-gradient(125deg, #ffe670 0%, #ff9818 52%, #e8194a 100%);
    color: #ffffff;
    border-color: #fff2b2;
    text-shadow: var(--ink-stroke-sm);
    box-shadow: inset 0 1.5px 0 rgba(255, 255, 255, 0.55), 0 0 16px rgba(255, 168, 34, 0.72);
  }
  .parry-tag.t-chain {
    background: linear-gradient(125deg, #ffffff 0%, var(--el-sec) 52%, var(--el-pri) 100%);
    color: #ffffff;
    border-color: #ffffff;
    text-shadow: var(--ink-stroke-sm), 0 0 10px var(--el-glow);
    box-shadow: inset 0 1.5px 0 rgba(255, 255, 255, 0.72), 0 0 18px var(--el-glow);
  }

  /* Expressive Fighting-Game KO Banner: ALL CLEAR \xB7 3\xD7 CHAIN (Zero header overlap!) */
  .all-clear-pill {
    top: 4px;
    right: 20px;
    padding: 5px 19px 5px 15px;
    border-radius: 3px 13px 3px 13px;
    font-family: var(--font-anime);
    font-size: 12.5px;
    font-weight: 900;
    font-style: italic;
    letter-spacing: 0.10em;
    color: #ffffff;
    background: linear-gradient(115deg, var(--el-deep) 0%, var(--el-pri) 46%, var(--el-sec) 100%);
    border: 2px solid #ffffff;
    text-shadow: var(--ink-stroke-sm), 0 0 10px var(--el-glow);
    box-shadow: inset 0 2px 0 rgba(255, 255, 255, 0.50), 0 0 22px var(--el-glow), 0 0 8px rgba(255, 255, 255, 0.45);
    transform: skewX(-13deg) scale(0.65) rotate(-2deg);
  }
  .all-clear-pill::before {
    content: "\u25B8 ";
    color: var(--el-hot);
  }
  .all-clear-pill::after {
    content: " \u25C2";
    color: var(--el-hot);
  }
  .all-clear-pill.show {
    opacity: 1;
    transform: skewX(-13deg) scale(1) rotate(-2deg);
  }

  /* 06 \xB7 Stance Tabs \u2014 Chamfered Kinetic Stance Blade Rail */
  .tabs {
    border-radius: 6px 18px 6px 18px;
    transform: skewX(-5deg);
  }
  .tabs button {
    font-family: var(--font-anime);
    font-size: 13.5px;
    font-weight: 900;
    font-style: italic;
    letter-spacing: 0.08em;
    border-radius: 4px 12px 4px 12px;
  }
  .tabs button[aria-selected="true"],
  .ac-body.dark .tabs button[aria-selected="true"],
  .tabs button[data-stance="volt"][aria-selected="true"],
  .tabs button[data-stance="void"][aria-selected="true"] {
    text-shadow: var(--ink-stroke-sm), 0 0 12px var(--el-glow);
  }

  /* 08 \xB7 Lock-On Radio \u2014 Chamfered Kinetic Option Blades */
  .radio label {
    border-radius: 4px 16px 4px 16px;
    font-family: var(--font-anime);
    font-style: italic;
    font-weight: 900;
    letter-spacing: 0.04em;
  }
  .radio label.lit {
    transform: skewX(-4deg) translateX(3px);
    text-shadow: var(--ink-stroke-sm), 0 0 10px var(--el-glow);
  }

  /* 09 \xB7 Singularity Hold \u2014 Kinetic Katana Trigger */
  .seal-btn {
    border-radius: 6px 22px 6px 22px;
    transform: skewX(-7deg);
  }
  .seal-btn .en {
    font-family: var(--font-anime);
    font-style: italic;
    font-weight: 900;
    letter-spacing: 0.08em;
    text-shadow: var(--ink-stroke-sm), 0 0 10px var(--el-glow);
  }
  .seal-btn.charging,
  .seal-btn.imploding,
  .seal-btn.done {
    transform: skewX(-10deg) translateY(-2px);
  }

  /* 10 \xB7 Cut-In Trigger & 12 \xB7 Copy Button + Header CTA \u2014 Matching Blade Geometry & Optical Italic Spacing */
  .nm-send {
    font-family: var(--font-anime);
    font-style: italic;
    font-weight: 900;
    letter-spacing: 0.07em;
    padding-left: 16px;
    padding-right: 20px;
    border-radius: 4px 14px 4px 14px;
    transform: skewX(-9deg);
    text-shadow: var(--ink-stroke-sm);
  }
  .nm-send:hover {
    transform: skewX(-11deg) translateY(-1px);
  }
  .copy-btn {
    font-family: var(--font-anime);
    font-style: italic;
    font-weight: 900;
    letter-spacing: 0.09em;
    padding-left: 15px;
    padding-right: 19px;
    border-radius: 4px 12px 4px 12px;
    transform: skewX(-9deg);
    text-shadow: var(--ink-stroke-sm);
  }
  .copy-btn:hover {
    transform: skewX(-11deg) translateY(-1px);
  }
  .copy-btn.copied {
    color: #ffffff;
    background: var(--el-grad);
    border-color: #ffffff;
    text-shadow: var(--ink-stroke-sm), 0 0 10px var(--el-glow);
  }

  /* =====================================================================
     AAA WOW-FACTOR UPGRADE SUITE:
     1) Localized 125ms Chromatic Aberration Impact Recoil (.rgb-hit)
     2) Pointer-Tracked 3D Obsidian Glass Parallax & Live Specular Spotlight
     3) Control 06 Sliding Blade Indicator & flash-step Ghost Afterimages
     4) Control 07 Fighting-Game Typing Combo Counter (.ki-combo)
     5) Control 10 Glowing 14-deg Katana Bisect Seam (.bisect-seam)
     ===================================================================== */
  @keyframes sakuga-rgb-hit {
    0%   { filter: drop-shadow(-3.4px 0 0 rgba(255, 34, 96, 0.94)) drop-shadow(3.4px 0 0 rgba(46, 240, 255, 0.94)) brightness(1.20); }
    38%  { filter: drop-shadow(2.2px -1px 0 rgba(255, 34, 96, 0.75)) drop-shadow(-2.2px 1px 0 rgba(46, 240, 255, 0.75)) brightness(1.08); }
    72%  { filter: drop-shadow(-1.1px 0 0 rgba(255, 34, 96, 0.42)) drop-shadow(1.1px 0 0 rgba(46, 240, 255, 0.42)); }
    100% { filter: none; }
  }
  .rgb-hit {
    animation: sakuga-rgb-hit 130ms steps(3, end) 1;
  }
  .cell {
    transform-style: preserve-3d;
    transform: rotateX(var(--rx, 0deg)) rotateY(var(--ry, 0deg));
    transition: transform 240ms cubic-bezier(0.2, 0.85, 0.3, 1), border-color 180ms ease, box-shadow 220ms ease;
    will-change: transform;
  }
  .cell::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    pointer-events: none;
    z-index: 1;
    opacity: var(--glint, 0);
    background: radial-gradient(
      290px circle at var(--mx, 50%) var(--my, 50%),
      rgba(255, 255, 255, 0.14) 0%,
      var(--el-glow-soft) 28%,
      transparent 66%
    );
    transition: opacity 220ms ease;
  }
  .ac-body:not(.dark) .cell::after {
    background: radial-gradient(
      270px circle at var(--mx, 50%) var(--my, 50%),
      rgba(255, 255, 255, 0.52) 0%,
      var(--el-glow-soft) 26%,
      transparent 64%
    );
  }
  .cell > * {
    position: relative;
    z-index: 2;
  }

  /* 06 \xB7 Stance Tabs \u2014 Sliding Glowing Blade Slider & Chromatic Afterimages */
  .tabs {
    position: relative;
    overflow: visible;
  }
  .tabs .tab-slider {
    position: absolute;
    top: 4px;
    bottom: 4px;
    left: 4px;
    width: 96px;
    z-index: 1;
    border-radius: 4px 12px 4px 12px;
    background: var(--el-grad);
    border: 1.5px solid rgba(255, 255, 255, 0.72);
    box-shadow: 0 0 22px var(--el-glow), inset 0 1.5px 0 rgba(255, 255, 255, 0.55);
    pointer-events: none;
    transition:
      left 240ms cubic-bezier(0.18, 1.48, 0.34, 1),
      width 240ms cubic-bezier(0.18, 1.48, 0.34, 1),
      box-shadow 180ms ease;
  }
  .tabs .tab-ghost {
    position: absolute;
    top: 4px;
    bottom: 4px;
    z-index: 0;
    border-radius: 4px 12px 4px 12px;
    pointer-events: none;
    mix-blend-mode: screen;
  }
  .tabs button {
    position: relative;
    z-index: 3;
    background: transparent !important;
    border-color: transparent !important;
    box-shadow: none !important;
  }
  .tabs button[aria-selected="true"],
  .ac-body.dark .tabs button[aria-selected="true"],
  .tabs button[data-stance="volt"][aria-selected="true"],
  .tabs button[data-stance="void"][aria-selected="true"] {
    background: transparent !important;
    color: #ffffff !important;
    transform: translateY(-1px);
    box-shadow: none !important;
    text-shadow: var(--ink-stroke-sm), 0 0 14px var(--el-glow);
  }

  /* 07 \xB7 Command Input \u2014 Slanted Arcade Fighting-Game Typing Combo Counter */
  .ki-combo {
    position: absolute;
    top: -4px;
    right: 16px;
    z-index: 10;
    display: flex;
    align-items: baseline;
    gap: 5px;
    padding: 4px 17px 4px 12px;
    border-radius: 3px 12px 3px 12px;
    background: linear-gradient(125deg, rgba(16, 14, 34, 0.90) 0%, var(--el-deep) 65%, var(--el-pri) 100%);
    border: 2px solid rgba(255, 255, 255, 0.72);
    box-shadow: 0 0 20px var(--el-glow), inset 0 1px 0 rgba(255, 255, 255, 0.45);
    transform: skewX(-13deg) scale(0.55) translateY(8px);
    opacity: 0;
    pointer-events: none;
    transition: opacity 150ms ease, transform 180ms cubic-bezier(0.2, 1.85, 0.35, 1), box-shadow 180ms ease;
  }
  .ki-combo.show {
    opacity: 1;
    transform: skewX(-13deg) scale(1) translateY(0);
  }
  .ki-combo.pop {
    transform: skewX(-16deg) scale(1.22, 0.90) translateY(-3px);
    box-shadow: 0 0 32px var(--el-glow), 0 0 12px #ffffff;
  }
  .ki-combo.finisher {
    background: linear-gradient(120deg, #ffffff 0%, var(--el-hot) 28%, var(--el-sec) 72%, var(--el-pri) 100%);
    border-color: #ffffff;
    box-shadow: 0 0 36px var(--el-glow), 0 0 18px #ffffff;
  }
  .ki-combo .kc-lbl {
    font-family: var(--font-anime);
    font-style: italic;
    font-size: 10px;
    font-weight: 900;
    letter-spacing: 0.12em;
    color: var(--el-hot);
    text-shadow: var(--ink-stroke-sm);
  }
  .ki-combo .kc-num {
    font-family: var(--font-anime);
    font-style: italic;
    font-size: 24px;
    line-height: 1;
    font-weight: 900;
    color: #ffffff;
    text-shadow: var(--ink-stroke), 0 0 14px var(--el-glow);
  }
  .ki-combo .kc-hits {
    font-family: var(--font-anime);
    font-style: italic;
    font-size: 11px;
    font-weight: 900;
    letter-spacing: 0.08em;
    color: #ffffff;
    text-shadow: var(--ink-stroke-sm);
  }

  /* 10 \xB7 Cut-In Alert \u2014 Molten 14-deg Diagonal Katana Bisect Seam Flash */
  .nm .bisect-seam {
    position: absolute;
    left: -14%;
    right: -14%;
    top: 50%;
    height: 5px;
    z-index: 12;
    pointer-events: none;
    border-radius: 999px;
    background: linear-gradient(90deg, transparent 0%, var(--el-pri) 12%, #ffffff 48%, var(--el-sec) 86%, transparent 100%);
    box-shadow: 0 0 16px #ffffff, 0 0 30px var(--el-glow), 0 0 48px var(--el-pri);
    transform: translateY(-50%) rotate(-10.5deg) scaleX(0);
    opacity: 0;
  }
  .nm .toast.half {
    box-shadow: 0 0 22px var(--el-glow), inset 0 1px 0 rgba(255, 255, 255, 0.36);
  }

/* \u2500\u2500 drop-in overrides: a control is just its stage, no gallery card \u2500\u2500 */
.ac-body .cell { padding: 0; min-height: 0; transform: none; will-change: auto; }
.ac-body .cell::after { display: none; }
.ac-body .cell-head { display: none; }
.ac-body .line { display: none; }
:host([status]) .ac-body .line { display: block; }

/* demo-only parts: the gallery's preset buttons, and the dropzone's pretend file */
:host(:not([demo])) .ac-body :is(.meter-chips, .clash-chips, .seal-chips, .tp-chips, .parry-chips, .drop-chips, .copy-chips) { display: none !important; }
:host(:not([demo])) .ac-body .drop-file { visibility: hidden; pointer-events: none; }
:host(:not([demo])) .ac-body .nm-send { display: none; }
`;var _t="../sounds/";function Ut(){let L=document.documentElement,e={dark:L.dataset.auraTheme==="dark",stepped:L.dataset.auraMotion==="twos",el:me[L.dataset.auraElement]?L.dataset.auraElement:"arcane"},o=new Set,t=new Set,s=null;pe.base=new URL(_t,import.meta.url),Ge(e.el),document.head.append(Object.assign(document.createElement("style"),{textContent:":where(html, body){overflow-x:clip}"}));let i=null,a=f=>{f.adoptedStyleSheets!==void 0&&typeof CSSStyleSheet=="function"&&"replaceSync"in CSSStyleSheet.prototype?(i||(i=new CSSStyleSheet,i.replaceSync(qe)),f.adoptedStyleSheets=[i]):f.prepend(Object.assign(document.createElement("style"),{textContent:qe}))},n=f=>f==="thunder"?1:f==="solar"?2:0,l=()=>{for(let f of t)f({...e})};function p(f){e.dark=f==="dark"||f===!0;for(let k of o)k._applyTheme();s?.setTheme(e.dark),l()}function v(f){e.stepped=f==="twos"||f===!0;for(let k of o)k._applyMotion();s&&(s.stepped=e.stepped),l()}function w(f,{wave:k=!1}={}){let u=me[e.el],d=Ge(f);e.el=d.id;for(let h of o)h._applyElement(d);return s?.setElement(d,{wave:k&&u.id!==d.id}),u.id!==d.id&&pe.elementShift?.(d.id),l(),d.id}let r=".unleash, .meter .pill, .tp, .tabs, .ki input, .seal-btn, .toast, .drop-zone, .drop-verified, .copy-bar";function y(){s&&s.trackPills([...o].flatMap(f=>[...f.shadowRoot.querySelectorAll(r)]))}function x(f=!0){return f&&!s?(s=new Ie,s.setSolo(!1),s.setTheme(e.dark),s.stepped=e.stepped,s.setElement(me[e.el]),y()):!f&&s&&(s.cv?.remove(),s.ok=!1,s=null),!!s}return addEventListener("resize",()=>{for(let f of o)f._layout();s&&(s.rectsDirty=!0)}),{version:"1.0.0",ELEMENTS:me,ELEMENT_KEYS:mt,state:e,sound:pe,instances:o,adopt:a,elStyleIdx:n,trackPills:y,setTheme:p,setMotion:v,setElement:w,get theme(){return e.dark?"dark":"paper"},get motion(){return e.stepped?"twos":"smooth"},get element(){return e.el},get muted(){return pe.muted},set muted(f){pe.muted=!!f,l()},field:x,get fieldOn(){return!!s},get glass(){return s},sounds(f){pe.base=new URL(f,document.baseURI),pe._loading=!1,pe.buffers?.clear?.(),pe.ctx&&pe._loadSamples(pe.ctx)},on(f){return t.add(f),()=>t.delete(f)},AuraLayer:De,registerAura:pt,VfxCanvas:ze,spawnSfx:vt,mountLiveSfx:wt,getElement:ut}}var N=window.AuraClash||=Ut();function Nt(L){return new Proxy(document,{get(e,o){if(o==="getElementById")return s=>L.getElementById(s);if(o==="querySelector")return s=>L.querySelector(s);if(o==="querySelectorAll")return s=>L.querySelectorAll(s);let t=Reflect.get(e,o);return typeof t=="function"?t.bind(e):t}})}var Oe=class extends HTMLElement{connectedCallback(){if(this._built){N.instances.add(this),N.trackPills();return}this._built=!0;let e=this.constructor,o=this.attachShadow({mode:"open"});N.adopt(o);let t=this._body=document.createElement("div");t.className="ac-body",t.innerHTML=`<section class="cell" data-k="${e.key}">${e.markup}</section><p class="sr" aria-live="polite"></p>`,o.append(t),this._cell=t.firstElementChild,this._live=t.lastElementChild,this._auras=[],this._fxs=[],this._layouts=[],N.instances.add(this),this._applyTheme(),this._applyMotion(),t.dataset.el=N.state.el;let s={},i=this,a={root:o,body:t,cell:this._cell,host:this,document:Nt(o),soloKey:this.hasAttribute("featured")?e.key:null,state:N.state,ELEMENTS:N.ELEMENTS,getElement:N.getElement,elStyleIdx:N.elStyleIdx,sound:N.sound,spawnSfx:N.spawnSfx,mountLiveSfx:N.mountLiveSfx,layoutCallbacks:this._layouts,api:new Proxy(s,{set(l,p,v){l[p]=v;for(let[w,r]of Object.entries(Object.getOwnPropertyDescriptors(v)))w in e.prototype&&!(w in HTMLElement.prototype)||w in HTMLElement.prototype&&w!=="focus"&&w!=="blur"||Object.defineProperty(i,w,{...r,configurable:!0});return!0}}),makeAura:(l,p)=>{let v=N.registerAura(new N.AuraLayer(l,p));return v.dark=N.state.dark,v.stepped=N.state.stepped,v._followEl=p?.followElement!==!1,v._followEl&&N.ELEMENTS[N.state.el]&&v.setPalette(N.ELEMENTS[N.state.el].aura),p?.mode==="brushRibbon"&&(v.p2=N.elStyleIdx(N.state.el)),this._auras.push(v),v},makeFx:(l,p)=>{let v=new N.VfxCanvas(l,p);return v.dark=N.state.dark,v.stepped=N.state.stepped,this._fxs.push(v),v},shake(l,p=6,v=260){l?.animate([{transform:`translate(${p}px, ${-p*.7}px)`},{transform:`translate(${-p*.9}px, ${p*.6}px)`},{transform:`translate(${p*.65}px, ${p*.4}px)`},{transform:`translate(${-p*.4}px, ${-p*.3}px)`},{transform:"translate(0, 0)"}],{duration:v,easing:"linear"})},flashHot:(l,p=900)=>{l?.classList.add("hot"),this.classList.add("aura-hot"),this.style.zIndex="6",clearTimeout(this._hotTimer),this._hotTimer=setTimeout(()=>{l?.classList.remove("hot"),this.classList.remove("aura-hot"),this.style.zIndex=""},p)},rgbRecoil(l){l&&(l.classList.remove("rgb-hit"),l.offsetWidth,l.classList.add("rgb-hit"),clearTimeout(l._rgbTimer),l._rgbTimer=setTimeout(()=>l.classList.remove("rgb-hit"),155))},emit:(l,p)=>this.dispatchEvent(new CustomEvent(l,{detail:p,bubbles:!0,composed:!0})),announce:l=>{this._live.textContent="",requestAnimationFrame(()=>{this._live.textContent=l})}};this._ctx=a;let n=this._cell.querySelector(".line");n&&new MutationObserver(()=>this.dispatchEvent(new CustomEvent("aura-status",{detail:n.textContent,bubbles:!0,composed:!0}))).observe(n,{childList:!0,characterData:!0,subtree:!0}),this.setup(a),this.bridge?.(a),new ResizeObserver(()=>this._layout()).observe(this),N.trackPills()}disconnectedCallback(){N.instances.delete(this),N.trackPills()}_layout(){cancelAnimationFrame(this._lr),this._lr=requestAnimationFrame(()=>{for(let e of this._layouts)e();N.glass&&(N.glass.rectsDirty=!0)})}_applyTheme(){this._body?.classList.toggle("dark",N.state.dark);for(let e of this._auras||[])e.dark=N.state.dark;for(let e of this._fxs||[])e.dark=N.state.dark}_applyMotion(){for(let e of this._auras||[])e.stepped=N.state.stepped;for(let e of this._fxs||[])e.stepped=N.state.stepped}_applyElement(e){if(!this._body)return;this._body.dataset.el=e.id;for(let t of this._auras)t._followEl!==!1&&t.setPalette(e.aura),t.mode===8&&(t.p2=N.elStyleIdx(e.id));let o=["dv-cr-0","dv-cr-1","dv-cr-2"].map(t=>this.shadowRoot.getElementById(t));[e.hex.crest0,e.hex.crest1,e.hex.crest2].forEach((t,s)=>o[s]?.setAttribute("stop-color",t)),this.onElement?.(e)}};function yt(L,e){return customElements.get(L)||customElements.define(L,e),e}var Ht=`
<div class="stage" id="s-meter">
  <div class="meter-wrap">
    <div class="meter" role="progressbar" aria-label="Super meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0">
      <div class="lv">LV.0</div>
      <div class="pill">
        <div class="fill"></div>
        <i class="seg" style="left:33.33%"></i>
        <i class="seg" style="left:66.66%"></i>
        <b class="num" style="left:16.66%">1</b>
        <b class="num" style="left:50%">2</b>
        <b class="num" style="left:83.33%">3</b>
      </div>
    </div>
    <div class="meter-chips" aria-label="Jump to meter level">
      <button class="chip" type="button" data-lv="replay">Replay</button>
      <button class="chip" type="button" data-lv="1">LV.1</button>
      <button class="chip" type="button" data-lv="2">LV.2</button>
      <button class="chip" type="button" data-lv="3">LV.3 Max</button>
    </div>
  </div>
</div>
<p class="line" id="l-meter">Charging super gauge. Click bar or pick a stage.</p>
`,We=class extends Oe{static key="meter";static markup=Ht;setup(e){let{document:o,soloKey:t,state:s,ELEMENTS:i,getElement:a,elStyleIdx:n,sound:l,spawnSfx:p,mountLiveSfx:v,layoutCallbacks:w,api:r,makeAura:y,makeFx:x,shake:f,flashHot:k,rgbRecoil:u,announce:d}=e;(()=>{let h=o.getElementById("s-meter"),M=h.closest(".cell"),c=h.querySelector(".meter"),b=c.querySelector(".pill"),P=c.querySelector(".fill"),E=c.querySelector(".lv"),S=o.getElementById("l-meter"),g=140,T=36,A=g+T/2,I=136,G=104,q=92,C=y(c,{mode:"flameBar",palette:"solar",height:20,speed:1.3,z:4}),Y=x(c,{z:2,bleed:140}),W=x(c,{z:7,bleed:160}),D=0,xe=100,R=0,ce=e.host.hasAttribute("demo")&&(!t||t==="meter"),se=0,be=0,ge=0,Xe=0,Ke=0,Ye=0,Fe=0,Me=null,ve=()=>Math.max(120,b.offsetWidth||c.clientWidth);function Se(m,z){Me&&(Me.remove(),Me=null),m&&(Me=v(c,m,z))}let kt=[{ox:.14,a:2.32,len:84,w:5,minLv:2,kinks:[.1,-.14,.08]},{ox:.34,a:1.92,len:74,w:4.5,minLv:2,kinks:[-.09,.12,-.07]},{ox:.52,a:1.54,len:92,w:5.6,minLv:2,kinks:[.08,-.11,.1]},{ox:.68,a:1.18,len:78,w:4.8,minLv:2,kinks:[-.11,.09,-.08]},{ox:.86,a:.78,len:88,w:5.2,minLv:2,kinks:[.09,.12,-.1]},{ox:.04,a:2.75,len:105,w:6,minLv:3,kinks:[-.08,.14,-.1]},{ox:.96,a:.38,len:108,w:6,minLv:3,kinks:[.08,-.14,.1]},{ox:.24,a:2.08,len:66,w:4.2,minLv:3,kinks:[.12,-.08,.06]},{ox:.78,a:.96,len:72,w:4.4,minLv:3,kinks:[-.12,.08,-.06]},{ox:.44,a:1.72,len:64,w:4,minLv:3,kinks:[-.07,-.11,.09]},{ox:.6,a:1.34,len:68,w:4.2,minLv:3,kinks:[.07,.11,-.09]}],Tt=[...Array(30)].map((m,z)=>({x:-.12+z/29*1.24+(Math.random()-.5)*.04,y:Math.random(),vy:.38+Math.random()*.65,sz:3.8+Math.random()*6.2,rot:Math.random()*6.28,rv:(Math.random()-.5)*8.5,isShard:z%3===0,col:z%3===0?"#ffdf58":z%2===0?"#ff3358":"#38e4ff",alpha:0}));function Ce(m,z,V,F,X,{phase:B,speed:j,color:Q,core:fe,ampY:de,width:U,alpha:ee}){if(ee<=.01)return;let Z=48,ie=V*.001*j+B,_=42,te=z+_*2,K=2.4;m.save(),F&&(m.globalCompositeOperation="lighter");let J=[],le=()=>{if(J.length<3){J=[];return}let oe=(H,ne,he)=>{let ae=[],ue=[];for(let $=0;$<J.length;$++){let ke=$/(J.length-1),Te=Math.pow(Math.sin(ke*Math.PI),.78),ye=H*Te*.5,Ae=J[Math.max(0,$-1)],Ee=J[Math.min(J.length-1,$+1)],tt=Ee[0]-Ae[0],ot=Ee[1]-Ae[1],at=Math.hypot(tt,ot)||1,rt=-ot/at,st=tt/at;ae.push([J[$][0]+rt*ye,J[$][1]+st*ye]),ue.push([J[$][0]-rt*ye,J[$][1]-st*ye])}m.beginPath(),m.moveTo(ae[0][0],ae[0][1]);for(let $=1;$<ae.length;$++)m.lineTo(ae[$][0],ae[$][1]);for(let $=ue.length-1;$>=0;$--)m.lineTo(ue[$][0],ue[$][1]);m.closePath(),m.globalAlpha=he*ee,m.fillStyle=ne,m.fill()};oe(U*(F?3.2:2.1),Q,F?.24:.22),oe(U*1.15,Q,.86),oe(U*.42,fe,.98),J=[]};for(let oe=0;oe<=Z;oe++){let H=oe/Z,ne=Math.sin(H*Math.PI),he=H*Math.PI*2*K-ie*6.5,ae=Math.cos(he);if(X==="front"?ae>=-.06:ae<=.06){let $=-_+H*te,ke=Math.sin(H*17-ie*14)*5.2*ne,Te=A+Math.sin(he)*de*(.42+.68*ne)-ne*12+ke;J.push([$,Te])}else le()}le(),m.restore()}Y.addPersistent((m,z,V)=>{let F=ve(),X=R>=3?1:R===2?.72:0;if(se+=(X-se)*.1,se>.02){let U=.72+.28*Math.sin(z*.012);m.save();let ee=m.createRadialGradient(F*.5,A+14,16,F*.5,A+24,F*.64);ee.addColorStop(0,V?`rgba(255, 110, 24, ${.28*se*U})`:`rgba(38, 22, 48, ${.24*se})`),ee.addColorStop(.55,V?`rgba(232, 25, 74, ${.12*se})`:`rgba(232, 60, 24, ${.08*se})`),ee.addColorStop(1,"rgba(0,0,0,0)"),m.fillStyle=ee,m.beginPath(),m.ellipse(F*.5,A+24,F*.66,56,0,0,Math.PI*2),m.fill();for(let Z of kt){if(R<Z.minLv)continue;let ie=Z.ox*F,_=g+T-2,te=R>=3?1.12:.76,K=[[ie,_]],J=Z.a;for(let H=0;H<Z.kinks.length;H++){J+=Z.kinks[H];let ne=Z.len*te*(H+1)/Z.kinks.length;K.push([ie+Math.cos(J)*ne,_+Math.sin(J)*ne*.72])}let le=[],oe=[];for(let H=0;H<K.length;H++){let ne=H/(K.length-1),he=Z.w*(R>=3?1.18:.9)*Math.pow(1-ne,1.3)*.5,ae=K[H],ue=K[Math.min(K.length-1,H+1)],$=K[Math.max(0,H-1)],ke=ue[0]-$[0],Te=ue[1]-$[1],ye=Math.hypot(ke,Te)||1,Ae=-Te/ye,Ee=ke/ye;le.push([ae[0]+Ae*he,ae[1]+Ee*he]),oe.push([ae[0]-Ae*he,ae[1]-Ee*he])}m.globalAlpha=se,m.fillStyle=V?"#1a1226":"#21182c",m.beginPath(),m.moveTo(le[0][0],le[0][1]);for(let H=1;H<le.length;H++)m.lineTo(le[H][0],le[H][1]);for(let H=oe.length-1;H>=0;H--)m.lineTo(oe[H][0],oe[H][1]);m.closePath(),m.fill(),m.strokeStyle=R>=3?"#ffcb38":"#ff6a22",m.lineWidth=R>=3?1.8:1.1,m.globalAlpha=se*U*(R>=3?.95:.65),m.beginPath(),m.moveTo(K[0][0],K[0][1]);for(let H=1;H<K.length-1;H++)m.lineTo(K[H][0],K[H][1]);m.stroke()}m.restore()}let B=R>=3?1:R===2?.45:0;if(be+=(B-be)*.1,be>.02){let U=F*.5,ee=A-12,Z=R>=3?28:16,ie=Math.floor(z/70);m.save(),V&&(m.globalCompositeOperation="lighter");for(let _=0;_<Z;_++){let te=Math.sin(_*12.9898+ie*78.233)*43758.5453,K=te-Math.floor(te),J=_/Z*Math.PI*2+(K-.5)*.14,le=(148+K*48)*(Math.abs(Math.cos(J))*.76+.54),oe=le+(44+K*54)*(R>=3?1.15:.75),ne=_%4===0?"#38e4ff":_%2===0?"#ffbe2e":V?"#ff2a55":"#261b34";m.strokeStyle=ne,m.globalAlpha=be*(.28+.4*K)*(V?.85:.58),m.lineWidth=1.2+K*2,m.beginPath(),m.moveTo(U+Math.cos(J)*le,ee+Math.sin(J)*le*.54),m.lineTo(U+Math.cos(J)*oe,ee+Math.sin(J)*oe*.54),m.stroke()}m.restore()}let j=a();R>=2&&Ce(m,F,z,V,"back",{phase:0,speed:R>=3?1.45:.9,color:j.hex.pri,core:j.hex.light,ampY:R>=3?52:34,width:R>=3?6.2:4.2,alpha:R>=3?.9:.65}),R>=3&&Ce(m,F,z,V,"back",{phase:Math.PI,speed:-1.65,color:j.hex.sec,core:"#ffffff",ampY:58,width:5.2,alpha:.88});let Q=R>=3?1:R===2?.85:R===1?.35:0,fe=.016,de=R>=3?2.35:R===2?1.45:.75;for(let U of Tt){if(U.alpha+=(Q-U.alpha)*.1,U.alpha<.02)continue;U.y+=U.vy*de*fe,U.y>1&&(U.y=0,U.x=-.14+Math.random()*1.28),U.rot+=U.rv*de*fe;let ee=U.x*F+Math.sin(z*.007+U.rot)*(R>=3?11:6),Z=A+58-U.y*(R>=3?240:R===2?175:100),ie=Math.sin(U.y*Math.PI)*U.alpha,_=U.sz*(R>=3?1.25:R===2?1.05:.75);if(m.save(),m.translate(ee,Z),m.globalAlpha=ie*(U.isShard?.96:.92),U.isShard){V&&(m.globalCompositeOperation="lighter");let te=_*(R>=3?6.2:4),K=m.createLinearGradient(0,-te,0,te*.4);K.addColorStop(0,"#ffffff"),K.addColorStop(.45,U.col),K.addColorStop(1,"rgba(255,200,50,0)"),m.fillStyle=K,m.beginPath(),m.moveTo(0,-te),m.lineTo(_*.42,0),m.lineTo(0,te*.45),m.lineTo(-_*.42,0),m.closePath(),m.fill()}else m.rotate(U.rot),m.fillStyle=V?"#3c3458":"#352c48",m.strokeStyle=R>=3?"#ffda48":R===2?"#ff8828":"#17121f",m.lineWidth=R>=3?1.8:1.35,m.beginPath(),m.moveTo(-_,_*.35),m.lineTo(-_*.3,-_*.85),m.lineTo(_*.9,-_*.3),m.lineTo(_*.48,_*.75),m.closePath(),m.fill(),m.stroke();m.restore()}}),W.addPersistent((m,z,V)=>{let F=ve(),X=a();R>=2&&Ce(m,F,z,V,"front",{phase:0,speed:R>=3?1.45:.9,color:X.hex.pri,core:X.hex.light,ampY:R>=3?52:34,width:R>=3?6.2:4.2,alpha:R>=3?.94:.72}),R>=3&&Ce(m,F,z,V,"front",{phase:Math.PI,speed:-1.65,color:X.hex.sec,core:"#ffffff",ampY:58,width:5.2,alpha:.92})});function $e(){let m=ve();C.place(-I,-G,m+I*2,g+T+G+q,{cx:I+m/2,cy:G+A,hw:m/2,hh:T/2,r:T/2}),C.p1=I+D/100*m}w.push($e),$e();function we(m=1,z="normal"){let V=ve(),F=Math.max(40,D/100*V);for(let X=0;X<m;X++){let B,j,Q,fe,de=2.2,U=230,ee=.26;if(z==="ultra"||z==="wild"){let _=z==="ultra",te=Math.random();if(te<.34)B=-34+Math.random()*(V*.36),Q=V*.6+Math.random()*(V*.54),j=A+(Math.random()-.5)*(_?88:60),fe=A+(Math.random()-.5)*(_?96:66),de=_?2.9+Math.random()*1:2.4,U=270,ee=.28;else if(te<.62)B=12+Math.random()*(V-24),Q=B+(Math.random()-.5)*145,j=A+(Math.random()-.5)*24,fe=g-(_?76+Math.random()*88:54+Math.random()*54),de=_?2.6:2.1,U=230,ee=.31;else if(te<.84){let K=Math.random()<.5;B=K?V-6:6,Q=K?V+(_?82+Math.random()*56:48+Math.random()*38):-(_?82+Math.random()*56:48+Math.random()*38),j=A+(Math.random()-.5)*20,fe=A+(Math.random()-.5)*(_?105:70),de=_?2.8:2.2,U=240,ee=.29}else B=24+Math.random()*(V-48),Q=B+(Math.random()-.5)*95,j=g+T,fe=g+T+(_?54+Math.random()*44:38+Math.random()*28),de=2.4,U=220,ee=.3}else{let _=65+Math.random()*145;B=Math.max(8,Math.random()*Math.max(20,F-_*.45)),Q=Math.min(F+24,B+_),j=A-6+(Math.random()-.5)*44,fe=A+(Math.random()-.5)*52}let Z=a(),ie=Math.random()<.45;W.bolt(B,j,Q,fe,{dur:U,width:de,jag:ee,midColor:ie?Z.hex.light:Z.hex.boltMid,outerColor:ie?Z.hex.sec:Z.hex.boltOut,outerColorDark:ie?Z.hex.sec:Z.hex.boltDark})}}function je(m,z=!1){R=m;let V=["LV.0","LV.1","LV.2","LV.3 MAX!"];if(E.textContent=V[R]||"LV.3 MAX!",c.classList.toggle("l1",R===1),c.classList.toggle("l2",R===2),c.classList.toggle("l3",R===3),!t||t==="meter"){let j=o.getElementById("x-steps");j&&j.querySelectorAll("span[data-st]").forEach(Q=>{Q.classList.toggle("on",Number(Q.dataset.st)===R)})}E.classList.remove("pop"),E.offsetWidth,R>0&&(E.classList.add("pop"),setTimeout(()=>E.classList.remove("pop"),320));let F=ve(),X=D/100*F,B=a();if(R===0){C.setPalette(B.aura),C.height=18,C.level=.35,C.speed=1.2,C.on=!1,Se(null),S.textContent="Charging super gauge. Click bar or pick a stage.";return}R===1?(C.setPalette(B.aura),C.height=36,C.level=1.15,C.speed=1.55,C.on=!0,Se(null),z||(l.levelUp(1),f(c,3.5,160),W.ring(X,A,{r0:10,r1:66,dur:320,color:B.hex.sec,outerColor:B.hex.pri,width:6.5}),W.glint(X,A,{r:26,dur:240,color:B.hex.light}),we(1,"normal"),W.sparks(X,A,{n:14,speed:210,dur:400,dir:-Math.PI*.72,spread:1.5,colors:B.hex.sparks}),p(c,"\u30B4\u30C3!",{x:X+18,y:g-42,palette:B.sfx,size:22,tilt:-10,dur:580})),S.textContent=`LV.1 \u2014 ${B.label} ki ignited.`):R===2?(C.setPalette(B.aura),C.height=74,C.level=2.28,C.speed=2.3,C.on=!0,Se("\u30B4\u30B4\u30B4\u30C3!",{x:F*.78,y:g-68,palette:B.sfx,size:26,tilt:-9,tremble:1.8}),z||(k(M,1200),l.levelUp(2),l.unleash(),f(h,10,300),W.impactFrame(X,A,{rMax:165,spikes:28,dur:420,colors:[B.hex.pri,B.hex.sec,B.hex.light,"#ffffff"]}),W.ring(X,A,{r0:16,r1:156,dur:400,color:B.hex.sec,outerColor:B.hex.pri,width:9.5}),W.ring(X,A,{r0:20,r1:148,dur:350,color:B.hex.light,outerColor:B.hex.pri,width:6,aspect:.36,tilt:-.18}),we(5,"wild"),W.sparks(X,A,{n:34,speed:320,dur:560,debris:!0,size:4.8,colors:B.hex.sparks}),p(c,"\u30D0\u30C1\u30D0\u30C1\u30C3!!",{x:Math.min(F-50,X),y:g-92,palette:B.sfx,size:29,tilt:-11,dur:820})),S.textContent="LV.2 \u2014 Ground cracking, plasma ribbons & lightning storm!"):R===3&&(C.setPalette(B.aura),C.height=98,C.level=3,C.speed=3,C.on=!0,Se("\u6975\u30FB\u9650\u754C\u7A81\u7834!!",{x:F*.74,y:g-74,palette:B.id==="solar"?"overdrive":B.sfx,size:29,tilt:-10,tremble:2.8}),Fe=performance.now()-480,z||(k(M,1600),l.levelUp(3),f(h,16,440),u(c),W.impactFrame(F*.5,A,{rMax:250,spikes:36,dur:500,colors:[B.hex.pri,B.hex.sec,B.hex.light,"#ffffff"]}),W.ring(F*.5,A,{r0:24,r1:238,dur:520,color:B.hex.sec,outerColor:B.hex.pri,width:13}),W.ring(F*.5,A,{r0:28,r1:228,dur:470,color:B.hex.light,outerColor:B.hex.pri,width:8.5,aspect:.3,tilt:-.16}),W.ring(F*.5,A,{r0:22,r1:205,dur:420,color:"#ffffff",outerColor:"#ff9618",width:6.5,aspect:.32,tilt:.2}),W.ring(F*.5,A,{r0:14,r1:165,dur:340,color:"#d09eff",outerColor:"#622ae8",width:5,aspect:.45,tilt:0}),we(10,"ultra"),W.sparks(F*.5,A,{n:58,speed:425,dur:720,debris:!0,size:5.6}),p(c,"\u30AD\u30A3\u30A3\u30A3\u30F3!!",{x:F*.52,y:18,palette:"impact",size:38,tilt:-12,dur:1050})),S.textContent="LV.3 MAX \u2014 Full overdrive aura, plasma storm & shockwaves!",d("Super meter reached Level 3 Maximum Overdrive"))}function Le(m,z=!1){D=Math.max(0,Math.min(100,m)),P.style.width=D.toFixed(2)+"%",c.setAttribute("aria-valuenow",String(Math.round(D)));let V=ve();if(C.p1=I+D/100*V,C.p2=ce&&D<99.5?.65:R>=2?.05:.14,C.p3=ce&&D<99.5?1.25:R>=3?1.5:R===2?1.05:.35,D>5&&!C.target&&(C.on=!0),D>=66.6&&D<99.8){let X=(D-66.6)/33.2;C.height=74+X*24,C.level=2.28+X*.7,C.speed=2.3+X*.68}else if(D>=33.3&&D<66.6){let X=(D-33.3)/33.3;C.height=36+X*28,C.level=1.15+X*.85,C.speed=1.55+X*.55}let F=D>=99.8?3:D>=66.6?2:D>=33.3?1:0;F!==R&&je(F,z)}function Pe(){ce=!0,xe=100,R=-1,se=0,be=0,Se(null),Le(0,!0),je(0,!0),C.snap(0)}function Ze(m){ce=!1;let V={1:42,2:78,3:100}[m]??100;xe=V,R=m-1,Le(V,!1)}c.addEventListener("click",Pe),c.addEventListener("keydown",m=>{(m.key==="Enter"||m.key===" ")&&(m.preventDefault(),Pe())}),h.querySelectorAll(".meter-chips .chip[data-lv]").forEach(m=>{m.addEventListener("click",()=>{let z=m.dataset.lv;z==="replay"?Pe():Ze(+z)})});let Je=[{txt:"\u30D0\u30EA\u30D0\u30EA\u30C3!",pal:"cyan"},{txt:"\u30B4\u30B4\u30B4\u30B4!!",pal:"solar"},{txt:"\u30D0\u30C1\u30C3!",pal:"cyan"},{txt:"\u30C9\u30C9\u30C9\u30C3!",pal:"overdrive"}],Qe=0,et=performance.now();(function m(z){requestAnimationFrame(m);let V=Math.min(.05,(z-et)/1e3);et=z;let F=ve();if(ce&&D<xe){let X=D<33||D<66?28:26;if(Le(D+X*V,!1),D>=100&&(ce=!1),D>58&&D<99.5&&z-Ye>140){Ye=z;let B=D/100*F;W.ring(B,A,{r0:82,r1:14,dur:200,color:"#ffdf6b",outerColor:"#e8194a",width:4}),we(D>72?2:1,D>72?"wild":"normal")}}if(C.visible&&R>=1){let X=R>=3?115:R===2?230:950;if(z-ge>X+Math.random()*(R>=3?95:R===2?190:450)&&(ge=z,R>=3?we(Math.random()<.5?3:4,"ultra"):R===2?we(2,"wild"):we(1,"normal")),R>=2&&z-Xe>(R>=3?75:150)){Xe=z;let j=D/100*F;W.sparks(8+Math.random()*Math.max(40,j-16),g+6,{n:R>=3?6:3,speed:R>=3?250:175,dur:520,dir:-Math.PI/2,spread:1.55,colors:["#ffffff","#ffdf6b","#ff2855","#38e4ff"],gravity:-95,size:R>=3?3.5:2.8})}if(R>=3&&z-Fe>1350){Fe=z;let j=Je[Qe++%Je.length],Q=Qe%2===0;p(c,j.txt,{x:Q?F*.14:F*.9,y:Q?g-94:g-32,palette:j.pal,size:21,tilt:Q?-13:9,dur:760})}let B=R>=3?660:1150;if(R>=2&&z-Ke>B){Ke=z;let j=F*(.2+Math.random()*.6);W.ring(j,A,{r0:26,r1:R>=3?190:122,dur:440,color:R>=3&&Math.random()<.4?"#66e4ff":"#ffdf6b",outerColor:R>=3?"#e8194a":"#ff8c18",width:R>=3?6:4.2,aspect:.34,tilt:(Math.random()-.5)*.24}),W.glint(j,g,{r:R>=3?34:24,dur:240,color:"#66e4ff"})}}})(performance.now()),r.meter={get progress(){return D},get level(){return R},replay:Pe,setLevel:Ze,set(m){ce=!1,xe=m*100,Le(xe,!1)}},r.sound=l})()}bridge({root:e}){let o=e.querySelector(".meter");this.getAttribute("label")&&o.setAttribute("aria-label",this.getAttribute("label")),this.hasAttribute("value")&&this.set(+this.getAttribute("value")/100)}get value(){return this.progress??0}set value(e){this.set(Math.max(0,Math.min(100,+e))/100)}};yt("aura-meter",We);export{We as AuraMeter};
