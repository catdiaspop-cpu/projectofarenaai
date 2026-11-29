// KRYX v0.5 — Playable Articulated 3D Character Controller ("Sanctuary Pilgrim")
// Zero .glb models! Built procedurally via MeshBuilder with GPU-articulated limbs (drawMode = 5),
// terrain/basalt/stair collision, wading water-ripple footsteps, jump + coyote time, sprint,
// glowing Runic Lantern Staff dynamic light, and mobile/gamepad/keyboard 3rd-person follow camera.

import { MeshBuilder } from './mesh-builder.js';
import { MATERIAL_IDS } from './arena.js';
import { clamp } from './math.js';

/**
 * Procedurally construct the articulated 3D Pilgrim character (~1.75 m tall, feet at y = 0).
 * Part IDs for GPU skeletal articulation in ATOM_VERT / SHADOW_VERT (drawMode = 5):
 *   10 = Torso, cloak & gold pauldrons (subtle breathing & sprint lean)
 *   11 = Hooded head & visor
 *   12 = Left leg & boot (hip pivot y = 0.72)
 *   13 = Right leg & boot (hip pivot y = 0.72)
 *   14 = Left arm & gauntlet (shoulder pivot y = 1.34)
 *   15 = Right arm & Runic Bronze Staff (shoulder pivot y = 1.34)
 *   16 = Glowing Runic Lantern Crystal atop staff (emissive + dynamic light source!)
 */
