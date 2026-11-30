const directions = ['Utara', 'Timur Laut', 'Timur', 'Tenggara', 'Selatan', 'Barat Daya', 'Barat', 'Barat Laut']

export function formatSimulatedAltitude(point) {
  const altitude = point?.altitude
  if (altitude == null || !Number.isFinite(Number(altitude))) return 'Belum tersedia'
  return `${Number(altitude).toFixed(1)} m · simulasi HP 2`
}

export function distanceMeters(first, second) {
  const radians = (degrees) => (degrees * Math.PI) / 180
  const latitudeDelta = radians(second.latitude - first.latitude)
  const longitudeDelta = radians(second.longitude - first.longitude)
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(first.latitude)) *
      Math.cos(radians(second.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2
  return 6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
}

export function trackerPointNeedsSend(previous, next, lastSentAt, now = Date.now()) {
  if (!previous) return true
  if (distanceMeters(previous, next) >= 3) return true
  if (previous.altitude !== next.altitude || previous.altitudeGps !== next.altitudeGps) return true
  return now - lastSentAt >= 5000
}

export function isSuddenGpsAltitudeDrop(previous, current, elapsed) {
  const previousAltitude =
    previous?.altitude_gps == null ? null : Number(previous.altitude_gps)
  const currentAltitude =
    current?.altitude_gps == null ? null : Number(current.altitude_gps)
  return (
    previousAltitude !== null &&
    currentAltitude !== null &&
    Number.isFinite(previousAltitude) &&
    Number.isFinite(currentAltitude) &&
    elapsed >= 0 &&
    elapsed <= 10000 &&
    previousAltitude - currentAltitude > 2.5
  )
}

export function getTrackerSafetyStatus(point, zone, heightLimit = 3) {
  const hasCoordinates = (sample) => {
    const latitude = Number(sample?.latitude)
    const longitude = Number(sample?.longitude)
    return (
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180
    )
  }
  const hasSafeZone = Boolean(zone?.on && hasCoordinates(zone.center))
  const zoneDistance =
    hasSafeZone && hasCoordinates(point) ? distanceMeters(point, zone.center) : null
  const radius = Number(zone?.r)
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 100
  const altitude = point?.altitude == null ? null : Number(point.altitude)
  const hasAltitude = altitude !== null && Number.isFinite(altitude)
  const safeHeightLimit = Math.min(3, Number(heightLimit) || 3)
  const outsideZone = zoneDistance !== null && zoneDistance > safeRadius
  const aboveHeightLimit = hasAltitude && altitude > safeHeightLimit

  return {
    hasSafeZone,
    hasAltitude,
    zoneDistance,
    outsideZone,
    aboveHeightLimit,
    isSafe:
      zoneDistance !== null &&
      !outsideZone &&
      hasAltitude &&
      altitude <= safeHeightLimit,
  }
}

function compassDirection(heading) {
  if (heading === null || heading === undefined || !Number.isFinite(Number(heading))) return null
  const degrees = ((Number(heading) % 360) + 360) % 360
  const direction = directions[Math.round(degrees / 45) % directions.length]
  return `${direction} (${Math.round(degrees)}°)`
}

function bearingBetween(previous, current) {
  const radians = (degrees) => (degrees * Math.PI) / 180
  const latitude1 = radians(Number(previous.latitude))
  const latitude2 = radians(Number(current.latitude))
  const longitudeDelta = radians(Number(current.longitude) - Number(previous.longitude))
  const y = Math.sin(longitudeDelta) * Math.cos(latitude2)
  const x =
    Math.cos(latitude1) * Math.sin(latitude2) -
    Math.sin(latitude1) * Math.cos(latitude2) * Math.cos(longitudeDelta)
  return compassDirection((Math.atan2(y, x) * 180 / Math.PI + 360) % 360)
}

export function summarizeTrackerMovement(point, previous) {
  const reportedSpeed = point?.speed == null ? null : Number(point.speed)
  let speedMetersPerSecond =
    Number.isFinite(reportedSpeed) && reportedSpeed >= 0 ? reportedSpeed : null
  let direction = compassDirection(point?.heading)
  let speedEstimated = false
  let movementUncertain = false
  let uncertaintyMeters = 5

  if (point && previous) {
    const elapsedSeconds =
      (Date.parse(point.created_at) - Date.parse(previous.created_at)) / 1000
    const validCoordinates = [point, previous].every(
      (sample) =>
        Number.isFinite(Number(sample.latitude)) &&
        Number.isFinite(Number(sample.longitude)) &&
        Math.abs(Number(sample.latitude)) <= 90 &&
        Math.abs(Number(sample.longitude)) <= 180,
    )
    if (validCoordinates && elapsedSeconds > 0 && elapsedSeconds <= 30) {
      const distance = distanceMeters(previous, point)
      const accuracies = [point.accuracy, previous.accuracy]
        .filter((accuracy) => accuracy !== null && accuracy !== undefined && Number.isFinite(Number(accuracy)))
        .map(Number)
      uncertaintyMeters = Math.max(
        5,
        accuracies.length
          ? accuracies.reduce((sum, accuracy) => sum + accuracy, 0) / accuracies.length
          : 0,
      )
      const movementDetected = distance > uncertaintyMeters

      if (movementDetected) {
        if (speedMetersPerSecond === null) {
          speedMetersPerSecond = distance / elapsedSeconds
          speedEstimated = true
        }
        direction ??= bearingBetween(previous, point)
      } else if (speedMetersPerSecond === null) {
        movementUncertain = true
      }
    }
  }

  const activity =
    speedMetersPerSecond === null
      ? '—'
      : speedMetersPerSecond >= 2
        ? 'Berlari'
        : speedMetersPerSecond >= 0.5
          ? 'Berjalan'
          : 'Diam'

  return {
    speedMetersPerSecond,
    direction,
    speedEstimated,
    movementUncertain,
    uncertaintyMeters,
    activity,
  }
}
