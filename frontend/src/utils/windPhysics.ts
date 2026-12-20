export interface EnvelopeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseSpeedX: number;
  baseSpeedY: number;
  size: number;
  opacity: number;
  phase: number;
  rotation: number;
  spin: number;
}

export interface PointerState {
  x: number;
  y: number;
  active: boolean;
}

export const REPULSION_RADIUS = 175;
export const ENVELOPE_ASPECT_RATIO = 0.72;

const REPULSION_STRENGTH = 680;
const MAX_SPEED = 320;
const VIEWPORT_PADDING = 56;

// Low-discrepancy quasi-random sequence multipliers for even initial distribution.
const HORIZONTAL_SEED_STEP = 0.61803398875;
const VERTICAL_SEED_STEP = 0.38196601125;
const VERTICAL_SEED_OFFSET = 0.17;
const SIZE_SEED_STEP = 0.75487766;
const OPACITY_SEED_STEP = 0.56984029;
const SPEED_X_SEED_STEP = 0.431721;
const SPEED_Y_SEED_STEP = 0.293847;
const ROTATION_SEED_STEP = 0.64123;

function fract(value: number): number {
  return value - Math.floor(value);
}

function clampSpeed(vx: number, vy: number): { vx: number; vy: number } {
  const speed = Math.hypot(vx, vy);
  if (speed <= MAX_SPEED || speed === 0) {
    return { vx, vy };
  }
  const scale = MAX_SPEED / speed;
  return { vx: vx * scale, vy: vy * scale };
}

export function createInitialEnvelopes(
  count: number,
  width: number,
  height: number,
): EnvelopeParticle[] {
  const safeW = Math.max(width, 320);
  const safeH = Math.max(height, 320);
  const particles: EnvelopeParticle[] = [];

  for (let i = 0; i < count; i += 1) {
    const t = (i + 0.5) / Math.max(count, 1);
    const rx = fract((i + 1) * HORIZONTAL_SEED_STEP);
    const ry = fract((i + 1) * VERTICAL_SEED_STEP + VERTICAL_SEED_OFFSET);
    const size = 20 + Math.round(fract(i * SIZE_SEED_STEP) * 14);
    const opacity = Number(
      (0.36 + fract(i * OPACITY_SEED_STEP) * 0.28).toFixed(2),
    );
    const baseSpeedX = 16 + fract(i * SPEED_X_SEED_STEP) * 20;
    const baseSpeedY = -3 + fract(i * SPEED_Y_SEED_STEP) * 6;
    const phase = fract(t * 1.7 + rx) * Math.PI * 2;
    const rotation = -14 + fract(i * ROTATION_SEED_STEP) * 28;

    particles.push({
      x: Number((rx * safeW).toFixed(1)),
      y: Number((0.06 * safeH + ry * 0.82 * safeH).toFixed(1)),
      vx: 0,
      vy: 0,
      baseSpeedX,
      baseSpeedY,
      size,
      opacity,
      phase,
      rotation,
      spin: 0,
    });
  }

  return particles;
}

export function stepEnvelope(
  p: EnvelopeParticle,
  pointer: PointerState,
  dtSeconds: number,
  elapsedSeconds: number,
  width: number,
  height: number,
): EnvelopeParticle {
  const dt = Math.min(Math.max(dtSeconds, 0), 0.05);
  let vx = p.vx;
  let vy = p.vy;
  let spin = p.spin;

  if (pointer.active) {
    const centerX = p.x + p.size * 0.5;
    const centerY = p.y + p.size * ENVELOPE_ASPECT_RATIO * 0.5;
    const dx = centerX - pointer.x;
    const dy = centerY - pointer.y;
    const dist = Math.hypot(dx, dy);

    if (dist < REPULSION_RADIUS) {
      const falloff = 1 - dist / REPULSION_RADIUS;
      const force = falloff * falloff * REPULSION_STRENGTH * dt;
      const nx = dist === 0 ? 0.85 : dx / dist;
      const ny = dist === 0 ? -0.52 : dy / dist;

      vx += nx * force;
      vy += ny * force;
      spin += (nx >= 0 ? 1 : -1) * falloff * 180 * dt;
    }
  }

  const damping = Math.pow(0.08, dt);
  vx *= damping;
  vy *= damping;
  spin *= Math.pow(0.05, dt);

  if (Math.abs(vx) < 0.01) {
    vx = 0;
  }
  if (Math.abs(vy) < 0.01) {
    vy = 0;
  }
  if (Math.abs(spin) < 0.01) {
    spin = 0;
  }

  const clamped = clampSpeed(vx, vy);
  vx = clamped.vx;
  vy = clamped.vy;

  const bobY = Math.sin(elapsedSeconds * 0.9 + p.phase) * 9;
  const flutterRot = Math.sin(elapsedSeconds * 0.7 + p.phase) * 1.4;

  let x = p.x + (p.baseSpeedX + vx) * dt;
  let y = p.y + (p.baseSpeedY + bobY + vy) * dt;
  let rotation = p.rotation + (spin + flutterRot) * dt;

  // Gently keep ambient tilt balanced so envelopes look like drifting letters.
  rotation = rotation * Math.pow(0.75, dt);

  const minX = -VIEWPORT_PADDING;
  const maxX = Math.max(width, 320) + VIEWPORT_PADDING;
  const minY = -VIEWPORT_PADDING;
  const maxY = Math.max(height, 320) + VIEWPORT_PADDING;

  if (x > maxX) {
    x = minX;
  } else if (x < minX) {
    x = maxX;
  }

  if (y > maxY) {
    y = minY;
  } else if (y < minY) {
    y = maxY;
  }

  return {
    ...p,
    x,
    y,
    vx,
    vy,
    rotation,
    spin,
  };
}