export function buildPlayerGeometry() {
  const b = new MeshBuilder();
  const BAS = MATERIAL_IDS.BASALT;
  const TRV = MATERIAL_IDS.TRAVERTINE;
  const BRZ = MATERIAL_IDS.BRONZE_GOLD;
  const OBS = MATERIAL_IDS.OBSIDIAN_CORE;

  // =========================================================================
  // 1. TORSO, SCULPTED TUNIC & FLOWING PLEATED NOMAD CLOAK (partId = 10)
  // =========================================================================
  // Contoured anatomical armored cuirass + flared lower surcoat (Lathe — zero boxy cubes!)
  b.addLathe([
    [0.29, 0.56,  0.96, -0.25, 0.44, 0.2],
    [0.24, 0.78,  0.98, -0.15, 0.56, 0.2],
    [0.18, 0.96,  1.00,  0.00, 0.72, 0.3], // cinched waist
    [0.22, 1.16,  0.98,  0.12, 0.84, 0.3], // broad ribcage
    [0.24, 1.32,  0.92,  0.32, 0.94, 0.4], // shoulder line
    [0.14, 1.42,  0.65,  0.76, 0.96, 0.5], // collar neck
  ], 18, BAS, { partId: 10.0, uvScale: 0.75 });

  // Ornate sculpted bronze waist girdle + central sun-clasp medallion
  b.addLathe([
    [0.195, 0.91, 1.0, -0.2, 0.78, 0.7],
    [0.212, 0.95, 1.0,  0.0, 0.92, 0.9],
    [0.195, 0.99, 1.0,  0.2, 0.86, 0.7],
  ], 18, BRZ, { partId: 10.0 });
  b.addSphere(0.0, 0.95, 0.20, 0.055, 0.055, 0.028, 7, 12, BRZ, { partId: 10.0, baseAO: 0.85, topAO: 1.0 });

  // Flowing 9-pleat Nomad Traveler Cape (starts cleanly beneath the shoulder mantle, billowing behind!)
  b.addSculptedCloak(
    0.0, 1.34, -0.03,
    0.20, 0.44, 1.00,
    24, 9, 9, 0.26, OBS,
    {
      partId: 10.0,
      angleStart: Math.PI * 0.68,
      angleSpan: Math.PI * 1.64,
      pleatDepth: 0.030,
      thickness: 0.020,
      squashZ: 0.84,
      baseAO: 0.46,
      topAO: 0.90,
    }
  );

  // Draped linen/travertine layered Shoulder Mantle / Poncho Collar (clears cuirass & cape cleanly!)
  b.addSculptedCloak(
    0.0, 1.43, -0.01,
    0.245, 0.39, 0.36,
    26, 6, 8, 0.14, TRV,
    {
      partId: 10.0,
      pleatDepth: 0.018,
      thickness: 0.020,
      squashZ: 0.95,
      baseAO: 0.68,
      topAO: 0.98,
    }
  );

  // Burnished bronze gorget collar & sleek tapered curved pauldrons (left & right)
  b.addLathe([
    [0.195, 1.40, 0.8, 0.5, 0.85, 0.9],
    [0.245, 1.43, 0.6, 0.8, 0.98, 1.0],
    [0.165, 1.47, 0.3, 0.95, 0.95, 0.9],
  ], 18, BRZ, { partId: 10.0 });

  for (const sgn of [-1, 1]) {
    // 2 overlapping sleek tapered bronze armor pauldron plates per shoulder!
    b.addSweptTube(
      [
        [sgn * 0.19, 1.43,  0.09],
        [sgn * 0.27, 1.41,  0.04],
        [sgn * 0.31, 1.35, -0.02],
        [sgn * 0.25, 1.39, -0.09],
      ],
      [0.014, 0.062, 0.056, 0.014],
      10, BRZ, { partId: 10.0, baseAO: 0.78, topAO: 1.0 }
    );
    b.addSweptTube(
      [
        [sgn * 0.23, 1.34,  0.08],
        [sgn * 0.31, 1.31,  0.02],
        [sgn * 0.33, 1.25, -0.03],
        [sgn * 0.26, 1.30, -0.08],
      ],
      [0.012, 0.048, 0.044, 0.012],
      10, BRZ, { partId: 10.0, baseAO: 0.70, topAO: 0.96 }
    );
  }

  // =========================================================================
  // 2. SCULPTED NORDIC COWL HOOD & LUMINOUS VISOR MASK (partId = 11)
  // =========================================================================
  // Inner shadowed obsidian helmet skull
  b.addSphere(0.0, 1.57, 0.01, 0.125, 0.145, 0.135, 9, 16, OBS, { partId: 11.0, baseAO: 0.72, topAO: 1.0 });
  // Sculpted flowing hood shell sweeping smoothly backward into a draped traveler peak!
  b.addSweptTube(
    [
      [0.0, 1.54,  0.08],
      [0.0, 1.62,  0.01],
      [0.0, 1.67, -0.08],
      [0.0, 1.63, -0.18],
      [0.0, 1.54, -0.25],
      [0.0, 1.44, -0.29],
    ],
    [0.148, 0.168, 0.142, 0.095, 0.052, 0.016],
    14, TRV, { partId: 11.0, baseAO: 0.64, topAO: 1.0, fluteCount: 5, fluteAmp: 0.05 }
  );
  // Bronze brow trim crest along hood edge
  b.addSweptTube(
    [
      [-0.12, 1.51, 0.11],
      [-0.08, 1.63, 0.13],
      [ 0.00, 1.69, 0.14],
      [ 0.08, 1.63, 0.13],
      [ 0.12, 1.51, 0.11],
    ],
    [0.016, 0.022, 0.026, 0.022, 0.016],
    8, BRZ, { partId: 11.0, baseAO: 0.85, topAO: 1.0 }
  );
  // Subtle recessed glowing rune eyes / visor band (partId = 16 emissive!)
  b.addSweptTube(
    [[-0.062, 1.565, 0.125], [0.0, 1.572, 0.142], [0.062, 1.565, 0.125]],
    [0.011, 0.014, 0.011],
    8, BRZ, { partId: 16.0, baseAO: 1.0, topAO: 1.0 }
  );

  // =========================================================================
  // 3. ANATOMICAL LEGS, KNEE GUARDS & SCULPTED TRAVELER BOOTS (partId = 12, 13)
  // =========================================================================
  for (const [sgn, pId] of [[-1, 12.0], [1, 13.0]]) {
    const lx = sgn * 0.11;
    // Tapered thigh & calf greave
    b.addCylinder(lx, 0.56, 0.0, 0.072, 0.092, 0.34, 12, BAS, { partId: pId, baseAO: 0.54, topAO: 0.84 });
    b.addCylinder(lx, 0.26, -0.01, 0.060, 0.072, 0.32, 12, OBS, { partId: pId, baseAO: 0.46, topAO: 0.78 });
    // Sculpted bronze knee-cap guard & turned boot cuff
    b.addSphere(lx, 0.40, 0.062, 0.052, 0.056, 0.036, 7, 10, BRZ, { partId: pId, baseAO: 0.72, topAO: 1.0 });
    b.addLathe([
      [0.068, 0.28, 1.0, -0.2, 0.65, 0.5],
      [0.082, 0.33, 1.0,  0.1, 0.82, 0.8],
      [0.070, 0.36, 0.8,  0.5, 0.85, 0.7],
    ], 12, BRZ, { cx: lx, cy: 0.0, cz: -0.01, partId: pId });
    // Contoured leather traveler boot (ankle + sculpted rounded toe vamp + sole!)
    b.addSweptTube(
      [
        [lx, 0.12, -0.03],
        [lx, 0.065, 0.02],
        [lx, 0.055, 0.095],
        [lx, 0.048, 0.155],
      ],
      [0.068, 0.066, 0.056, 0.034],
      10, BAS, { partId: pId, baseAO: 0.38, topAO: 0.78 }
    );
  }

  // =========================================================================
  // 4. ARTICULATED ARMS, GAUNTLET BRACERS & TWISTED RUNIC CROOK STAFF (14, 15, 16)
  // =========================================================================
  // Left Arm (partId = 14)
  b.addSweptTube(
    [[-0.25, 1.32, 0.00], [-0.29, 1.08, -0.01], [-0.29, 0.84, 0.05]],
    [0.072, 0.062, 0.048],
    10, BAS, { partId: 14.0, baseAO: 0.64, topAO: 0.94 }
  );
  // Sculpted bronze forearm bracer + gloved hand
  b.addCylinder(-0.29, 0.94, 0.028, 0.056, 0.064, 0.18, 10, BRZ, { partId: 14.0, baseAO: 0.75, topAO: 0.98 });
  b.addSphere(-0.29, 0.79, 0.065, 0.046, 0.055, 0.048, 7, 10, OBS, { partId: 14.0, baseAO: 0.72, topAO: 0.95 });

  // Right Arm gripping the Runic Crook Staff (partId = 15)
  b.addSweptTube(
    [[0.25, 1.32, 0.00], [0.30, 1.10, 0.06], [0.32, 0.88, 0.17]],
    [0.072, 0.062, 0.048],
    10, BAS, { partId: 15.0, baseAO: 0.64, topAO: 0.94 }
  );
  b.addCylinder(0.312, 0.97, 0.125, 0.056, 0.064, 0.18, 10, BRZ, { partId: 15.0, baseAO: 0.75, topAO: 0.98 });
  b.addSphere(0.32, 0.85, 0.18, 0.048, 0.055, 0.050, 7, 10, OBS, { partId: 15.0, baseAO: 0.72, topAO: 0.95 });

  // Ornate Gnarled Twisted Staff Shaft (curved spiral bronze/obsidian rod!)
  b.addSweptTube(
    [
      [0.32, 0.06, 0.16],
      [0.31, 0.48, 0.17],
      [0.32, 0.92, 0.18],
      [0.33, 1.36, 0.19],
      [0.32, 1.72, 0.18],
    ],
    [0.018, 0.024, 0.028, 0.027, 0.032],
    10, OBS, { partId: 15.0, fluteCount: 3, fluteAmp: 0.14, twistRate: 1.8, baseAO: 0.60, topAO: 0.98 }
  );

  // Ornate Crescent-Moon Bronze Finial Cradle wrapping around the floating Lantern Crystal!
  const cx = 0.32, cy = 1.93, cz = 0.18;
  const cradlePts = [];
  const cradleR = [];
  for (let i = 0; i <= 14; i++) {
    const f = i / 14;
    const a = -Math.PI * 0.65 + f * Math.PI * 1.48; // dramatic open Nordic crescent!
    cradlePts.push([cx + Math.sin(a) * 0.145, cy - Math.cos(a) * 0.165, cz + Math.sin(a * 2.0) * 0.015]);
    cradleR.push(0.024 - Math.abs(f - 0.5) * 0.022);
  }
  b.addSweptTube(cradlePts, cradleR, 8, BRZ, { partId: 15.0, baseAO: 0.82, topAO: 1.0 });

  // Counter-crescent delicate filigree prong
  b.addSweptTube(
    [
      [cx, 1.73, cz],
      [cx - 0.105, 1.82, cz + 0.02],
      [cx - 0.118, 1.96, cz + 0.01],
      [cx - 0.065, 2.07, cz],
    ],
    [0.024, 0.018, 0.014, 0.007],
    8, BRZ, { partId: 15.0, baseAO: 0.82, topAO: 1.0 }
  );
  // Bronze collar ferrule beneath the cradle
  b.addLathe([
    [0.030, 1.66, 1.0, -0.2, 0.78, 0.8],
    [0.052, 1.72, 1.0,  0.0, 0.94, 1.0],
    [0.036, 1.77, 0.8,  0.4, 0.96, 0.9],
  ], 12, BRZ, { cx, cy: 0.0, cz, partId: 15.0 });

  // ---- Floating Faceted Octahedral Runic Lantern Crystal (partId = 16 -> intense luminous core!) ----
  b.addCone(cx, cy + 0.065, cz, 0.068, 0.13, 6, BRZ, { partId: 16.0, baseAO: 1.0, topAO: 1.0 });
  b.addCylinder(cx, cy - 0.055, cz, 0.002, 0.068, 0.11, 6, BRZ, { partId: 16.0, baseAO: 1.0, topAO: 1.0 });

  return b.finish();
}

