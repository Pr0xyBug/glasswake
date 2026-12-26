import * as THREE from 'three';

export interface PainterlyOptions {
  color: number;
  rimColor?: number;
  rimStrength?: number;
  roughness?: number;
  metalness?: number;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  roughnessMap?: THREE.Texture | null;
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
}

export function createPainterlyMaterial(opts: PainterlyOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color,
    map: opts.map ?? null,
    normalMap: opts.normalMap ?? null,
    roughnessMap: opts.roughnessMap ?? null,
    roughness: opts.roughness ?? 0.78,
    metalness: opts.metalness ?? 0.12,
    emissive: opts.emissive !== undefined ? new THREE.Color(opts.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide,
  });

  const rimCol = new THREE.Color(opts.rimColor ?? 0x7da3b5);
  const rimStr = opts.rimStrength ?? 0.28;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: rimCol };
    shader.uniforms.uRimStrength = { value: rimStr };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimColor;\nuniform float uRimStrength;')
      .replace(
        '#include <dithering_fragment>',
        [
          'vec3 viewDir = normalize(vViewPosition);',
          'float fresnel = pow(1.0 - max(dot(normalize(vNormal), viewDir), 0.0), 3.0);',
          'gl_FragColor.rgb += uRimColor * fresnel * uRimStrength;',
          '#include <dithering_fragment>',
        ].join('\n'),
      );
  };
  mat.customProgramCacheKey = () => 'painterly_v2_' + rimCol.getHexString() + '_' + rimStr.toFixed(2);
  return mat;
}

export function createPainterlySkydomeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uStorm: { value: 0 } },
    vertexShader: [
      'varying vec3 vDir;',
      'void main() {',
      '  vDir = normalize(position);',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform float uTime;',
      'uniform float uStorm;',
      'varying vec3 vDir;',
      'float hash3(vec3 p) {',
      '  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));',
      '  p *= 17.0;',
      '  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));',
      '}',
      'float noise3(vec3 x) {',
      '  vec3 i = floor(x);',
      '  vec3 f = fract(x);',
      '  f = f * f * (3.0 - 2.0 * f);',
      '  return mix(',
      '    mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x), mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),',
      '    mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x), mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),',
      '    f.z',
      '  );',
      '}',
      'void main() {',
      '  vec3 d = normalize(vDir);',
      '  float h = clamp(d.y, -0.25, 1.0);',
      '  // Rich coastal teal-slate zenith -> warm amber-gold coastal sunset horizon (zero seam!)',
      '  vec3 zenith = mix(vec3(0.10, 0.25, 0.35), vec3(0.05, 0.08, 0.14), uStorm);',
      '  vec3 midSky = mix(vec3(0.27, 0.48, 0.56), vec3(0.14, 0.19, 0.26), uStorm);',
      '  vec3 horizon = mix(vec3(0.95, 0.75, 0.44), vec3(0.66, 0.28, 0.22), uStorm);',
      '  vec3 mistLow = mix(vec3(0.56, 0.67, 0.70), vec3(0.20, 0.24, 0.30), uStorm);',
      '  vec3 col = h >= 0.0 ? mix(horizon, midSky, smoothstep(0.0, 0.34, h)) : mix(horizon, mistLow, smoothstep(0.0, -0.20, h));',
      '  col = mix(col, zenith, smoothstep(0.22, 0.85, max(h, 0.0)));',
      '  // Seamless 3D painted coastal cloud bands (uses d.xyz, never atan!)',
      '  vec3 drift = vec3(uTime * 0.015, 0.0, -uTime * 0.01);',
      '  float c1 = noise3(vec3(d.x * 3.4, d.y * 7.5, d.z * 3.4) + drift);',
      '  float c2 = noise3(vec3(d.x * 7.2, d.y * 12.0, d.z * 7.2) - drift * 1.4);',
      '  float cloud = smoothstep(0.45, 0.76, c1 * 0.65 + c2 * 0.35) * smoothstep(0.03, 0.20, h) * smoothstep(0.84, 0.30, h);',
      '  vec3 cloudCol = mix(vec3(0.98, 0.88, 0.72), vec3(0.42, 0.35, 0.40), uStorm);',
      '  col = mix(col, cloudCol, cloud * 0.46);',
      '  // Golden meridian sun-break glow down -Z',
      '  float sunDot = max(dot(d, normalize(vec3(0.18, 0.18, -0.96))), 0.0);',
      '  col += mix(vec3(1.0, 0.82, 0.42), vec3(0.96, 0.36, 0.22), uStorm) * pow(sunDot, 5.5) * 0.58;',
      '  // Smooth, tapered distant coastal headland & spire ridge silhouettes (seamless 3D, ZERO boxy Tetris blocks!)',
      '  float ridge = 0.012 + 0.022 * noise3(vec3(d.x * 5.0, 0.4, d.z * 5.0)) + 0.014 * pow(max(0.0, noise3(vec3(d.x * 11.0, 1.7, d.z * 11.0))), 2.5);',
      '  float sil = smoothstep(ridge + 0.012, ridge - 0.006, h) * smoothstep(-0.07, 0.005, h);',
      '  col = mix(col, mix(vec3(0.24, 0.36, 0.42), vec3(0.11, 0.14, 0.19), uStorm), sil * 0.48);',
      '  // GW-A02: alpha 0.50 marks display-referred sky so desktop post can skip tone-map/bloom wash',
      '  gl_FragColor = vec4(col, 0.50);',
      '}',
    ].join('\n'),
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}

