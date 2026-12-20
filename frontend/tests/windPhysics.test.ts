import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  REPULSION_RADIUS,
  createInitialEnvelopes,
  stepEnvelope,
  type EnvelopeParticle,
  type PointerState,
} from '../src/utils/windPhysics.ts';

function makeParticle(overrides: Partial<EnvelopeParticle> = {}): EnvelopeParticle {
  return {
    x: 400,
    y: 300,
    vx: 0,
    vy: 0,
    baseSpeedX: 28,
    baseSpeedY: 0,
    size: 26,
    opacity: 0.5,
    phase: 0,
    rotation: 0,
    spin: 0,
    ...overrides,
  };
}

describe('windPhysics', () => {
  const width = 1280;
  const height = 720;

  it('creates deterministic well-spread initial envelopes inside padded viewport', () => {
    const first = createInitialEnvelopes(12, width, height);
    const second = createInitialEnvelopes(12, width, height);

    assert.equal(first.length, 12);
    assert.deepEqual(first, second);

    for (const p of first) {
      assert.ok(Number.isFinite(p.x) && p.x >= 0 && p.x <= width);
      assert.ok(Number.isFinite(p.y) && p.y >= 0 && p.y <= height);
      assert.ok(p.baseSpeedX > 0);
      assert.ok(p.size >= 20 && p.size <= 34);
      assert.ok(p.opacity >= 0.35 && p.opacity <= 0.66);
    }
  });

  it('drifts gently left-to-right when pointer is inactive', () => {
    const start = makeParticle({ x: 200, y: 200, baseSpeedX: 30 });
    const inactive: PointerState = { x: 200, y: 200, active: false };

    const next = stepEnvelope(start, inactive, 0.016, 1.0, width, height);

    assert.ok(next.x > start.x, `expected x to increase from ${start.x}, got ${next.x}`);
    assert.ok(Number.isFinite(next.y));
    assert.equal(next.vx, 0);
  });

  it('blows envelope away from active nearby pointer', () => {
    const start = makeParticle({ x: 400, y: 300, baseSpeedX: 0 });
    const pointer: PointerState = { x: 360, y: 270, active: true };

    const startDist = Math.hypot(start.x - pointer.x, start.y - pointer.y);
    assert.ok(startDist < REPULSION_RADIUS);

    const next = stepEnvelope(start, pointer, 0.016, 0, width, height);
    const nextDist = Math.hypot(next.x - pointer.x, next.y - pointer.y);

    assert.ok(nextDist > startDist, `expected distance to increase (${startDist} -> ${nextDist})`);
    assert.ok(next.vx > 0, `expected positive vx, got ${next.vx}`);
    assert.ok(next.vy > 0, `expected positive vy, got ${next.vy}`);
  });

  it('handles zero distance from envelope center without NaN or Infinity', () => {
    const start = makeParticle({ x: 500, y: 350, size: 26, baseSpeedX: 0 });
    const pointer: PointerState = {
      x: 500 + 13,
      y: 350 + 26 * 0.72 * 0.5,
      active: true,
    };

    const next = stepEnvelope(start, pointer, 0.016, 0, width, height);

    assert.ok(Number.isFinite(next.x));
    assert.ok(Number.isFinite(next.y));
    assert.ok(Number.isFinite(next.vx));
    assert.ok(Number.isFinite(next.vy));
    assert.ok(Number.isFinite(next.rotation));
    assert.ok(Math.hypot(next.vx, next.vy) > 0);
  });

  it('damps extra velocity smoothly back toward ambient drift when pointer leaves', () => {
    const fast = makeParticle({ vx: 180, vy: -120 });
    const inactive: PointerState = { x: 0, y: 0, active: false };

    let current = fast;
    for (let i = 0; i < 60; i += 1) {
      current = stepEnvelope(current, inactive, 1 / 60, i / 60, width, height);
    }

    assert.ok(Math.abs(current.vx) < 20, `expected vx to damp down, got ${current.vx}`);
    assert.ok(Math.abs(current.vy) < 15, `expected vy to damp down, got ${current.vy}`);
  });

  it('wraps particles cleanly across viewport bounds', () => {
    const rightEdge = makeParticle({ x: width + 100, y: -120, baseSpeedX: 25 });
    const inactive: PointerState = { x: 0, y: 0, active: false };

    const next = stepEnvelope(rightEdge, inactive, 0.016, 0, width, height);

    assert.ok(Number.isFinite(next.x) && next.x < 0);
    assert.ok(Number.isFinite(next.y) && next.y > height);
  });
});
