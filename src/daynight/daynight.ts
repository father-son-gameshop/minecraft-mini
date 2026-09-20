import * as THREE from 'three'

export const CYCLE_LENGTH_SECONDS = 600

const ORBIT_RADIUS = 100
const NIGHT_SKY = new THREE.Color(0x0a0a2a)
const DAY_SKY = new THREE.Color(0x87ceeb)
// ponytail: module-level reused instance, not a fresh Color per frame.
const skyColor = new THREE.Color()

export function updateDayNight(
  elapsedSeconds: number,
  scene: THREE.Scene,
  sunLight: THREE.DirectionalLight,
  ambientLight: THREE.AmbientLight,
): void {
  const angle = (elapsedSeconds / CYCLE_LENGTH_SECONDS) * 2 * Math.PI
  const sunHeight = Math.sin(angle)
  const dayFactor = (sunHeight + 1) / 2

  sunLight.position.set(ORBIT_RADIUS * Math.cos(angle), ORBIT_RADIUS * Math.sin(angle), 30)
  sunLight.intensity = Math.max(0, sunHeight)

  ambientLight.intensity = THREE.MathUtils.lerp(0.08, 0.4, dayFactor)

  scene.background = skyColor.lerpColors(NIGHT_SKY, DAY_SKY, dayFactor)
}
