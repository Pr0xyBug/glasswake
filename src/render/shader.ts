import * as THREE from 'three';

export interface PainterlyOptions {
  color: number;
  rimColor?: number;
  rimStrength?: number;
  roughness?: number;
  metalness?: number;
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
}

export function createPainterlyMaterial(opts: PainterlyOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color,
    roughness: opts.roughness ?? 0.72,
    metalness: opts.metalness ?? 0.14,
    emissive: opts.emissive !== undefined ? new THREE.Color(opts.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide,
  });

  const rimCol = new THREE.Color(opts.rimColor ?? 0x7193a4);
  const rimStr = opts.rimStrength ?? 0.36;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: rimCol };
    shader.uniforms.uRimStrength = { value: rimStr };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPosPaint;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldPosPaint = (modelMatrix * vec4(transformed, 1.0)).xyz;');

    const fragInject = [
      'float lum = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));',
      'float brush = sin(vWorldPosPaint.x * 5.2 + vWorldPosPaint.z * 3.7) * cos(vWorldPosPaint.y * 4.1 - vWorldPosPaint.z * 2.3) * 0.045;',
      'float qLum = lum < 0.24 ? mix(lum, 0.17, 0.45) : lum < 0.58 ? mix(lum, 0.46, 0.40) : mix(lum, 0.86, 0.32);',
      'float scale = (qLum + brush) / max(lum, 0.001);',
      'gl_FragColor.rgb *= clamp(scale, 0.72, 1.28);',
      'vec3 viewDir = normalize(vViewPosition);',
      'float fresnel = pow(1.0 - max(dot(normalize(vNormal), viewDir), 0.0), 2.8);',
      'gl_FragColor.rgb += uRimColor * fresnel * uRimStrength;',
      '#include <dithering_fragment>',
    ].join('\n');

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimColor;\nuniform float uRimStrength;\nvarying vec3 vWorldPosPaint;')
      .replace('#include <dithering_fragment>', fragInject);
  };
  mat.customProgramCacheKey = () => 'painterly_' + rimCol.getHexString() + '_' + rimStr.toFixed(2);
  return mat;
}

export function createStormOceanMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uRelease: { value: 0 } },
    vertexShader: [
      'uniform float uTime;',
      'varying vec2 vUv;',
      'varying float vWave;',
      'void main() {',
      '  vUv = uv;',
      '  vec3 pos = position;',
      '  float w1 = sin(pos.x * 0.18 + uTime * 1.4) * cos(pos.y * 0.15 - uTime * 0.9);',
      '  float w2 = sin(pos.x * 0.42 - uTime * 2.1 + pos.y * 0.22) * 0.5;',
      '  vWave = w1 + w2;',
      '  pos.z += vWave * 1.15;',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform float uTime;',
      'uniform float uRelease;',
      'varying vec2 vUv;',
      'varying float vWave;',
      'void main() {',
      '  vec3 deepSea = vec3(0.06, 0.15, 0.22);',
      '  vec3 midSea = vec3(0.13, 0.29, 0.37);',
      '  vec3 foam = vec3(0.72, 0.87, 0.92);',
      '  vec3 amberGlow = vec3(0.95, 0.66, 0.22);',
      '  float grad = smoothstep(0.0, 1.0, vUv.y);',
      '  vec3 col = mix(deepSea, midSea, grad);',
      '  float crest = smoothstep(0.65, 1.25, vWave + sin(vUv.y * 18.0 - uTime * 2.4) * 0.4);',
      '  col = mix(col, foam, crest * 0.58);',
      '  float topBreak = smoothstep(0.76, 1.0, vUv.y);',
      '  col += amberGlow * topBreak * (0.22 + uRelease * 0.45);',
      '  gl_FragColor = vec4(col, 0.95);',
      '}',
    ].join('\n'),
    transparent: true,
    side: THREE.DoubleSide,
  });
}

export function createSunShaftMaterial(color = 0xffd275, opacity = 0.12): THREE.ShaderMaterial {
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
      '  float edge = pow(abs(dot(vNormalV, vViewDir)), 1.6);',
      '  float verticalFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.35, vUv.y);',
      '  gl_FragColor = vec4(uColor, edge * verticalFade * uOpacity);',
      '}',
    ].join('\n'),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export function createWindClothMaterial(color = 0xc5beb0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uWind: { value: 0.35 }, uColor: { value: new THREE.Color(color) } },
    vertexShader: [
      'uniform float uTime;',
      'uniform float uWind;',
      'varying vec2 vUv;',
      'varying float vShade;',
      'void main() {',
      '  vUv = uv;',
      '  vec3 pos = position;',
      '  float flex = 1.0 - uv.y;',
      '  float wave = sin(uv.x * 5.0 + uTime * (2.6 + uWind * 3.5) + pos.y * 1.4) * (0.18 + uWind * 0.45);',
      '  pos.z += wave * flex * flex;',
      '  pos.x += cos(uTime * 2.1 + uv.y * 4.0) * 0.08 * flex * uWind;',
      '  vShade = 0.78 + wave * 0.35;',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform vec3 uColor;',
      'varying vec2 vUv;',
      'varying float vShade;',
      'void main() {',
      '  float stripe = smoothstep(0.14, 0.16, vUv.y) * (1.0 - smoothstep(0.22, 0.24, vUv.y));',
      '  vec3 col = mix(uColor, vec3(0.75, 0.45, 0.18), stripe * 0.55) * vShade;',
      '  gl_FragColor = vec4(col, 1.0);',
      '}',
    ].join('\n'),
    side: THREE.DoubleSide,
  });
}