export class KryxPlayer {
  constructor(options = {}) {
    this.enabled = Boolean(options.enabled ?? false);
    this.visible = Boolean(options.visible ?? this.enabled);

    // Spawn on the front stepping-stone causeway overlooking the glowing Sanctuary arch!
    this.position = new Float32Array(options.spawn || [0.0, 0.16, 4.55]);
    this.velocity = new Float32Array(3);
    this.yaw = options.yaw ?? Math.PI; // Facing -Z (toward the Sanctuary Monolith!)
    this.radius = options.radius ?? 0.30;

    // Movement tuning (crisp, responsive mobile & desktop game feel)
    this.walkSpeed = options.walkSpeed ?? 3.8;
    this.sprintSpeed = options.sprintSpeed ?? 6.4;
    this.jumpSpeed = options.jumpSpeed ?? 6.2;
    this.gravity = options.gravity ?? 16.5;

    // Live animation & state
    this.grounded = true;
    this.inWater = false;
    this.waterDepth = 0.0;
    this.coyoteTimer = 0.0;
    this.stridePhase = 0.0;
    this.speedNorm = 0.0; // 0..1 smooth locomotion intensity
    this.pulseEnergy = 0.0; // 0..1 decaying staff wave-pulse burst
    this._stepRippleAccum = 0.0;
    this._wasJumping = false;
    this._wasPulsing = false;
    this.isMoving = false;

    // Pre-allocated GPU uniform buffers (0 GC allocs/frame!)
    // playerTransform0: [x, y, z, yaw]
    // playerAnim1:      [stridePhase, speedNorm, jumpAir, pulseEnergy]
    // staffLightWorld:  [lx, ly, lz, intensity]
    this.uniformTransform = new Float32Array(4);
    this.uniformAnim = new Float32Array(4);
    this.staffLight = new Float32Array(4);

    // Optional external callbacks (audio splashes, jump, pulse!)
    this.onFootstep = options.onFootstep || null;
    this.onJump = options.onJump || null;
    this.onPulse = options.onPulse || null;

    this._syncUniforms();
  }

