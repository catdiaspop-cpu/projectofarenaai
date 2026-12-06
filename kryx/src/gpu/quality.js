// KRYX v0.7 — Device-Adaptive GPU Quality & Resource Profiles
// Keeps the flagship visual path available while making Eco genuinely cheaper in VRAM,
// bandwidth, texture-forge cost, shadow samples and sustained frame rate.

export const SHADOW_MAP_SIZE = 1536;

export const QUALITY_PRESETS = Object.freeze([
  Object.freeze({
    id: 'eco',
    name: 'Eco Cold',
    label: 'Eco Cold',
    renderScale: 0.80,
    maxDpr: 1.10,
    qualityLevel: 0,
    maxConvergence: 2,
    bakeRowsPerFrame: 1,
    shadowSize: 768,
    materialSize: 256,
    materialLayers: 6,
    environmentSize: 128,
    maxAniso: 2,
    targetFPS: 30,
    minDynamicScale: 0.55,
    maxDynamicScale: 1.0,
    textureCacheMB: 8,
    powerPreference: 'low-power',
  }),
  Object.freeze({
    id: 'balanced',
    name: 'Balanced',
    label: 'Balanced',
    renderScale: 1.0,
    maxDpr: 1.50,
    qualityLevel: 1,
    maxConvergence: 2,
    bakeRowsPerFrame: 2,
    shadowSize: 1024,
    materialSize: 384,
    materialLayers: 6,
    environmentSize: 256,
    maxAniso: 4,
    targetFPS: 60,
    minDynamicScale: 0.65,
    maxDynamicScale: 1.0,
    textureCacheMB: 16,
    powerPreference: 'default',
  }),
  Object.freeze({
    id: 'ultra',
    name: 'Ultra Cinema',
    label: 'Ultra Cinema',
    renderScale: 1.0,
    maxDpr: 2.0,
    qualityLevel: 2,
    maxConvergence: 2,
    bakeRowsPerFrame: 4,
    shadowSize: SHADOW_MAP_SIZE,
    materialSize: 512,
    materialLayers: 6,
    environmentSize: 512,
    maxAniso: 16,
    targetFPS: 60,
    minDynamicScale: 0.75,
    maxDynamicScale: 1.0,
    textureCacheMB: 32,
    powerPreference: 'high-performance',
  }),
]);

export function resolveQualityPreset(q) {
  if (typeof q === 'number' && Number.isFinite(q)) {
    return QUALITY_PRESETS[Math.max(0, Math.min(QUALITY_PRESETS.length - 1, q | 0))];
  }
  if (typeof q === 'string') {
    const found = QUALITY_PRESETS.find((p) => p.id === q.toLowerCase());
    if (found) return found;
  }
  if (q && typeof q === 'object') {
    const named = typeof q.id === 'string'
      ? QUALITY_PRESETS.find((p) => p.id === q.id.toLowerCase())
      : null;
    const base = named || resolveQualityPreset(q.qualityLevel ?? 1);
    return Object.freeze({ ...base, ...q, id: q.id || base.id });
  }
  return QUALITY_PRESETS[1];
}

export function estimateProfileBytes(profile, geometryBytes = 0, hdrBytesPerPixel = 8) {
  const radianceBytes = 512 * 256 * (hdrBytesPerPixel + 4);
  const matBytes = Math.round(
    profile.materialSize * profile.materialSize * profile.materialLayers * 4 * 2 * 1.333
  );
  const shadowBytes = profile.shadowSize * profile.shadowSize * 4;
  const envBytes = Math.round(
    profile.environmentSize * profile.environmentSize * 6 * 4 * 1.333
  ) + profile.environmentSize * profile.environmentSize * 4;
  return radianceBytes + matBytes + shadowBytes + envBytes + geometryBytes;
}

export function qualityResourceSummary(profile) {
  return `${profile.shadowSize}² shadow · ${profile.materialSize}²×${profile.materialLayers} materials · ${profile.environmentSize}²×6 reflections · ${profile.targetFPS} FPS cap`;
}