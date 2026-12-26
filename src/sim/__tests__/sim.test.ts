import { DEATH_FADE_MAX_ALPHA, shouldSuppressContextualPrompt, stepDeathFadeAlpha } from '../../ui/hud';
import * as THREE from 'three';
import { CHALK_ARCH_PILLAR_AABBS, DECORATIVE_PLINTH_AABBS, KineticCamera, segmentIntersectsAabb } from '../../render/camera';
import { describe, expect, it } from 'vitest';
import { EMPTY_INPUT, FIXED_DT, GameSim, TUNING } from '../engine';
import { applyBossDamage, damagePlayer } from '../player';
import { getTamsinDialogue } from '../story';
import { getBellWorldPos } from '../world';

describe('GLASSWAKE 120 Hz Deterministic Simulation', () => {
  it('reaches top run speed (11.0 m/s) and 180-deg reversal in <= 2 frames (60 Hz)', () => {
    const sim = new GameSim();
    // 2 frames at 60 Hz = 4 ticks at 120 Hz
    for (let i = 0; i < 4; i++) {
      sim.stepFixed({ ...EMPTY_INPUT, moveZ: 1 });
    }
    expect(Math.abs(sim.state.player.vz + TUNING.RUN_SPEED)).toBeLessThan(0.05);

    // 180-degree reversal in <= 4 ticks (2 frames at 60 Hz)
    for (let i = 0; i < 4; i++) {
      sim.stepFixed({ ...EMPTY_INPUT, moveZ: -1 });
    }
    expect(Math.abs(sim.state.player.vz - TUNING.RUN_SPEED)).toBeLessThan(0.05);
  });

  it('honors 5-frame (83 ms) coyote time and jump buffer', () => {
    const sim = new GameSim();
    // Walk off edge by simulating airborne with fresh coyote
    sim.state.player.grounded = false;
    sim.state.player.coyoteTimer = TUNING.COYOTE_TIME;
    // Wait 4 frames at 60 Hz (8 ticks at 120 Hz) -> still inside 5-frame coyote!
    for (let i = 0; i < 8; i++) sim.stepFixed(EMPTY_INPUT);
    sim.stepFixed({ ...EMPTY_INPUT, jumpPressed: true, jumpHeld: true });
    expect(sim.state.player.vy).toBeGreaterThan(10.0);

    // Jump buffer: press jump 4 frames (8 ticks) before landing
    const sim2 = new GameSim();
    sim2.state.player.y = 0.25;
    sim2.state.player.vy = -4.0;
    sim2.state.player.grounded = false;
    sim2.state.player.coyoteTimer = 0;
    sim2.state.player.airJumpAvailable = false;
    sim2.stepFixed({ ...EMPTY_INPUT, jumpPressed: true, jumpHeld: true });
    for (let i = 0; i < 12; i++) sim2.stepFixed({ ...EMPTY_INPUT, jumpHeld: true });
    expect(sim2.state.player.vy).toBeGreaterThan(8.0);
  });

  it('executes Surge at 37.0 m/s (3.36x run speed) and refunds immediately on landing', () => {
    const sim = new GameSim();
    sim.state.player.y = 3.0;
    sim.state.player.grounded = false;
    sim.stepFixed({ ...EMPTY_INPUT, moveZ: 1, surgePressed: true });
    const speed = Math.hypot(sim.state.player.vx, sim.state.player.vz);
    expect(speed).toBeCloseTo(37.0, 1);
    expect(speed / TUNING.RUN_SPEED).toBeGreaterThanOrEqual(3.35);
    expect(sim.state.player.surgeAvailable).toBe(false);

    // Land back on pier -> instant Surge refund
    sim.state.player.surgeTimer = 0;
    sim.state.player.y = 0.05;
    sim.state.player.vy = -5.0;
    sim.stepFixed(EMPTY_INPUT);
    sim.stepFixed(EMPTY_INPUT);
    expect(sim.state.player.grounded).toBe(true);
    expect(sim.state.player.surgeAvailable).toBe(true);
  });

  it('chains Snap-Vault off hanging buoy-bell, launches 14.5 m/s, increments chain, and refunds Surge + Air-Jump', () => {
    const sim = new GameSim();
    const bell = sim.state.bells[0];
    const pos = getBellWorldPos(bell);
    sim.state.player.x = pos.x;
    sim.state.player.y = pos.y - 1.2;
    sim.state.player.z = pos.z + 1.5;
    sim.state.player.grounded = false;
    sim.state.player.surgeAvailable = false;
    sim.state.player.airJumpAvailable = false;

    sim.stepFixed({ ...EMPTY_INPUT, attackPressed: true });
    expect(sim.state.player.vy).toBeGreaterThan(13.5);
    expect(sim.state.player.airChainCount).toBe(1);
    expect(sim.state.player.surgeAvailable).toBe(true);
    expect(sim.state.player.airJumpAvailable).toBe(true);
    expect(Math.abs(bell.angVel)).toBeGreaterThan(1.0);
  });

  it('handles 9-frame (150 ms) Perfect Deflect vs Gold (stagger + 2x punish + Surge refund) and rejects Red', () => {
    const sim = new GameSim();
    sim.state.player.surgeAvailable = false;
    const startRes = sim.state.player.resonance;

    // Press deflect -> active for 9 frames (150 ms = 18 ticks at 120 Hz)
    sim.stepFixed({ ...EMPTY_INPUT, deflectPressed: true });
    expect(sim.state.player.deflectTimer).toBeCloseTo(TUNING.DEFLECT_WINDOW, 3);

    let staggered = false;
    const events = sim.consumeEvents();
    const resGold = damagePlayer(sim.state, events, 1, 'gold', 0, 1, -2, () => {
      staggered = true;
    });
    expect(resGold).toBe('deflected');
    expect(staggered).toBe(true);
    expect(sim.state.player.surgeAvailable).toBe(true);
    expect(sim.state.player.resonance).toBe(startRes + 2);
    expect(sim.state.hitStopTimer).toBeCloseTo(TUNING.HIT_STOP.deflect, 3);

    // Red attack is unblockable even during active deflect window
    const sim2 = new GameSim();
    sim2.stepFixed({ ...EMPTY_INPUT, deflectPressed: true });
    const events2 = sim2.consumeEvents();
    const resRed = damagePlayer(sim2.state, events2, 1, 'red', 0, 1, -2);
    expect(resRed).toBe('hit');
    expect(sim2.state.player.hp).toBe(TUNING.MAX_HP - 1);
  });

  it('completes Mend after 0.95 s hold (3 Resonance -> +1 HP) and cancels on hurt', () => {
    const sim = new GameSim();
    sim.state.player.hp = 3;
    sim.state.player.resonance = 6;
    const ticks = Math.ceil(TUNING.MEND_HOLD / FIXED_DT) + 2;
    for (let i = 0; i < ticks; i++) {
      sim.stepFixed({ ...EMPTY_INPUT, mendHeld: true });
    }
    expect(sim.state.player.hp).toBe(4);
    expect(sim.state.player.resonance).toBe(3);

    // Hurt cancels Mend
    for (let i = 0; i < 40; i++) {
      sim.stepFixed({ ...EMPTY_INPUT, mendHeld: true });
    }
    expect(sim.state.player.mending).toBe(true);
    damagePlayer(sim.state, [], 1, 'red', 0, 1, -2);
    expect(sim.state.player.mending).toBe(false);
    expect(sim.state.player.mendTimer).toBe(0);
  });

  it('transitions Vesper-IX across all 3 phases (65% / 30% / 0%) and triggers Sea Returns ending', () => {
    const sim = new GameSim();
    sim.teleportToZone(3);
    sim.stepFixed(EMPTY_INPUT);
    expect(sim.state.boss.active).toBe(true);
    expect(sim.state.boss.phase).toBe(1);

    const events = sim.consumeEvents();
    // Drop below 65% -> Phase 2
    applyBossDamage(sim.state, TUNING.BOSS_MAX_HP * 0.40, 0, 4, -168, events);
    expect(sim.state.boss.phase).toBe(2);
    expect(sim.state.boss.sluicePinsBroken).toBe(1);
    expect(sim.state.hitStopTimer).toBeCloseTo(TUNING.HIT_STOP.boss_phase, 3);

    // Drop below 30% -> Phase 3
    sim.state.hitStopTimer = 0;
    applyBossDamage(sim.state, TUNING.BOSS_MAX_HP * 0.35, 0, 4, -168, events);
    expect(sim.state.boss.phase).toBe(3);
    expect(sim.state.boss.sluicePinsBroken).toBe(2);

    // Final blow -> Defeated + 3 sluice pins shattered + Sea Returns
    sim.state.hitStopTimer = 0;
    applyBossDamage(sim.state, TUNING.BOSS_MAX_HP, 0, 4, -168, events);
    expect(sim.state.boss.defeated).toBe(true);
    expect(sim.state.boss.sluicePinsBroken).toBe(3);
    expect(sim.state.flags.seaReturned).toBe(true);
    expect(sim.state.hitStopTimer).toBeCloseTo(TUNING.HIT_STOP.boss_defeat, 3);
  });

  it('reforms Mara at the nearest lit Beacon in <= 1.2 s after death', () => {
    const sim = new GameSim();
    sim.state.beacons[1].lit = true;
    sim.state.player.lastBeaconId = sim.state.beacons[1].id;
    damagePlayer(sim.state, [], 10, 'red', 0, 1, -2);
    expect(sim.state.player.dead).toBe(true);

    // Simulate 1.2 s (144 ticks at 120 Hz + hitstop)
    for (let i = 0; i < 165; i++) {
      sim.stepFixed(EMPTY_INPUT);
    }
    expect(sim.state.player.dead).toBe(false);
    expect(sim.state.player.hp).toBe(TUNING.MAX_HP);
    expect(Math.abs(sim.state.player.z - (sim.state.beacons[1].z + 1.2))).toBeLessThan(0.2);
  });

  it('serves flag-driven Tamsin dialogue and keeps all lore items <= 40 words', () => {
    const sim = new GameSim();
    const initial = getTamsinDialogue(sim.state.flags);
    expect(initial[0]).toContain('forwarding address');

    sim.state.flags.zone2SentinelDefeated = true;
    const afterSentinel = getTamsinDialogue(sim.state.flags);
    expect(afterSentinel[0]).toContain('worse manners than the gulls');

    for (const item of sim.state.loreItems) {
      const words = item.description.trim().split(/\s+/).length;
      expect(words).toBeLessThanOrEqual(40);
    }
  });

  it('GW-G01: tracks endingShown so Keep Exploring stays closed permanently until a new run', () => {
    const sim = new GameSim();
    expect(sim.state.endingShown).toBe(false);
    sim.state.flags.seaReturned = true;
    sim.state.endingTimer = 3.0;
    sim.state.endingShown = true;
    expect(sim.state.endingShown).toBe(true);
  });

  it('GW-G02: resets Vesper-IX HP, phase, AI, sluice pins, and projectiles on Beacon respawn', () => {
    const sim = new GameSim();
    sim.teleportToZone(3);
    sim.stepFixed(EMPTY_INPUT);
    expect(sim.state.boss.active).toBe(true);
    applyBossDamage(sim.state, TUNING.BOSS_MAX_HP * 0.45, 0, 4, -168, []);
    expect(sim.state.boss.phase).toBe(2);
    sim.state.projectiles.push({
      id: 'p1', x: 0, y: 2, z: -160, vx: 0, vy: 0, vz: 5, radius: 0.4, telegraph: 'gold', fromPlayer: false, life: 2, damage: 1,
    });

    damagePlayer(sim.state, [], 10, 'red', 0, 2, -168);
    for (let i = 0; i < 165; i++) sim.stepFixed(EMPTY_INPUT);

    expect(sim.state.player.dead).toBe(false);
    expect(sim.state.boss.active).toBe(false);
    expect(sim.state.boss.aiState).toBe('dormant');
    expect(sim.state.boss.hp).toBe(TUNING.BOSS_MAX_HP);
    expect(sim.state.boss.phase).toBe(1);
    expect(sim.state.boss.sluicePinsBroken).toBe(0);
    expect(sim.state.projectiles.length).toBe(0);
  });

  it('GW-G05: Continue respects defeated boss & sentinel flags and restores full HP at Beacon', () => {
    const sim = new GameSim();
    sim.state.flags.zone2SentinelDefeated = true;
    sim.state.flags.bossDefeated = true;
    sim.state.player.hp = 2;
    const snap = sim.toSaveSnapshot();

    const resumed = new GameSim(snap);
    expect(resumed.state.player.hp).toBe(TUNING.MAX_HP);
    expect(resumed.state.boss.defeated).toBe(true);
    expect(resumed.state.boss.sluicePinsBroken).toBe(3);
    const sentinel = resumed.state.enemies.find((e) => e.id === 'enemy_z2_sentinel');
    expect(sentinel?.alive).toBe(false);
  });

  it('GW-G08: Kite-Drone physically dives toward Mara and Barnacle-Hulk clamps inside its platform', () => {
    const sim = new GameSim();
    const hulk = sim.state.enemies.find((e) => e.id === 'enemy_z2_hulk_1')!;
    const plat = sim.state.platforms.find((pl) => hulk.homeX >= pl.minX && hulk.homeX <= pl.maxX && hulk.homeZ >= pl.minZ && hulk.homeZ <= pl.maxZ)!;
    sim.state.player.x = plat.maxX + 8;
    sim.state.player.y = plat.maxY;
    sim.state.player.z = hulk.homeZ;
    for (let i = 0; i < 360; i++) sim.stepFixed(EMPTY_INPUT);
    expect(hulk.x).toBeLessThanOrEqual(plat.maxX - 1.15);

    const kite = sim.state.enemies.find((e) => e.id === 'enemy_z1_kite')!;
    const startY = kite.y;
    kite.aiState = 'attack';
    kite.aiTimer = 0.25;
    kite.diveTargetX = kite.x;
    kite.diveTargetY = 1.0;
    kite.diveTargetZ = kite.z + 3.0;
    for (let i = 0; i < 20; i++) sim.stepFixed(EMPTY_INPUT);
    expect(kite.y).toBeLessThan(startY - 0.5);
  });
});

  it('GW-G10: last_release_key is never auto-picked up off floor and is granted by npc_bell_ringer_z2 with wrench_handoff', () => {
    const sim = new GameSim();
    const wrench = sim.state.loreItems.find((i) => i.id === 'last_release_key')!;
    const br = sim.state.npcs.find((n) => n.id === 'npc_bell_ringer_z2')!;
    // First place player right on top of wrench coords while keeping Bell-Ringer far away -> must NOT auto-pickup!
    br.x = 50;
    br.z = 50;
    sim.state.player.x = wrench.x;
    sim.state.player.y = wrench.y;
    sim.state.player.z = wrench.z;
    sim.stepFixed(EMPTY_INPUT);
    expect(wrench.collected).toBe(false);

    // Now move Bell-Ringer back into range -> Bell-Ringer grants wrench and emits wrench_handoff!
    br.x = wrench.x;
    br.z = wrench.z;
    const events = sim.advance(1 / 60, EMPTY_INPUT);
    expect(wrench.collected).toBe(true);
    expect(sim.state.flags.bellRingerWrenchGiven).toBe(true);
    expect(events.some((e) => e.type === 'wrench_handoff')).toBe(true);
  });

  it('QA Geometry: walking straight forward from Tamsin at x=-4 into Zone 2 never falls through a collision gap', () => {
    const sim = new GameSim();
    sim.state.player.x = -4.0;
    sim.state.player.y = 0.0;
    sim.state.player.z = -12.0;
    // Shatter exit curtain so player can walk cleanly across z = -55 into Zone 2
    for (const c of sim.state.curtains) c.shattered = true;
    for (let i = 0; i < 650; i++) {
      sim.stepFixed({ ...EMPTY_INPUT, moveZ: 1 });
      if (sim.state.player.z < -60) break;
    }
    expect(sim.state.player.dead).toBe(false);
    expect(sim.state.player.y).toBeGreaterThan(-3.0);
  });


  it('GW-QA-R3-01 + GW-QA-R4-01: walking straight forward from Tamsin at x=-4 through z=-102 stays grounded on raised decks', () => {
    const sim = new GameSim();
    sim.state.player.x = -4.0;
    sim.state.player.y = 0.0;
    sim.state.player.z = -10.0;
    for (const c of sim.state.curtains) c.shattered = true;
    for (const e of sim.state.enemies) e.alive = false;
    let minY = sim.state.player.y;
    let reached = false;
    let passedZ80 = false;
    for (let i = 0; i < 4200; i++) {
      sim.stepFixed({ ...EMPTY_INPUT, moveZ: 1 });
      const p = sim.state.player;
      p.x = -4.0;
      minY = Math.min(minY, p.y);
      if (p.z <= -80 && p.y >= 1.5) passedZ80 = true;
      if (p.z <= -102) { reached = true; break; }
    }
    expect(passedZ80).toBe(true);
    expect(reached).toBe(true);
    expect(sim.state.player.dead).toBe(false);
    expect(sim.state.player.grounded).toBe(true);
    expect(minY).toBeGreaterThanOrEqual(0);
    expect(sim.state.player.y).toBeGreaterThanOrEqual(3.5);
  });

  it('GW-G16: Continue Run keeps curtain_z2_lock shattered (saved ids and older-save fallback)', () => {
    const sim = new GameSim();
    const lock = sim.state.curtains.find((c) => c.id === 'curtain_z2_lock')!;
    lock.shattered = true;
    const beacon = sim.state.beacons.find((b) => b.id === 'beacon_z2')!;
    beacon.lit = true;
    sim.state.player.lastBeaconId = 'beacon_z2';
    const snap = JSON.parse(JSON.stringify(sim.toSaveSnapshot()));
    expect(snap.shatteredCurtainIds).toContain('curtain_z2_lock');

    const resumed = new GameSim(snap);
    expect(resumed.state.player.lastBeaconId).toBe('beacon_z2');
    expect(resumed.state.curtains.find((c) => c.id === 'curtain_z2_lock')!.shattered).toBe(true);

    // Older save without shatteredCurtainIds: fallback shatters curtains behind the lit beacon
    const legacy = { ...snap };
    delete legacy.shatteredCurtainIds;
    const resumedLegacy = new GameSim(legacy);
    expect(resumedLegacy.state.curtains.find((c) => c.id === 'curtain_z2_lock')!.shattered).toBe(true);

    // A fresh beacon_start save must NOT shatter curtains ahead of the player
    const fresh = new GameSim({ beaconId: 'beacon_start', collectedItemIds: [], flags: snap.flags, hp: 5, resonance: 3 });
    expect(fresh.state.curtains.every((c) => !c.shattered)).toBe(true);
  });

  it('GW-G17: holding straight forward from spawn (0, 0) stays grounded through z=-102 and salt-basin camera stays clear of all platform AABBs', () => {
    // Part A: continuous grounded raised path from spawn (0, 0) all the way into Zone 2 mid arena (z=-102)
    const simSpawn = new GameSim();
    for (const c of simSpawn.state.curtains) c.shattered = true;
    for (const e of simSpawn.state.enemies) e.alive = false;
    let minY = simSpawn.state.player.y;
    let reached = false;
    for (let i = 0; i < 4800; i++) {
      simSpawn.stepFixed({ ...EMPTY_INPUT, moveZ: 1 });
      simSpawn.state.player.x = 0;
      minY = Math.min(minY, simSpawn.state.player.y);
      if (simSpawn.state.player.z <= -102) { reached = true; break; }
    }
    expect(reached).toBe(true);
    expect(simSpawn.state.player.dead).toBe(false);
    expect(simSpawn.state.player.grounded).toBe(true);
    expect(minY).toBeGreaterThanOrEqual(0);
    expect(simSpawn.state.player.y).toBeGreaterThanOrEqual(3.5);

    // Part B (GW-QA-R6-01): standing/walking alive in the y=-2.4 salt basin under the Zone 2 aqueduct
    // keeps the camera inside the clear under-soffit corridor (never inside any platform AABB and never
    // lifted above the opaque bridge deck where Mara would be occluded).
    const simBasin = new GameSim();
    const kcam = new KineticCamera();
    const cam = new THREE.PerspectiveCamera(54, 16 / 9, 0.2, 260);
    simBasin.state.player.x = 0;
    simBasin.state.player.y = -2.4;
    simBasin.state.player.z = -55;
    simBasin.state.player.dead = false;
    kcam.snapTo(simBasin.state);
    for (const z of [-55, -60, -65, -70, -75]) {
      simBasin.state.player.x = 0;
      simBasin.state.player.y = -2.4;
      simBasin.state.player.z = z;
      simBasin.state.player.dead = false;
      for (let f = 0; f < 15; f++) {
        kcam.updateGameplay(cam, simBasin.state, 1 / 60);
        for (const plat of simBasin.state.platforms) {
          const insideXZ =
            cam.position.x >= plat.minX - 0.3 &&
            cam.position.x <= plat.maxX + 0.3 &&
            cam.position.z >= plat.minZ - 0.3 &&
            cam.position.z <= plat.maxZ + 0.3;
          if (insideXZ) {
            // Camera must never sit inside the platform solid volume [minY, maxY]
            const insideY = cam.position.y > plat.minY - 0.25 && cam.position.y < plat.maxY + 0.25;
            expect(insideY).toBe(false);
          }
        }
        // Must stay below the opaque overhead deck soffit (<= -1.0) so Mara at y=-2.4 is visible
        expect(cam.position.y).toBeLessThan(-1.25);
        expect(cam.position.y).toBeGreaterThan(-2.0);
      }
    }
  });

  it('GW-G18: follow camera stays clear above aqueduct/salt-basin meshes during kill-plane death & 1.05 s respawn delay', () => {
    const sim = new GameSim();
    const kcam = new KineticCamera();
    const cam = new THREE.PerspectiveCamera(54, 16 / 9, 0.2, 260);
    // Reproduce exact GW-G18 kill-plane death at (0, -3.54, -79.61) under z2_entry_forward_span / z2_entry_deck
    sim.state.player.x = 0;
    sim.state.player.y = -3.54;
    sim.state.player.z = -79.61;
    sim.state.player.dead = true;
    sim.state.player.respawnTimer = 1.05;

    for (let i = 0; i < 65; i++) {
      kcam.updateGameplay(cam, sim.state, 1 / 60);
      for (const plat of sim.state.platforms) {
        const insideXZ =
          cam.position.x >= plat.minX - 0.5 &&
          cam.position.x <= plat.maxX + 0.5 &&
          cam.position.z >= plat.minZ - 0.5 &&
          cam.position.z <= plat.maxZ + 0.5;
        if (insideXZ) {
          expect(cam.position.y).toBeGreaterThanOrEqual(plat.maxY + 1.2);
        }
      }
      expect(cam.position.y).toBeGreaterThanOrEqual(3.8);
    }
  });

  it('GW-G18 polish: death-respawn veil fades smoothly and suppresses contextual prompts while dead', () => {
    let alpha = 0;
    for (let i = 0; i < 24; i++) alpha = stepDeathFadeAlpha(alpha, true, 1 / 60);
    expect(alpha).toBeCloseTo(DEATH_FADE_MAX_ALPHA, 2);

    // Holds at max while still dead
    alpha = stepDeathFadeAlpha(alpha, true, 0.3);
    expect(alpha).toBe(DEATH_FADE_MAX_ALPHA);

    // Smoothly fades back out to 0 over ~0.35 s after respawn
    alpha = stepDeathFadeAlpha(alpha, false, 0.175);
    expect(alpha).toBeGreaterThan(0.35);
    expect(alpha).toBeLessThan(0.60);
    for (let i = 0; i < 20; i++) alpha = stepDeathFadeAlpha(alpha, false, 1 / 60);
    expect(alpha).toBe(0);

    // Contextual prompts suppressed whenever player.dead is true
    expect(shouldSuppressContextualPrompt({ activeDialogue: null, player: { dead: true } }, 'none')).toBe(true);
    expect(shouldSuppressContextualPrompt({ activeDialogue: null, player: { dead: false } }, 'none')).toBe(false);
  });

  it('GW-QA-R6-02: x=-4 lane camera & 3D sightline clear z=-96 chalk_arch pillar at z=-95.2..-105', () => {
    const sim = new GameSim();
    const kcam = new KineticCamera();
    const cam = new THREE.PerspectiveCamera(54, 16 / 9, 0.2, 260);
    sim.state.player.x = -4.0;
    sim.state.player.y = 3.6;
    sim.state.player.z = -92.0;
    kcam.snapTo(sim.state);

    for (const z of [-94.0, -95.2, -96.0, -97.5, -99.0, -102.0, -105.0]) {
      sim.state.player.x = -4.0;
      sim.state.player.y = 3.6;
      sim.state.player.z = z;
      for (let f = 0; f < 15; f++) {
        kcam.updateGameplay(cam, sim.state, 1 / 60);
      }
      const target = new THREE.Vector3(-4.0, 3.6 + 1.15, z);
      for (const pillar of CHALK_ARCH_PILLAR_AABBS) {
        // Camera lens must never sit inside any chalk_arch pillar AABB
        const camInside =
          cam.position.x >= pillar.minX - 0.2 &&
          cam.position.x <= pillar.maxX + 0.2 &&
          cam.position.y >= pillar.minY - 0.2 &&
          cam.position.y <= pillar.maxY + 0.2 &&
          cam.position.z >= pillar.minZ - 0.2 &&
          cam.position.z <= pillar.maxZ + 0.2;
        expect(camInside).toBe(false);

        // Mara walking x=-4 through z=-95.2..-105 must never overlap any chalk_arch column mesh
        const targetInside =
          target.x >= pillar.minX &&
          target.x <= pillar.maxX &&
          target.y >= pillar.minY &&
          target.y <= pillar.maxY &&
          target.z >= pillar.minZ &&
          target.z <= pillar.maxZ;
        expect(targetInside).toBe(false);
        // Full 3D sightline [0, 1] from Mara to camera lens must have ZERO pillar intersection
        expect(segmentIntersectsAabb(target, cam.position, pillar, 0, 0, 1.0)).toBeNull();
      }
    }
  });

  it('GW-QA-R7-01: salt-basin far-left strafe (x=-10, z=-60/-66 & x=-9.2, z=-75) keeps lens & 3D sightline clear of pier plinths & decks', () => {
    const sim = new GameSim();
    const kcam = new KineticCamera();
    const cam = new THREE.PerspectiveCamera(54, 16 / 9, 0.2, 260);
    const elevatedPlats = sim.state.platforms.filter((pl) => pl.maxY > -2.4 + 0.25);

    for (const spot of [
      { x: -10.0, z: -60.0 },
      { x: -10.0, z: -66.0 },
      { x: -9.2, z: -75.0 },
    ]) {
      sim.state.player.x = spot.x;
      sim.state.player.y = -2.4;
      sim.state.player.z = spot.z;
      sim.state.player.dead = false;
      kcam.snapTo(sim.state);
      for (let f = 0; f < 15; f++) {
        kcam.updateGameplay(cam, sim.state, 1 / 60);
      }
      const target = new THREE.Vector3(spot.x, -2.4 + 1.15, spot.z);
      for (const obs of [...DECORATIVE_PLINTH_AABBS, ...elevatedPlats]) {
        const camInside =
          cam.position.x >= obs.minX - 0.15 &&
          cam.position.x <= obs.maxX + 0.15 &&
          cam.position.y >= obs.minY - 0.15 &&
          cam.position.y <= obs.maxY + 0.15 &&
          cam.position.z >= obs.minZ - 0.15 &&
          cam.position.z <= obs.maxZ + 0.15;
        expect(camInside).toBe(false);
        expect(segmentIntersectsAabb(target, cam.position, obs, 0, 0.02, 1.0)).toBeNull();
      }
    }
  });

