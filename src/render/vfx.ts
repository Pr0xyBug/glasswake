import * as THREE from 'three';

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: THREE.Color;
}

interface RingWave {
  active: boolean;
  x: number;
  y: number;
  z: number;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  color: THREE.Color;
}

const PALETTE = {
  amber: new THREE.Color(0xf4a836),
  gold: new THREE.Color(0xffd275),
  crimson: new THREE.Color(0xe84855),
  salt: new THREE.Color(0xcde2ea),
  verdigris: new THREE.Color(0x52a896),
};

export class GlasswakeVfx {
  public readonly group = new THREE.Group();

  private sparkMesh: THREE.InstancedMesh;
  private ringMesh: THREE.InstancedMesh;
  private shardMesh: THREE.InstancedMesh;
  private moteMesh: THREE.InstancedMesh;

  private sparks: Particle[] = [];
  private shards: Particle[] = [];
  private rings: RingWave[] = [];
  private motes: { x: number; y: number; z: number; phase: number; speed: number }[] = [];

  private dummy = new THREE.Object3D();
  private zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor() {
    const sparkMax = 180;
    const shardMax = 96;
    const ringMax = 24;
    const moteMax = 90;

    this.sparkMesh = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false }),
      sparkMax,
    );
    this.ringMesh = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.42, 0.50, 28),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.52, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
      ringMax,
    );
    this.shardMesh = new THREE.InstancedMesh(
      new THREE.TetrahedronGeometry(0.18, 0),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.2 }),
      shardMax,
    );
    this.moteMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.12, 0.05),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }),
      moteMax,
    );

    // Pre-allocate instanceColor on ALL 4 InstancedMeshes in constructor so Three.js
    // compiles with USE_INSTANCING_COLOR and renders true amber/gold/crimson/salt colors!
    const initColor = new THREE.Color(0xffffff);
    for (const mesh of [this.sparkMesh, this.ringMesh, this.shardMesh, this.moteMesh]) {
      mesh.setColorAt(0, initColor);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.frustumCulled = false;
      for (let i = 0; i < mesh.count; i++) {
        mesh.setMatrixAt(i, this.zeroMatrix);
        mesh.setColorAt(i, initColor);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.group.add(mesh);
    }

    for (let i = 0; i < sparkMax; i++) {
      this.sparks.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.4, size: 1, color: PALETTE.amber.clone() });
    }
    for (let i = 0; i < shardMax; i++) {
      this.shards.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.7, size: 1, color: PALETTE.salt.clone() });
    }
    for (let i = 0; i < ringMax; i++) {
      this.rings.push({ active: false, x: 0, y: 0, z: 0, life: 0, maxLife: 0.35, startScale: 0.5, endScale: 4.0, color: PALETTE.gold.clone() });
    }
    for (let i = 0; i < moteMax; i++) {
      this.motes.push({
        x: (Math.random() - 0.5) * 32,
        y: 0.8 + Math.random() * 7.5,
        z: -Math.random() * 185,
        phase: Math.random() * Math.PI * 2,
        speed: 2.0 + Math.random() * 3.5,
      });
      this.moteMesh.setColorAt(i, i % 4 === 0 ? PALETTE.gold : PALETTE.salt);
    }
    if (this.moteMesh.instanceColor) this.moteMesh.instanceColor.needsUpdate = true;
  }

  public spawnSparks(x: number, y: number, z: number, colorName: keyof typeof PALETTE, count = 16, speed = 8): void {
    const col = PALETTE[colorName];
    let spawned = 0;
    for (const p of this.sparks) {
      if (p.active) continue;
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.25) * Math.PI;
      const spd = speed * (0.45 + Math.random() * 0.85);
      p.active = true;
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = Math.cos(theta) * Math.cos(phi) * spd;
      p.vy = Math.abs(Math.sin(phi)) * spd + 2.0;
      p.vz = Math.sin(theta) * Math.cos(phi) * spd;
      p.life = 0;
      p.maxLife = 0.26 + Math.random() * 0.24;
      p.size = 0.7 + Math.random() * 0.9;
      p.color.copy(col);
      spawned++;
      if (spawned >= count) break;
    }
  }

  public spawnRing(x: number, y: number, z: number, colorName: keyof typeof PALETTE, endScale = 4.2, maxLife = 0.34): void {
    const col = PALETTE[colorName];
    for (const r of this.rings) {
      if (r.active) continue;
      r.active = true;
      r.x = x;
      r.y = y;
      r.z = z;
      r.life = 0;
      r.maxLife = maxLife;
      r.startScale = 0.55;
      r.endScale = endScale;
      r.color.copy(col);
      break;
    }
  }

  public spawnShards(x: number, y: number, z: number, count = 14): void {
    let spawned = 0;
    for (const p of this.shards) {
      if (p.active) continue;
      const a = Math.random() * Math.PI * 2;
      const spd = 3.5 + Math.random() * 5.5;
      p.active = true;
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = Math.cos(a) * spd;
      p.vy = 4.0 + Math.random() * 4.5;
      p.vz = Math.sin(a) * spd;
      p.life = 0;
      p.maxLife = 0.55 + Math.random() * 0.35;
      p.size = 0.7 + Math.random() * 0.8;
      p.color.copy(spawned % 3 === 0 ? PALETTE.amber : PALETTE.salt);
      spawned++;
      if (spawned >= count) break;
    }
  }

  public update(dt: number, time: number, windStrength: number, playerZ: number): void {
    for (let i = 0; i < this.sparks.length; i++) {
      const p = this.sparks[i];
      if (!p.active) {
        this.sparkMesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.sparkMesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }
      p.vy -= 18 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const s = p.size * (1 - p.life / p.maxLife);
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(time * 8 + i, time * 6, 0);
      this.dummy.scale.set(s, s * 1.6, s);
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
      this.sparkMesh.setColorAt(i, p.color);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;

    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (!r.active) {
        this.ringMesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }
      r.life += dt;
      if (r.life >= r.maxLife) {
        r.active = false;
        this.ringMesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }
      const t = r.life / r.maxLife;
      const sc = r.startScale + (r.endScale - r.startScale) * (1 - Math.pow(1 - t, 2.5));
      this.dummy.position.set(r.x, r.y, r.z);
      this.dummy.rotation.set(-Math.PI / 2, 0, 0);
      this.dummy.scale.setScalar(sc);
      this.dummy.updateMatrix();
      this.ringMesh.setMatrixAt(i, this.dummy.matrix);
      this.ringMesh.setColorAt(i, r.color);
    }
    this.ringMesh.instanceMatrix.needsUpdate = true;
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;

    for (let i = 0; i < this.shards.length; i++) {
      const p = this.shards[i];
      if (!p.active) {
        this.shardMesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.shardMesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }
      p.vy -= 24 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const s = p.size * (1 - p.life / p.maxLife);
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(time * 9 + i, time * 7 + i, time * 5);
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      this.shardMesh.setMatrixAt(i, this.dummy.matrix);
      this.shardMesh.setColorAt(i, p.color);
    }
    this.shardMesh.instanceMatrix.needsUpdate = true;
    if (this.shardMesh.instanceColor) this.shardMesh.instanceColor.needsUpdate = true;

    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      m.x += m.speed * (0.6 + windStrength * 2.4) * dt;
      if (m.x > 18) m.x = -18;
      if (Math.abs(m.z - playerZ) > 38) {
        m.z = playerZ + (Math.random() - 0.5) * 65;
      }
      const yy = m.y + Math.sin(time * 2.0 + m.phase) * 0.45;
      this.dummy.position.set(m.x, yy, m.z);
      this.dummy.rotation.set(0, 0, Math.sin(time + m.phase) * 0.25);
      this.dummy.scale.setScalar(0.8 + windStrength * 0.6);
      this.dummy.updateMatrix();
      this.moteMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.moteMesh.instanceMatrix.needsUpdate = true;
  }
}