  setEnabled(enabled, snapSpawn = false) {
    this.enabled = Boolean(enabled);
    this.visible = this.enabled;
    if (this.enabled && snapSpawn) {
      this.position[0] = 0.0;
      this.position[1] = 0.16;
      this.position[2] = 4.55;
      this.velocity.fill(0);
      this.yaw = Math.PI;
      this.grounded = true;
    }
    this._syncUniforms();
  }

  teleport(x, y, z, yaw = this.yaw) {
    this.position[0] = x;
    this.position[1] = y;
    this.position[2] = z;
    this.velocity.fill(0);
    this.yaw = yaw;
    this._syncUniforms();
  }

  /**
   * Unleash a glowing Runic Staff Wave Pulse + radial water shockwaves!
   */
  triggerPulse(equilibrium) {
    this.pulseEnergy = 1.0;
    if (equilibrium) {
      const px = this.position[0], pz = this.position[2];
      equilibrium.dropStone(px, pz, 1.35);
      // Secondary flanking ripples for dramatic water ring interference
      equilibrium.spawnWave(px + Math.sin(this.yaw) * 1.1, pz + Math.cos(this.yaw) * 1.1, {
        amplitude: 0.12,
        wavelength: 1.45,
        speed: 2.8,
        width: 1.4,
        damping: 0.45,
      });
    }
    if (this.onPulse) this.onPulse(this.position);
    this._syncUniforms();
  }