export function createStormOceanMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uRelease: { value: 0 }, uPhase: { value: 1 } },
    vertexShader: [
      'uniform float uTime;',
      'uniform float uPhase;',
      'varying vec2 vUv;',
      'varying float vWave;',
      'void main() {',
      '  vUv = uv;',
      '  vec3 pos = position;',
      '  float spd = 1.0 + (uPhase - 1.0) * 0.45;',
      '  float w1 = sin(pos.x * 0.16 + uTime * 1.35 * spd) * cos(pos.y * 0.14 - uTime * 0.9 * spd);',
      '  float w2 = sin(pos.x * 0.38 - uTime * 2.1 * spd + pos.y * 0.24) * 0.55;',
      '  vWave = w1 + w2;',
      '  pos.z += vWave * (1.15 + uPhase * 0.25);',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform float uTime;',
      'uniform float uRelease;',
      'uniform float uPhase;',
      'varying vec2 vUv;',
      'varying float vWave;',
      'float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
      'float noise(vec2 p) {',
      '  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);',
      '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);',
      '}',
      'void main() {',
      '  float spd = 1.0 + (uPhase - 1.0) * 0.45;',
      '  // GW-A15: deep held-back sea body — #0b2c3d base -> #135066 mid -> #287f8e sunlit upper water',
      '  vec3 deepSea = vec3(0.043, 0.173, 0.239);',
      '  vec3 midSea = vec3(0.075, 0.314, 0.400);',
      '  vec3 upperSea = vec3(0.157, 0.498, 0.557);',
      '  vec3 stormTint = vec3(0.070, 0.110, 0.190);',
      '  float stormMix = (uPhase - 1.0) * 0.28;',
      '  vec3 col = mix(deepSea, midSea, smoothstep(0.0, 0.55, vUv.y));',
      '  col = mix(col, upperSea, smoothstep(0.45, 0.95, vUv.y));',
      '  col = mix(col, stormTint, stormMix);',
      '  // Horizontal / diagonal wave banding scrolling downward',
      '  float band = sin(vUv.y * 46.0 + vUv.x * 9.0 + uTime * 1.6 * spd + vWave * 1.8);',
      '  float band2 = sin(vUv.y * 23.0 - vUv.x * 5.0 + uTime * 1.1 * spd);',
      '  col *= 0.86 + 0.14 * band * 0.5 + 0.10 * band2 * 0.5 + 0.07;',
      '  float ridge = smoothstep(0.55, 0.98, band) * 0.22;',
      '  col += vec3(0.20, 0.46, 0.52) * ridge;',
      '  // Downward-flowing vertical striations',
      '  float streak = noise(vec2(vUv.x * 60.0, vUv.y * 6.0 + uTime * 0.9 * spd));',
      '  col *= 0.90 + 0.18 * streak;',
      '  // Internal caustic shimmer',
      '  float cA = sin(vUv.x * 34.0 + uTime * 1.4 * spd + sin(vUv.y * 14.0 - uTime * 1.1));',
      '  float cB = cos(vUv.x * 21.0 - uTime * 1.8 * spd + vUv.y * 26.0 + uTime * 0.7);',
      '  col += vec3(0.30, 0.70, 0.74) * smoothstep(0.70, 0.98, cA * cB) * 0.22;',
      '  // Cresting foam along the top edge + wave-crest flecks',
      '  float topFoam = smoothstep(0.86, 0.985, vUv.y + vWave * 0.02);',
      '  float fleck = smoothstep(0.86, 1.0, band2) * smoothstep(0.35, 0.9, vUv.y) * 0.35;',
      '  col = mix(col, vec3(0.86, 0.94, 0.95), clamp(topFoam * 0.85 + fleck, 0.0, 0.9));',
      '  // Misty foam skirt at the parapet base',
      '  float skirt = 1.0 - smoothstep(0.0, 0.20, vUv.y + noise(vec2(vUv.x * 30.0, uTime * 0.4)) * 0.04);',
      '  col = mix(col, vec3(0.74, 0.86, 0.88), skirt * 0.80);',
      '  col += vec3(0.95, 0.62, 0.22) * topFoam * uRelease * 0.35;',
      '  // GW-A15: alpha 0.50 marks display-referred sea so desktop post restores it before tone-map wash',
      '  gl_FragColor = vec4(col, 0.50);',
      '}',
    ].join('\n'),
    transparent: false,
    side: THREE.DoubleSide,
    fog: false,
  });
}

