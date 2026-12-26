import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const VignetteGrainShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uGrain: { value: 0.02 },
    uVignette: { value: 0.28 },
  },
  vertexShader: [
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = uv;',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '}',
  ].join('\n'),
  fragmentShader: [
    'uniform sampler2D tDiffuse;',
    'uniform float uTime;',
    'uniform float uGrain;',
    'uniform float uVignette;',
    'varying vec2 vUv;',
    'float hash(vec2 p) {',
    '  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);',
    '}',
    'void main() {',
    '  vec4 col = texture2D(tDiffuse, vUv);',
    '  vec2 d = vUv - 0.5;',
    '  float vig = 1.0 - dot(d, d) * uVignette * 2.2;',
    '  float n = (hash(vUv * 512.0 + fract(uTime)) - 0.5) * uGrain;',
    '  col.rgb = col.rgb * clamp(vig, 0.65, 1.0) + vec3(n);',
    '  gl_FragColor = col;',
    '}',
  ].join('\n'),
};

export class PostPipeline {
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private vignettePass: ShaderPass | null = null;
  private enabled = true;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    isMobile: boolean,
  ) {
    this.enabled = !isMobile;
    if (this.enabled) {
      this.initComposer();
    }
  }

  private initComposer(): void {
    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    // Selective bloom: threshold > 1.0 so ONLY glowing lanterns, prism cores, blade smears, and tells bloom!
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.48, 0.42, 1.05);
    this.composer.addPass(this.bloomPass);

    this.vignettePass = new ShaderPass(VignetteGrainShader);
    this.composer.addPass(this.vignettePass);

    this.composer.addPass(new OutputPass());
  }

  public setQuality(mode: 'auto' | 'high' | 'mobile', isMobileViewport: boolean): void {
    const wantPost = mode === 'high' || (mode === 'auto' && !isMobileViewport);
    this.enabled = wantPost;
    if (wantPost && !this.composer) {
      this.initComposer();
    }
  }

  public resize(w: number, h: number): void {
    if (this.composer) {
      this.composer.setSize(w, h);
    }
    if (this.bloomPass) {
      this.bloomPass.setSize(w, h);
    }
  }

  public render(time: number): void {
    if (this.enabled && this.composer) {
      if (this.vignettePass) {
        this.vignettePass.uniforms.uTime.value = time;
      }
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
