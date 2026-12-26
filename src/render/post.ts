import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';

const VignetteGrainShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uGrain: { value: 0.018 },
    uVignette: { value: 0.24 },
  },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: [
    'uniform sampler2D tDiffuse;',
    'uniform float uTime;',
    'uniform float uGrain;',
    'uniform float uVignette;',
    'varying vec2 vUv;',
    'float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }',
    'void main() {',
    '  vec4 col = texture2D(tDiffuse, vUv);',
    '  vec2 d = vUv - 0.5;',
    '  float vig = 1.0 - dot(d, d) * uVignette * 2.0;',
    '  float n = (hash(vUv * 512.0 + fract(uTime)) - 0.5) * uGrain;',
    '  col.rgb = col.rgb * clamp(vig, 0.70, 1.0) + vec3(n);',
    '  gl_FragColor = col;',
    '}',
  ].join('\n'),
};

/** Copy the pre-bloom scene color so sky pixels can be restored without bloom wash. */
class SaveSceneColorPass extends Pass {
  private quad: FullScreenQuad;
  constructor(private target: THREE.WebGLRenderTarget) {
    super();
    this.needsSwap = false;
    const mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms),
      vertexShader: CopyShader.vertexShader,
      fragmentShader: CopyShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(mat);
  }
  render(renderer: THREE.WebGLRenderer, _writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const mat = this.quad.material as THREE.ShaderMaterial;
    mat.uniforms['tDiffuse'].value = readBuffer.texture;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    this.quad.render(renderer);
  }
  dispose(): void {
    this.quad.dispose();
  }
}

/**
 * GW-A02: OutputPass tone-maps + sRGB-encodes the whole frame. The painterly skydome
 * writes display-referred color (and alpha 0). Restore those sky pixels from the
 * pre-bloom scene so desktop matches the direct/mobile sunset and bloom cannot
 * blow the distant Zone 2 sky to white.
 */
class SkySafeOutputPass extends OutputPass {
  public sceneColor: THREE.Texture | null = null;
  constructor() {
    super();
    const mat = this.material as THREE.RawShaderMaterial;
    mat.uniforms.tScene = { value: null };
    mat.fragmentShader = mat.fragmentShader
      .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse;\n\t\tuniform sampler2D tScene;')
      .replace(
        '#endif\n\n\t\t}',
        '#endif\n\n\t\t\tvec4 skySrc = texture2D( tScene, vUv );\n\t\t\tif ( skySrc.a < 0.72 ) {\n\t\t\t\tgl_FragColor = vec4( clamp( skySrc.rgb, 0.0, 1.0 ), 1.0 );\n\t\t\t}\n\n\t\t}',
      );
  }
  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean): void {
    const mat = this.material as THREE.RawShaderMaterial;
    if (this.sceneColor) mat.uniforms.tScene.value = this.sceneColor;
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }
}

export class PostPipeline {
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private vignettePass: ShaderPass | null = null;
  private sceneColorTarget: THREE.WebGLRenderTarget | null = null;
  private skyOutput: SkySafeOutputPass | null = null;
  private enabled = true;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    isMobile: boolean,
  ) {
    this.enabled = !isMobile;
    if (this.enabled) this.initComposer();
  }

  private initComposer(): void {
    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    const pr = this.renderer.getPixelRatio();
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.sceneColorTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(size.x * pr)),
      Math.max(1, Math.floor(size.y * pr)),
      { type: THREE.HalfFloatType, depthBuffer: false },
    );
    this.composer.addPass(new SaveSceneColorPass(this.sceneColorTarget));

    // GW-M02 / GW-A05: Threshold 1.15, strength 0.36 so stone/brass masonry & Vesper-IX cores stay crisp!
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.36, 0.36, 1.15);
    this.composer.addPass(this.bloomPass);

    this.vignettePass = new ShaderPass(VignetteGrainShader);
    this.composer.addPass(this.vignettePass);

    this.skyOutput = new SkySafeOutputPass();
    this.skyOutput.sceneColor = this.sceneColorTarget.texture;
    this.composer.addPass(this.skyOutput);
  }

  public setQuality(mode: 'auto' | 'high' | 'mobile', isMobileViewport: boolean): void {
    const wantPost = mode === 'high' || (mode === 'auto' && !isMobileViewport);
    this.enabled = wantPost;
    if (wantPost && !this.composer) this.initComposer();
  }

  public resize(w: number, h: number): void {
    if (this.composer) this.composer.setSize(w, h);
    if (this.bloomPass) this.bloomPass.setSize(w, h);
    if (this.sceneColorTarget) {
      const pr = this.renderer.getPixelRatio();
      this.sceneColorTarget.setSize(Math.max(1, Math.floor(w * pr)), Math.max(1, Math.floor(h * pr)));
    }
  }

  public render(time: number): void {
    if (this.enabled && this.composer) {
      if (this.vignettePass) this.vignettePass.uniforms.uTime.value = time;
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