export function createSunShaftMaterial(color = 0xffd275, opacity = 0.08): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity } },
    vertexShader: [
      'varying vec2 vUv;',
      'varying vec3 vNormalV;',
      'varying vec3 vViewDir;',
      'void main() {',
      '  vUv = uv;',
      '  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);',
      '  vNormalV = normalize(normalMatrix * normal);',
      '  vViewDir = normalize(-mvPos.xyz);',
      '  gl_Position = projectionMatrix * mvPos;',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform vec3 uColor;',
      'uniform float uOpacity;',
      'varying vec2 vUv;',
      'varying vec3 vNormalV;',
      'varying vec3 vViewDir;',
      'void main() {',
      '  float edge = pow(abs(dot(vNormalV, vViewDir)), 2.2);',
      '  float verticalFade = smoothstep(0.06, 0.36, vUv.y) * smoothstep(1.0, 0.42, vUv.y);',
      '  gl_FragColor = vec4(uColor, edge * verticalFade * uOpacity);',
      '}',
    ].join('\n'),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export function createWindRibbonMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: [
      'varying vec2 vUv;',
      'varying vec3 vNormalV;',
      'varying vec3 vViewDir;',
      'void main() {',
      '  vUv = uv;',
      '  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);',
      '  vNormalV = normalize(normalMatrix * normal);',
      '  vViewDir = normalize(-mvPos.xyz);',
      '  gl_Position = projectionMatrix * mvPos;',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform float uTime;',
      'varying vec2 vUv;',
      'varying vec3 vNormalV;',
      'varying vec3 vViewDir;',
      'void main() {',
      '  float s1 = sin(vUv.x * 18.85 + vUv.y * 14.0 - uTime * 5.2);',
      '  float s2 = sin(vUv.x * 12.56 - vUv.y * 9.0 - uTime * 3.8);',
      '  float ribbon = smoothstep(0.55, 0.92, s1 * 0.65 + s2 * 0.35);',
      '  float edge = 1.0 - pow(abs(dot(vNormalV, vViewDir)), 1.6);',
      '  float vFade = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.72, vUv.y);',
      '  vec3 col = mix(vec3(0.70, 0.90, 0.96), vec3(1.0, 0.92, 0.72), ribbon * 0.35);',
      '  gl_FragColor = vec4(col, ribbon * (0.35 + edge * 0.65) * vFade * 0.60);',
      '}',
    ].join('\n'),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export function createTelegraphMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xffb830) },
      uOpacity: { value: 0 },
      uProgress: { value: 0.5 },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: [
      'uniform vec3 uColor;',
      'uniform float uOpacity;',
      'uniform float uProgress;',
      'varying vec2 vUv;',
      'void main() {',
      '  float r = length(vUv - 0.5) * 2.0;',
      '  if (r > 1.0) discard;',
      '  float outerRing = smoothstep(0.80, 0.88, r) * (1.0 - smoothstep(0.95, 1.0, r));',
      '  float innerFill = (1.0 - smoothstep(uProgress - 0.08, uProgress + 0.02, r)) * 0.44;',
      '  float darkBack = (1.0 - smoothstep(0.88, 1.0, r)) * 0.48;',
      '  vec3 col = mix(vec3(0.05, 0.08, 0.11), uColor, clamp(outerRing * 1.45 + innerFill * 1.65, 0.0, 1.0));',
      '  float alpha = clamp(darkBack + outerRing + innerFill, 0.0, 0.95) * uOpacity;',
      '  gl_FragColor = vec4(col, alpha);',
      '}',
    ].join('\n'),
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

export function createContactShadowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 vUv; void main(){ float d = length(vUv - 0.5) * 2.0; float a = smoothstep(1.0, 0.1, d) * 0.46; gl_FragColor = vec4(0.04, 0.10, 0.14, a); }',
    transparent: true,
    depthWrite: false,
  });
}