  /**
   * Advance character physics, Sanctuary collision, wading ripples & 3rd-person follow camera (0 GC!).
   */
  step(dt, input, camera, collider, equilibrium) {
    if (!this.enabled) {
      this.isMoving = false;
      return false;
    }

    const cdt = clamp(dt, 0.001, 0.05);

    // 1. Camera-relative horizontal wish direction
    const moveX = clamp(input.moveX || 0, -1, 1);
    const moveY = clamp(input.moveY || 0, -1, 1); // +1 = forward, -1 = backward
    const mag = Math.hypot(moveX, moveY);
    const sprinting = Boolean(input.sprint) || mag > 0.88;
    const maxSpeed = (sprinting ? this.sprintSpeed : this.walkSpeed) * (this.inWater ? 0.76 : 1.0);

    // Project camera forward & right onto XZ plane
    let fx = camera.forward[0], fz = camera.forward[2];
    const fl = Math.hypot(fx, fz) || 1.0;
    fx /= fl; fz /= fl;
    let rx = camera.right[0], rz = camera.right[2];
    const rl = Math.hypot(rx, rz) || 1.0;
    rx /= rl; rz /= rl;

    let wishX = fx * moveY + rx * moveX;
    let wishZ = fz * moveY + rz * moveX;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1.0) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    const accel = this.grounded ? 16.0 : 6.0;
    const friction = this.grounded ? 12.0 : 2.0;

    if (wishLen > 0.04) {
      const targetVx = wishX * maxSpeed * Math.min(1.0, mag);
      const targetVz = wishZ * maxSpeed * Math.min(1.0, mag);
      const blend = 1.0 - Math.exp(-accel * cdt);
      this.velocity[0] += (targetVx - this.velocity[0]) * blend;
      this.velocity[2] += (targetVz - this.velocity[2]) * blend;

      // Smoothly turn character toward movement direction
      const targetYaw = Math.atan2(wishX, wishZ);
      let dYaw = targetYaw - this.yaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      this.yaw += dYaw * (1.0 - Math.exp(-13.5 * cdt));
    } else {
      const damp = Math.exp(-friction * cdt);
      this.velocity[0] *= damp;
      this.velocity[2] *= damp;
      if (Math.hypot(this.velocity[0], this.velocity[2]) < 0.025) {
        this.velocity[0] = 0;
        this.velocity[2] = 0;
      }
    }

    // 2. Jump with Coyote Time
    if (this.grounded) this.coyoteTimer = 0.12;
    else this.coyoteTimer = Math.max(0.0, this.coyoteTimer - cdt);

    const jumpNow = Boolean(input.jump);
    if (jumpNow && !this._wasJumping && this.coyoteTimer > 0.0) {
      this.velocity[1] = this.jumpSpeed;
      this.grounded = false;
      this.coyoteTimer = 0.0;
      if (this.onJump) this.onJump(this.position, this.inWater);
      if (this.inWater && equilibrium) {
        equilibrium.dropStone(this.position[0], this.position[2], 0.85);
      }
    }
    this._wasJumping = jumpNow;

    // Staff Wave Pulse trigger
    const pulseNow = Boolean(input.action);
    if (pulseNow && !this._wasPulsing) {
      this.triggerPulse(equilibrium);
    }
    this._wasPulsing = pulseNow;

    // 3. Gravity & Integration
    this.velocity[1] -= this.gravity * cdt;
    this.position[0] += this.velocity[0] * cdt;
    this.position[1] += this.velocity[1] * cdt;
    this.position[2] += this.velocity[2] * cdt;

