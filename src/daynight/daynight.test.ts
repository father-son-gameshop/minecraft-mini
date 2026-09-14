import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { CYCLE_LENGTH_SECONDS, updateDayNight } from './daynight'

function snapshot(scene: THREE.Scene, sun: THREE.DirectionalLight, ambient: THREE.AmbientLight) {
  return {
    sunIntensity: sun.intensity,
    sunPositionX: sun.position.x,
    ambientIntensity: ambient.intensity,
    // Snapshot via getHex() immediately after the call — scene.background is a reused Color
    // instance, so holding a bare reference across calls would compare an object to itself.
    backgroundHex: (scene.background as THREE.Color).getHex(),
  }
}

describe('updateDayNight', () => {
  it('produces identical state at t=0 and t=CYCLE_LENGTH_SECONDS (no boundary discontinuity)', () => {
    const scene = new THREE.Scene()
    const sun = new THREE.DirectionalLight(0xffffff, 1)
    const ambient = new THREE.AmbientLight(0xffffff, 0.4)

    updateDayNight(0, scene, sun, ambient)
    const start = snapshot(scene, sun, ambient)

    updateDayNight(CYCLE_LENGTH_SECONDS, scene, sun, ambient)
    const end = snapshot(scene, sun, ambient)

    expect(end.sunIntensity).toBeCloseTo(start.sunIntensity)
    expect(end.sunPositionX).toBeCloseTo(start.sunPositionX)
    expect(end.ambientIntensity).toBeCloseTo(start.ambientIntensity)
    expect(end.backgroundHex).toBe(start.backgroundHex)
  })

  // t=0 and t=cycle/2 are both sine zero-crossings, so sunHeight (and everything derived from
  // it — intensity, ambient, sky color) coincides at both; the sun is on opposite sides of its
  // arc (cos flips sign), which is the value that actually distinguishes the two points.
  it('differs at the midpoint from both endpoints', () => {
    const scene = new THREE.Scene()
    const sun = new THREE.DirectionalLight(0xffffff, 1)
    const ambient = new THREE.AmbientLight(0xffffff, 0.4)

    updateDayNight(0, scene, sun, ambient)
    const start = snapshot(scene, sun, ambient)

    updateDayNight(CYCLE_LENGTH_SECONDS / 2, scene, sun, ambient)
    const mid = snapshot(scene, sun, ambient)

    updateDayNight(CYCLE_LENGTH_SECONDS, scene, sun, ambient)
    const end = snapshot(scene, sun, ambient)

    expect(mid.sunPositionX).not.toBeCloseTo(start.sunPositionX)
    expect(mid.sunPositionX).not.toBeCloseTo(end.sunPositionX)
  })

  it('sun intensity, ambient intensity, and sky color peak at noon (t = 0.25 * cycle)', () => {
    const scene = new THREE.Scene()
    const sun = new THREE.DirectionalLight(0xffffff, 1)
    const ambient = new THREE.AmbientLight(0xffffff, 0.4)

    updateDayNight(CYCLE_LENGTH_SECONDS * 0.25, scene, sun, ambient)

    expect(sun.intensity).toBeCloseTo(1)
    expect(ambient.intensity).toBeCloseTo(0.4)
    expect((scene.background as THREE.Color).getHex()).toBe(new THREE.Color(0x87ceeb).getHex())
  })

  it('sun intensity is 0 at midnight (t = 0.75 * cycle)', () => {
    const scene = new THREE.Scene()
    const sun = new THREE.DirectionalLight(0xffffff, 1)
    const ambient = new THREE.AmbientLight(0xffffff, 0.4)

    updateDayNight(CYCLE_LENGTH_SECONDS * 0.75, scene, sun, ambient)

    expect(sun.intensity).toBeCloseTo(0)
  })
})
