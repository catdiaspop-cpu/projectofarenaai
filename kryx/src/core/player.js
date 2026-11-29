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

  // ---- Torso, Armored Tunic & Flared Nordic Cloak (partId = 10) ----
  b.addCylinder(0.0, 0.86, 0.0, 0.30, 0.21, 0.56, 12, MATERIAL_IDS.BASALT, { partId: 10.0, baseAO: 0.45, topAO: 0.88 });
  b.addBeveledBox(0.0, 1.18, 0.0, 0.21, 0.23, 0.14, 0.04, MATERIAL_IDS.BASALT, { partId: 10.0, baseAO: 0.65, topAO: 0.96 });
  // Burnished bronze belt & central clasp
  b.addCylinder(0.0, 0.94, 0.0, 0.225, 0.225, 0.07, 12, MATERIAL_IDS.BRONZE_GOLD, { partId: 10.0, baseAO: 0.75, topAO: 1.0 });
  b.addBeveledBox(0.0, 0.94, 0.20, 0.06, 0.05, 0.04, 0.012, MATERIAL_IDS.BRONZE_GOLD, { partId: 10.0, baseAO: 0.8, topAO: 1.0 });
  // Sculpted shoulder mantle / pauldrons
  b.addBeveledBox(-0.23, 1.36, 0.0, 0.11, 0.075, 0.13, 0.025, MATERIAL_IDS.BRONZE_GOLD, { partId: 10.0, baseAO: 0.75, topAO: 1.0 });
  b.addBeveledBox( 0.23, 1.36, 0.0, 0.11, 0.075, 0.13, 0.025, MATERIAL_IDS.BRONZE_GOLD, { partId: 10.0, baseAO: 0.75, topAO: 1.0 });
  // Flowing traveler cloak back cape
  b.addBeveledBox(0.0, 0.96, -0.17, 0.23, 0.42, 0.045, 0.02, MATERIAL_IDS.TRAVERTINE, { partId: 10.0, baseAO: 0.45, topAO: 0.94 });

  // ---- Hooded Head & Illuminated Visor (partId = 11) ----
  b.addSphere(0.0, 1.56, 0.0, 0.155, 0.175, 0.165, 8, 14, MATERIAL_IDS.TRAVERTINE, { partId: 11.0, baseAO: 0.62, topAO: 1.0 });
  // Pointed Nordic hood crown & collar cowl
  b.addCone(0.0, 1.66, -0.05, 0.16, 0.24, 10, MATERIAL_IDS.BASALT, { partId: 11.0, baseAO: 0.70, topAO: 1.0 });
  // Obsidian visor mask facing +Z
  b.addBeveledBox(0.0, 1.55, 0.125, 0.095, 0.065, 0.045, 0.015, MATERIAL_IDS.OBSIDIAN_CORE, { partId: 11.0, baseAO: 0.9, topAO: 1.0 });

  // ---- Left Leg & Boot (partId = 12, hip pivot at y = 0.72) ----
  b.addCylinder(-0.11, 0.40, 0.0, 0.072, 0.092, 0.66, 10, MATERIAL_IDS.BASALT, { partId: 12.0, baseAO: 0.48, topAO: 0.85 });
  b.addBeveledBox(-0.11, 0.07, 0.04, 0.078, 0.07, 0.13, 0.02, MATERIAL_IDS.BASALT, { partId: 12.0, baseAO: 0.40, topAO: 0.82 });

  // ---- Right Leg & Boot (partId = 13, hip pivot at y = 0.72) ----
  b.addCylinder(0.11, 0.40, 0.0, 0.072, 0.092, 0.66, 10, MATERIAL_IDS.BASALT, { partId: 13.0, baseAO: 0.48, topAO: 0.85 });
  b.addBeveledBox(0.11, 0.07, 0.04, 0.078, 0.07, 0.13, 0.02, MATERIAL_IDS.BASALT, { partId: 13.0, baseAO: 0.40, topAO: 0.82 });

  // ---- Left Arm & Gauntlet (partId = 14, shoulder pivot at y = 1.34) ----
  b.addCylinder(-0.28, 1.06, 0.0, 0.056, 0.074, 0.54, 10, MATERIAL_IDS.BASALT, { partId: 14.0, baseAO: 0.62, topAO: 0.95 });
  b.addSphere(-0.28, 0.78, 0.02, 0.058, 0.06, 0.06, 6, 10, MATERIAL_IDS.BRONZE_GOLD, { partId: 14.0, baseAO: 0.75, topAO: 1.0 });

  // ---- Right Arm & Runic Bronze Lantern Staff (partId = 15, shoulder pivot at y = 1.34) ----
  b.addCylinder(0.28, 1.06, 0.04, 0.056, 0.074, 0.54, 10, MATERIAL_IDS.BASALT, { partId: 15.0, baseAO: 0.62, topAO: 0.95 });
  b.addSphere(0.28, 0.78, 0.06, 0.058, 0.06, 0.06, 6, 10, MATERIAL_IDS.BRONZE_GOLD, { partId: 15.0, baseAO: 0.75, topAO: 1.0 });
  // Tall Nordic runic staff held in right hand (+Z forward lean)
  b.addCylinder(0.32, 0.96, 0.18, 0.026, 0.032, 1.72, 8, MATERIAL_IDS.BRONZE_GOLD, { partId: 15.0, baseAO: 0.65, topAO: 1.0 });
  // Lantern cage crown
  b.addBeveledBox(0.32, 1.84, 0.18, 0.085, 0.03, 0.085, 0.01, MATERIAL_IDS.BRONZE_GOLD, { partId: 15.0, baseAO: 0.8, topAO: 1.0 });
  b.addCone(0.32, 2.06, 0.18, 0.09, 0.12, 8, MATERIAL_IDS.BRONZE_GOLD, { partId: 15.0, baseAO: 0.85, topAO: 1.0 });

  // ---- Glowing Runic Lantern Core Crystal (partId = 16 -> intense warm gold glow!) ----
  b.addSphere(0.32, 1.93, 0.18, 0.068, 0.092, 0.068, 6, 10, MATERIAL_IDS.BRONZE_GOLD, { partId: 16.0, baseAO: 1.0, topAO: 1.0 });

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