    // 4. Exact Sanctuary Collision (Arch, Obelisks, Basalt Columns, Stairs, Dais, Water!)
    let floorY = -0.35;
    if (collider) {
      collider.resolveHorizontal(this.position, this.radius);
      floorY = collider.sampleFloorHeight(this.position[0], this.position[2], this.position[1]);
    }
    // Never sink deeper than chest-wading depth (-0.75 m)
    const minSurfaceY = Math.max(floorY, -0.75);
    const wasGrounded = this.grounded;
    if (this.position[1] <= minSurfaceY) {
      if (!wasGrounded && this.velocity[1] < -3.5 && this.position[1] < 0.05 && equilibrium) {
        equilibrium.dropStone(this.position[0], this.position[2], 0.9);
      }
      this.position[1] = minSurfaceY;
      this.velocity[1] = 0.0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    // 5. Water Wading Ripples & Locomotion Stride
    this.waterDepth = Math.max(0.0, -this.position[1]);
    this.inWater = this.position[1] < 0.03;

    const horizSpeed = Math.hypot(this.velocity[0], this.velocity[2]);
    const targetNorm = clamp(horizSpeed / this.sprintSpeed, 0.0, 1.0);
    this.speedNorm += (targetNorm - this.speedNorm) * (1.0 - Math.exp(-12.0 * cdt));

    if (horizSpeed > 0.15 && this.grounded) {
      const prevSin = Math.sin(this.stridePhase);
      this.stridePhase = (this.stridePhase + cdt * (5.2 + horizSpeed * 1.45)) % (Math.PI * 200);
      const currSin = Math.sin(this.stridePhase);
      this._stepRippleAccum += horizSpeed * cdt;

      // Footstep trigger on stride zero-crossing!
      if ((prevSin <= 0 && currSin > 0) || (prevSin >= 0 && currSin < 0)) {
        if (this.inWater && equilibrium && this._stepRippleAccum > 0.35) {
          this._stepRippleAccum = 0.0;
          equilibrium.spawnWave(this.position[0], this.position[2], {
            amplitude: 0.035 + 0.025 * this.speedNorm,
            wavelength: 0.72,
            speed: 1.85,
            width: 0.75,
            damping: 0.68,
          });
        }
        if (this.onFootstep) this.onFootstep(this.position, this.inWater, this.speedNorm);
      }
    }

    // Decay staff pulse energy cleanly to 0 so Cold Sleep can engage!
    if (this.pulseEnergy > 0.001) {
      this.pulseEnergy = Math.max(0.0, this.pulseEnergy - cdt * 1.35);
    } else {
      this.pulseEnergy = 0.0;
    }

    // 6. Smooth 3rd-Person Follow Camera Target Tracking
    if (camera) {
      const lookX = this.position[0];
      const lookY = this.position[1] + 1.38;
      const lookZ = this.position[2];
      const dx = lookX - camera.goalTarget[0];
      const dy = lookY - camera.goalTarget[1];
      const dz = lookZ - camera.goalTarget[2];
      if (dx * dx + dy * dy + dz * dz > 1e-6) {
        camera.goalTarget[0] = lookX;
        camera.goalTarget[1] = lookY;
        camera.goalTarget[2] = lookZ;
        camera.isMoving = true;
      }
      // Apply right-stick / touch look delta if present
      if (Math.abs(input.lookX || 0) > 1e-4 || Math.abs(input.lookY || 0) > 1e-4) {
        camera.orbit(input.lookX, input.lookY);
      }
    }

    this.isMoving =
      horizSpeed > 0.025 ||
      !this.grounded ||
      this.pulseEnergy > 0.001 ||
      this.speedNorm > 0.02;

    this._syncUniforms();
    return this.isMoving;
  }

  _syncUniforms() {
    this.uniformTransform[0] = this.position[0];
    this.uniformTransform[1] = this.position[1];
    this.uniformTransform[2] = this.position[2];
    this.uniformTransform[3] = this.yaw;

    this.uniformAnim[0] = this.stridePhase;
    this.uniformAnim[1] = this.speedNorm;
    this.uniformAnim[2] = this.grounded ? 0.0 : clamp(Math.abs(this.velocity[1]) * 0.16, 0.0, 1.0);
    this.uniformAnim[3] = this.pulseEnergy;

    // World position of glowing Runic Lantern Staff crystal (0.32, 1.93, 0.18 rotated by yaw)
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const lx = 0.32, lz = 0.18;
    this.staffLight[0] = this.position[0] + lx * cy + lz * sy;
    this.staffLight[1] = this.position[1] + 1.93;
    this.staffLight[2] = this.position[2] - lx * sy + lz * cy;
    this.staffLight[3] = this.visible ? (1.35 + this.pulseEnergy * 4.8) : 0.0;
  }
}
