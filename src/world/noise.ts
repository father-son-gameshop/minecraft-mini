import { createNoise2D, type NoiseFunction2D, type RandomFn } from 'simplex-noise'

/**
 * mulberry32 seeded PRNG — hand-rolled because simplex-noise's createNoise2D() falls back to
 * Math.random() when given no RNG, which is not deterministic. Same numeric seed -> same stream.
 */
function mulberry32(seed: number): RandomFn {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Deterministic 2D noise function: same seed -> identical noise stream every time. */
export function createSeededNoise2D(seed: number): NoiseFunction2D {
  return createNoise2D(mulberry32(seed))
}

/** Deterministic 0-1 random stream (same seed -> identical draw sequence) for anything that just
 *  needs a plain per-call chance roll rather than 2D noise — e.g. tree placement. */
export function createSeededRandom(seed: number): RandomFn {
  return mulberry32(seed)
}
