import assert from 'node:assert/strict'
import test from 'node:test'
import {
  distanceMeters,
  formatSimulatedAltitude,
  getTrackerSafetyStatus,
  isSuddenGpsAltitudeDrop,
  summarizeTrackerMovement,
  trackerPointNeedsSend,
} from './trackerMetrics.js'

test('formats simulated altitude from HP 2 instead of raw GPS altitude', () => {
  assert.equal(
    formatSimulatedAltitude({ altitude: 3.4, altitude_gps: 125.8 }),
    '3.4 m · simulasi HP 2',
  )
  assert.equal(formatSimulatedAltitude({ altitude: null, altitude_gps: 125.8 }), 'Belum tersedia')
})

test('uses GPS speed and heading in meters per second', () => {
  const result = summarizeTrackerMovement({ speed: 1.4, heading: 90 }, null)

  assert.equal(result.speedMetersPerSecond, 1.4)
  assert.equal(result.direction, 'Timur (90°)')
  assert.equal(result.activity, 'Berjalan')
  assert.equal(result.speedEstimated, false)
})

test('estimates speed and direction from recent locations when sensor speed is missing', () => {
  const result = summarizeTrackerMovement(
    {
      latitude: 0.00018,
      longitude: 0,
      accuracy: 3,
      created_at: '2026-11-29T00:00:10Z',
    },
    {
      latitude: 0,
      longitude: 0,
      accuracy: 3,
      created_at: '2026-11-29T00:00:00Z',
    },
  )

  assert.ok(Math.abs(result.speedMetersPerSecond - 2) < 0.1)
  assert.equal(result.direction, 'Utara (0°)')
  assert.equal(result.speedEstimated, true)
  assert.equal(result.activity, 'Berlari')
})

test('does not estimate movement within GPS accuracy', () => {
  const result = summarizeTrackerMovement(
    {
      latitude: 0.00001,
      longitude: 0,
      accuracy: 10,
      created_at: '2026-11-29T00:00:10Z',
    },
    {
      latitude: 0,
      longitude: 0,
      accuracy: 10,
      created_at: '2026-11-29T00:00:00Z',
    },
  )

  assert.equal(result.speedMetersPerSecond, null)
  assert.equal(result.direction, null)
  assert.equal(result.movementUncertain, true)
  assert.equal(result.uncertaintyMeters, 10)
})

test('does not estimate from missing or stale location samples', () => {
  assert.equal(summarizeTrackerMovement(null, null).speedMetersPerSecond, null)
  assert.equal(
    summarizeTrackerMovement(
      { latitude: 0.001, longitude: 0, created_at: '2026-11-29T00:02:00Z' },
      { latitude: 0, longitude: 0, created_at: '2026-11-29T00:00:00Z' },
    ).speedMetersPerSecond,
    null,
  )
})

test('calculates haversine distance in meters', () => {
  assert.ok(
    Math.abs(distanceMeters({ latitude: 0, longitude: 0 }, { latitude: 0.001, longitude: 0 }) - 111.2) < 0.5,
  )
})

test('sends an altitude change even when the transmitter has not moved', () => {
  const previous = { latitude: 0, longitude: 0, altitude: 0.8, altitudeGps: 120 }
  const next = { ...previous, altitude: 4.2 }

  assert.equal(trackerPointNeedsSend(previous, next, 1000, 1100), true)
  assert.equal(trackerPointNeedsSend(previous, previous, 1000, 1100), false)
  assert.equal(trackerPointNeedsSend(previous, previous, 1000, 6000), true)
})

test('marks a cat safe only inside the home radius and at or below 3 meters', () => {
  const zone = { on: true, center: { latitude: 0, longitude: 0 }, r: 100 }

  assert.equal(
    getTrackerSafetyStatus({ latitude: 0, longitude: 0, altitude: 3 }, zone).isSafe,
    true,
  )
  assert.equal(
    getTrackerSafetyStatus({ latitude: 0, longitude: 0, altitude: 3.1 }, zone).aboveHeightLimit,
    true,
  )
  assert.equal(
    getTrackerSafetyStatus({ latitude: 0.002, longitude: 0, altitude: 2 }, zone).outsideZone,
    true,
  )
  assert.equal(
    getTrackerSafetyStatus({ latitude: 0, longitude: 0, altitude: null }, zone).isSafe,
    false,
  )
})

test('does not interpret a simulated altitude change as a fall', () => {
  assert.equal(
    isSuddenGpsAltitudeDrop(
      { altitude: 10, altitude_gps: 125 },
      { altitude: 0.8, altitude_gps: 125 },
      5000,
    ),
    false,
  )
  assert.equal(
    isSuddenGpsAltitudeDrop(
      { altitude: 2, altitude_gps: 125 },
      { altitude: 2, altitude_gps: 122 },
      5000,
    ),
    true,
  )
  assert.equal(
    isSuddenGpsAltitudeDrop({ altitude_gps: null }, { altitude_gps: 100 }, 5000),
    false,
  )
})
