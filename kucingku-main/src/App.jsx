import { useEffect, useRef } from 'react'
import { Capacitor } from '@capacitor/core'
import L from 'leaflet'
import prototypeHtml from '../KucingKu (8).html?raw'
import {
  getSession,
  deleteCommunityLikes,
  deleteCommentLikes,
  deleteSavePost,
  deleteStory,
  loadDirectMessages,
  insertStory,
  insertCommunityInteraction,
  loadAppData,
  insertCatLocation,
  loadLatestCatLocation,
  loadTodayCatLocations,
  subscribeToCatLocations,
  removeCatLocationsSubscription,
  createTrackerCredentials,
  insertTrackerLocation,
  loadTrackerHistory,
  subscribeToTrackerLocations,
  removeTrackerLocationsSubscription,
  persistAppData,
  signIn,
  signOut,
  signUp,
  sendDirectMessage,
  updateProfile,
} from './services/supabase'
import { generateGeminiText } from './services/gemini'
import 'leaflet/dist/leaflet.css'
import './App.css'

const collectionKeys = {
  cats: 'cats',
  tk: 'care_schedules',
  fd: 'nutrition_logs',
  hv: 'health_records',
  wt: 'weight_logs',
  ex: 'expenses',
  lr: 'missing_reports',
  fp: 'community_posts',
  waterLog: 'water_logs',
  ad: 'adoptions',
  applications: 'adoption_applications',
}

function localDateKey() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function buildTrackerLink(trackingId, token) {
  const url = new URL(window.location.href)
  url.search = ''
  url.hash = ''
  url.searchParams.set('tracker', trackingId)
  url.searchParams.set('token', token)
  return url.toString()
}

function parseIntegerAmount(value) {
  return Number(String(value ?? '').replace(/\D/g, '')) || 0
}

function distanceMeters(first, second) {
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

let trackerMap
let trackerMapElement
let trackerMarker
let trackerMarkerPhoto

function removeTrackerMap() {
  trackerMap?.remove()
  trackerMap = undefined
  trackerMapElement = undefined
  trackerMarker = undefined
  trackerMarkerPhoto = undefined
}

function createTrackerIcon(photo) {
  const marker = document.createElement('span')
  marker.className = 'tracker-cat-pin'
  if (photo) {
    const image = document.createElement('img')
    image.src = photo
    image.alt = 'Foto kucing yang dilacak'
    marker.append(image)
  } else {
    marker.classList.add('tracker-cat-pin-fallback')
  }
  return L.divIcon({
    className: 'tracker-cat-icon',
    html: marker,
    iconSize: [48, 48],
    iconAnchor: [24, 24],
  })
}

function syncTrackerMap(point, catPhoto) {
  const element = document.querySelector('#tracker-live-map')
  if (!element || !point) {
    removeTrackerMap()
    return
  }
  const coordinates = [Number(point.latitude), Number(point.longitude)]
  if (!coordinates.every(Number.isFinite)) {
    removeTrackerMap()
    return
  }
  if (trackerMap && trackerMapElement === element) {
    if (trackerMarkerPhoto !== catPhoto) {
      trackerMarker.setIcon(createTrackerIcon(catPhoto))
      trackerMarkerPhoto = catPhoto
    }
    const currentCoordinates = trackerMarker.getLatLng()
    if (currentCoordinates.lat !== coordinates[0] || currentCoordinates.lng !== coordinates[1]) {
      trackerMarker.setLatLng(coordinates)
      const center = trackerMap.getCenter()
      if (
        distanceMeters(
          { latitude: center.lat, longitude: center.lng },
          { latitude: coordinates[0], longitude: coordinates[1] },
        ) > 100
      ) {
        trackerMap.panTo(coordinates, { animate: false })
      }
    }
    trackerMap.invalidateSize({ pan: false })
    return
  }
  removeTrackerMap()
  trackerMapElement = element
  trackerMap = L.map(element, {
    zoomControl: true,
    attributionControl: true,
    fadeAnimation: false,
    zoomAnimation: false,
    markerZoomAnimation: false,
  }).setView(coordinates, 16, { animate: false })
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(trackerMap)
  trackerMarkerPhoto = catPhoto
  trackerMarker = L.marker(coordinates, {
    icon: createTrackerIcon(catPhoto),
    keyboard: false,
  }).addTo(trackerMap)
}

function installLegacyApp(root) {
  if (window.__kkLegacyScriptLoaded) {
    window.location.reload()
    return () => {}
  }

  const parsed = new DOMParser().parseFromString(prototypeHtml, 'text/html')
  const addedStyles = []
  const addedLinks = []
  const addedScripts = []

  parsed.querySelectorAll('link[rel="preconnect"], link[rel="stylesheet"]').forEach((link) => {
    const copy = document.createElement('link')
    for (const attr of link.attributes) copy.setAttribute(attr.name, attr.value)
    document.head.appendChild(copy)
    addedLinks.push(copy)
  })
  parsed.querySelectorAll('style').forEach((style) => {
    const copy = document.createElement('style')
    copy.textContent = style.textContent
    document.head.appendChild(copy)
    addedStyles.push(copy)
  })

  root.innerHTML = [...parsed.body.childNodes]
    .filter((node) => !(node.nodeType === Node.ELEMENT_NODE && node.tagName === 'SCRIPT'))
    .map((node) => node.outerHTML ?? node.textContent)
    .join('')

  const originalScript = parsed.querySelector('script')?.textContent
  if (!originalScript) throw new Error('Skrip prototipe tidak ditemukan.')
  const startup = /R\(\);\['Menyiapkan data kucing…'[\s\S]*?setTimeout\(\(\)=>\{\$\('#ld'\)\.className='ov off';onb\(\)\},6300\);/
  if (!startup.test(originalScript)) throw new Error('Titik inisialisasi prototipe tidak ditemukan.')

  window.__kkToday = localDateKey
  const script = document.createElement('script')
  script.textContent = originalScript
    .replace(startup, 'window.__kkState=S;window.__kkLegacyReady();')
    .replaceAll('(e[3]||0)===S.cur', "(e[3]||0)===S.cur&&(!e[4]||e[4]===window.__kkToday())")
    .replaceAll("S.cur=0;auth(0)", 'signOutKucingKu()')
  document.body.appendChild(script)
  addedScripts.push(script)
  window.__kkLegacyScriptLoaded = true

  return () => {
    window.__kkCleanupSocial?.()
    delete window.__kkCleanupSocial
    addedScripts.forEach((element) => element.remove())
    addedStyles.forEach((element) => element.remove())
    addedLinks.forEach((element) => element.remove())
    root.replaceChildren()
  }
}

function emptyLegacyData(state) {
  state.cats = []
  state.cur = 0
  state.tk = []
  state.fd = []
  state.waterLog = []
  state.waterLog = []
  state.hv = []
  state.wt = []
  state.ex = []
  state.lr = []
  state.fp = []
  state.stories = []
  state.replyTarget = null
  state.dmPartner = null
  state.dmMessages = []
  state.dmSending = false
  state.interactions = []
  state.ad = []
  state.ap = []
  state.applications = []
  state.cl = []
  state.clSearch = ''
  state.clinics = []
  state.clinicCenter = null
  state.clinicLocationSource = ''
  state.clinicLocating = false
  state.clinicLoading = false
  state.clinicsLoaded = false
  state.clinicError = ''
  state.clinicErrorStage = ''
  state.clinicQuery = ''
  state.bud = 0
  state.zone = { r: 150, on: 0, center: null }
  state.gpsPosition = null
  state.gpsDistance = 0
  state.gpsError = ''
  state.collarTrackingCatId = null
  state.collarError = ''
  state.trackedPosition = null
  state.trackedHistory = []
  state.wmap = {}
  state.idn = 0
  state.name = ''
  state.email = ''
  state.phone = ''
  state.pph = null
  state.st = [0, 0]
  state.dk = 0
  state.out = 0
}

function App() {
  const mountRef = useRef(null)

  useEffect(() => {
    if (Capacitor.isNativePlatform()) document.body.classList.add('native-app')
    let activeUser = null
    let isReady = false
    let saveTimer
    let saveChain = Promise.resolve()
    let cleanup = () => {}

    const showError = (error) => {
      const message = error instanceof Error ? error.message : 'Terjadi kesalahan yang tidak diketahui.'
      if (typeof window.toast === 'function') window.toast(message)
      else console.error(message)
    }

    const saveState = (state) => {
      if (!activeUser || !isReady) return
      window.clearTimeout(saveTimer)
      saveTimer = window.setTimeout(() => {
        const userId = activeUser.id
        const snapshot = Object.fromEntries(
          Object.entries(collectionKeys).map(([key]) => [key, state[key] ?? []]),
        )
        snapshot.ex = snapshot.ex.map((expense) =>
          Array.isArray(expense)
            ? [...expense.slice(0, 2), parseIntegerAmount(expense[2]), ...expense.slice(3)]
            : expense,
        )
        snapshot.preferences = {
          budget: parseIntegerAmount(state.bud),
          waterMap: state.wmap ?? {},
          fullName: state.name ?? '',
          phone: state.phone ?? '',
          profilePhoto: state.pph ?? null,
          waterDate: state.waterDate ?? '',
          taskDate: state.taskDate ?? '',
          darkMode: state.dk ?? 0,
          settings: state.st ?? [],
          trackerCode: state.trackerCode ?? '',
          trackerToken: state.trackerToken ?? '',
          trackerLink: state.trackerLink ?? '',
          zone: state.zone
            ? {
                r: state.zone.r,
                on: state.zone.on,
                centerLat: state.zone.center?.latitude ?? null,
                centerLng: state.zone.center?.longitude ?? null,
              }
            : { r: 150, on: 0, centerLat: null, centerLng: null },
        }
        saveChain = saveChain
          .then(() => persistAppData(userId, snapshot))
          .catch(showError)
      }, 350)
    }

    window.__kkLegacyReady = async () => {
      const state = window.__kkState
      window.__kkDistanceMeters = distanceMeters
      emptyLegacyData(state)
      state.replyTarget = null
      window.__kkUser = null

      const trackerParams = new URLSearchParams(window.location.search)
      const trackerCode = trackerParams.get('tracker')
      const trackerToken = trackerParams.get('token')
      if (trackerCode && trackerToken) {
        const overlay = document.createElement('div')
        overlay.style.cssText =
          'position:fixed;inset:0;z-index:9999;background:#fff;padding:24px;font-family:sans-serif;text-align:center'
        overlay.innerHTML =
          '<h2>Pelacak Kucing Aktif</h2><p id="tracker-status">Menunggu izin lokasi…</p>' +
          '<button id="tracker-start" style="padding:12px 18px;border:0;border-radius:10px;background:#ff6b81;color:#fff">Mulai Kirim Lokasi</button>'
        document.body.append(overlay)

        let trackerWatchId
        let trackerSendInterval
        let trackerSendInFlight = false
        let lastTrackerPoint = null
        const status = overlay.querySelector('#tracker-status')
        const sendTrackerPoint = async (position) => {
          if (trackerSendInFlight) return
          const point = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            altitude: position.coords.altitude ?? 0,
            accuracy: position.coords.accuracy ?? 0,
          }
          if (lastTrackerPoint && Date.now() - lastTrackerPoint.sentAt < 3000) return
          trackerSendInFlight = true
          try {
            await insertTrackerLocation(trackerCode, trackerToken, point)
            lastTrackerPoint = { ...point, sentAt: Date.now() }
            status.textContent =
              `Lokasi terkirim: ${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`
          } catch (error) {
            status.textContent =
              error instanceof Error ? `Gagal mengirim lokasi: ${error.message}` : 'Gagal mengirim lokasi.'
          } finally {
            trackerSendInFlight = false
          }
        }
        const startTracker = () => {
          if (
            !window.isSecureContext &&
            !['localhost', '127.0.0.1'].includes(window.location.hostname)
          ) {
            status.textContent = 'GPS memerlukan alamat HTTPS. Buka tautan dari versi HTTPS aplikasi.'
            return
          }
          if (!navigator.geolocation) {
            status.textContent = 'Browser ini tidak mendukung GPS.'
            return
          }
          trackerWatchId ??= navigator.geolocation.watchPosition(
            sendTrackerPoint,
            (error) =>
              (status.textContent =
                error.code === 1
                  ? 'Izin lokasi ditolak. Aktifkan izin lokasi browser.'
                  : 'Lokasi belum tersedia. Periksa GPS perangkat.'),
            { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
          )
          if (trackerSendInterval === undefined) {
            trackerSendInterval = window.setInterval(() => {
                  navigator.geolocation.getCurrentPosition(
                    sendTrackerPoint,
                    (error) =>
                      (status.textContent =
                        error.code === 1
                          ? 'Izin lokasi ditolak. Aktifkan izin lokasi browser.'
                          : 'GPS belum memberi lokasi. Periksa sinyal GPS perangkat.'),
                    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
                  )
            }, 3000)
          }
          overlay.querySelector('#tracker-start').textContent = 'Lokasi Sedang Dikirim'
        }
        overlay.querySelector('#tracker-start').addEventListener('click', startTracker)
        window.addEventListener('pagehide', () => {
          if (trackerWatchId !== undefined) navigator.geolocation.clearWatch(trackerWatchId)
          window.clearInterval(trackerSendInterval)
        }, { once: true })
      }
      const socialRoot = document.createElement('div')
      socialRoot.id = 'kk-social-screen'
      socialRoot.hidden = true
      document.querySelector('#ph').append(socialRoot)
      let dmPollTimer
      let storyTimer
      let geoWatchId
      let lastGpsPositionAt = 0
      let lastOutsideZone = null
      let locationPermissionDenied = false
      let collarInterval
      let collarLastSentAt = 0
      let collarLastSentPoint = null
      let collarSendInFlight = false
      let trackerHistoryInterval
      let trackerRealtimeChannel
      let trackerRealtimeKey = ''
      let trackerChannel
      let trackerKey = ''
      let trackerLoadVersion = 0
      let trackerHistoryKey = ''
      const locationOptions = { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
      const stopLocationWatch = () => {
        if (geoWatchId !== undefined && navigator.geolocation) {
          navigator.geolocation.clearWatch(geoWatchId)
          geoWatchId = undefined
        }
      }
      const showLocationError = (error) => {
        if (error.code === 1) {
          state.gpsError = 'Izin lokasi ditolak. Aktifkan izin lokasi untuk memakai GPS.'
          locationPermissionDenied = true
          stopLocationWatch()
        } else {
          state.gpsError =
            error.code === 3
              ? 'Waktu mendapatkan lokasi habis. Periksa GPS lalu coba lagi.'
              : 'Lokasi belum tersedia. Periksa sinyal GPS lalu coba lagi.'
        }
        if (clinicViewActive && state.clinicLocationSource !== 'manual') {
          state.clinicLocating = false
          state.clinicLoading = false
          state.clinicErrorStage = 'geolocation'
          state.clinicError = state.gpsError
        }
        const errorElement = document.querySelector('#gps-error')
        if (errorElement) {
          errorElement.textContent = state.gpsError
          errorElement.hidden = !state.gpsError
        }
        if (
          isReady &&
          (state.tab === 2 || (state.tab === 3 && state.sub[1] === 2))
        ) window.R()
      }
      const readBatteryPercent = async () => {
        if (typeof navigator.getBattery !== 'function') return 100
        try {
          const battery = await navigator.getBattery()
          return Math.round(battery.level * 100)
        } catch {
          return 100
        }
      }
      const sendCollarLocation = async (point) => {
        const catId = state.collarTrackingCatId
        if (!catId || !activeUser || !isReady || collarSendInFlight) return
        const now = Date.now()
        const moved = collarLastSentPoint
          ? distanceMeters(collarLastSentPoint, point) > 10
          : true
        if (!moved && now - collarLastSentAt < 10000) return
        collarLastSentAt = now
        collarLastSentPoint = { latitude: point.latitude, longitude: point.longitude }
        collarSendInFlight = true
        try {
          const batteryPercent = await readBatteryPercent()
          if (state.collarTrackingCatId !== catId) return
          await insertCatLocation(activeUser.id, catId, {
            ...point,
            batteryPercent,
          })
          state.collarError = ''
        } catch (error) {
          state.collarError = error instanceof Error ? error.message : 'Lokasi tidak dapat dikirim.'
          showError(error)
        } finally {
          collarSendInFlight = false
        }
      }
      const syncCollarInterval = () => {
        const selectedCat = state.cats[state.cur]
        if (state.collarTrackingCatId && selectedCat?.trackingId !== state.collarTrackingCatId) {
          state.collarTrackingCatId = null
          state.collarError = ''
        }
        if (!activeUser || !isReady || !state.collarTrackingCatId) {
          window.clearInterval(collarInterval)
          collarInterval = undefined
          return
        }
        if (collarInterval === undefined) {
          collarInterval = window.setInterval(() => {
            if (state.gpsPosition) void sendCollarLocation(state.gpsPosition)
          }, 10000)
        }
      }
      const trackerDayRange = () => {
        const start = new Date()
        start.setHours(0, 0, 0, 0)
        const end = new Date(start)
        end.setDate(end.getDate() + 1)
        return { start: start.toISOString(), end: end.toISOString() }
      }
      const stopTrackerRealtime = () => {
        const channel = trackerRealtimeChannel
        trackerRealtimeChannel = undefined
        trackerRealtimeKey = ''
        if (channel) void removeTrackerLocationsSubscription(channel).catch(showError)
      }
      const syncTrackingData = () => {
        const cat = state.cats[state.cur]
        const shouldTrack =
          activeUser &&
          isReady &&
          state.tab === 2 &&
          (state.sub[2] === 0 || state.sub[2] === 1) &&
          cat?.trackingId
        if (!shouldTrack) {
          window.clearInterval(trackerHistoryInterval)
          trackerHistoryInterval = undefined
          stopTrackerRealtime()
          if (trackerChannel) {
            const channel = trackerChannel
            trackerChannel = undefined
            trackerKey = ''
            trackerHistoryKey = ''
            trackerLoadVersion += 1
            void removeCatLocationsSubscription(channel).catch(showError)
          }
          return
        }
        const key = `${activeUser.id}:${cat.trackingId}`
        if (state.trackerCode !== cat.trackingId || !state.trackerToken) {
          window.clearInterval(trackerHistoryInterval)
          trackerHistoryInterval = undefined
          stopTrackerRealtime()
        }
        if (state.trackerCode === cat.trackingId && state.trackerToken) {
          if (trackerRealtimeKey !== key) {
            stopTrackerRealtime()
            trackerRealtimeKey = key
            const trackerCode = state.trackerCode
            const trackerToken = state.trackerToken
            const receiveTrackerRow = (row) => {
              if (trackerRealtimeKey !== key || row.tracker_code !== trackerCode) return
              const point = {
                id: row.id,
                cat_id: row.tracker_code,
                latitude: row.latitude,
                longitude: row.longitude,
                accuracy: row.accuracy,
                battery_percent: 100,
                created_at: row.created_at,
              }
              if (
                !state.trackedPosition ||
                Date.parse(point.created_at) >= Date.parse(state.trackedPosition.created_at)
              ) {
                state.trackedPosition = point
              }
              state.trackedHistory = [
                point,
                ...state.trackedHistory.filter((item) => item.id !== point.id),
              ].slice(0, 100)
              state.trackerStatus = `Realtime · lokasi diterima ${new Date(point.created_at).toLocaleTimeString('id-ID')}.`
              window.R()
            }
            const loadTrackerData = () => {
              void loadTrackerHistory(trackerCode, trackerToken, 100)
                .then((rows) => {
                  if (trackerRealtimeKey !== key) return
                  if (!rows.length) {
                    const status = 'Belum ada lokasi diterima dari HP pelacak.'
                    if (state.trackerStatus !== status) {
                      state.trackerStatus = status
                      window.R()
                    }
                    return
                  }
                  const points = rows.map((row) => ({
                    id: row.id,
                    cat_id: row.tracker_code,
                    latitude: row.latitude,
                    longitude: row.longitude,
                    accuracy: row.accuracy,
                    battery_percent: 100,
                    created_at: row.created_at,
                  }))
                  if (state.trackedPosition?.id === points[0].id) return
                  if (
                    !state.trackedPosition ||
                    Date.parse(points[0].created_at) >= Date.parse(state.trackedPosition.created_at)
                  ) {
                    state.trackedPosition = points[0]
                  }
                  state.trackedHistory = points
                  state.trackerStatus = `Lokasi diterima ${new Date(points[0].created_at).toLocaleTimeString('id-ID')}.`
                  window.R()
                })
                .catch((error) => {
                  if (trackerRealtimeKey !== key) return
                  const status =
                    error instanceof Error ? `Gagal membaca lokasi: ${error.message}` : 'Gagal membaca lokasi pelacak.'
                  if (state.trackerStatus !== status) {
                    state.trackerStatus = status
                    showError(error)
                    window.R()
                  }
                })
            }
            loadTrackerData()
            trackerHistoryInterval = window.setInterval(loadTrackerData, 3000)
            void subscribeToTrackerLocations(
              trackerCode,
              receiveTrackerRow,
              (status, error) => {
                if (trackerRealtimeKey !== key) return
                if (status === 'SUBSCRIBED') {
                  window.clearInterval(trackerHistoryInterval)
                  trackerHistoryInterval = undefined
                  state.trackerStatus = state.trackedPosition
                    ? `Realtime aktif · lokasi terakhir ${new Date(state.trackedPosition.created_at).toLocaleTimeString('id-ID')}.`
                    : 'Realtime aktif · menunggu lokasi dari HP pelacak.'
                  window.R()
                } else if (
                  status === 'CHANNEL_ERROR' ||
                  status === 'TIMED_OUT' ||
                  status === 'CLOSED'
                ) {
                  if (trackerHistoryInterval === undefined) {
                    loadTrackerData()
                    trackerHistoryInterval = window.setInterval(loadTrackerData, 3000)
                  }
                  const detail =
                    error instanceof Error
                      ? error.message
                      : `Koneksi realtime ${status.toLocaleLowerCase('id-ID')}.`
                  const message = `${detail} Periksa migrasi tracker_realtime di Supabase.`
                  if (state.trackerStatus !== message) {
                    state.trackerStatus = message
                    showError(error instanceof Error ? error : new Error(message))
                    window.R()
                  }
                }
              },
            )
              .then((channel) => {
                if (trackerRealtimeKey !== key) {
                  void removeTrackerLocationsSubscription(channel).catch(showError)
                  return
                }
                trackerRealtimeChannel = channel
              })
              .catch((error) => {
                if (trackerRealtimeKey !== key) return
                if (trackerHistoryInterval === undefined) {
                  loadTrackerData()
                  trackerHistoryInterval = window.setInterval(loadTrackerData, 3000)
                }
                const message =
                  error instanceof Error ? error.message : 'Koneksi realtime lokasi gagal.'
                state.trackerStatus = message
                showError(error instanceof Error ? error : new Error(message))
                window.R()
              })
          }
        }
        if (trackerKey !== key) {
          if (trackerChannel) void removeCatLocationsSubscription(trackerChannel).catch(showError)
          trackerKey = key
          trackerHistoryKey = ''
          state.trackedPosition = null
          state.trackedHistory = []
          const version = ++trackerLoadVersion
          trackerChannel = subscribeToCatLocations(
            activeUser.id,
            (row) => {
              if (row.cat_id !== cat.trackingId || trackerKey !== key) return
              if (
                !state.trackedPosition ||
                Date.parse(row.created_at) >= Date.parse(state.trackedPosition.created_at)
              ) {
                state.trackedPosition = row
              }
              if (state.sub[2] === 1) {
                const { start, end } = trackerDayRange()
                if (row.created_at >= start && row.created_at < end) {
                  state.trackedHistory = [
                    row,
                    ...state.trackedHistory.filter((item) => item.id !== row.id),
                  ]
                }
              }
              window.R()
            },
            (status, error) => {
              if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                showError(
                  error instanceof Error
                    ? error
                    : new Error(`Realtime lokasi ${status.toLocaleLowerCase('id-ID')}.`),
                )
              }
            },
          )
          void loadLatestCatLocation(activeUser.id, cat.trackingId)
            .then((row) => {
              if (version !== trackerLoadVersion || trackerKey !== key || !row) return
              if (
                !state.trackedPosition ||
                Date.parse(row.created_at) > Date.parse(state.trackedPosition.created_at)
              ) {
                state.trackedPosition = row
                window.R()
              }
            })
            .catch(showError)
        }
        if (state.sub[2] === 1 && trackerHistoryKey !== key) {
          const version = trackerLoadVersion
          const { start, end } = trackerDayRange()
          trackerHistoryKey = key
          void loadTodayCatLocations(activeUser.id, cat.trackingId, start, end)
            .then((rows) => {
              if (version !== trackerLoadVersion || trackerKey !== key) return
              const byId = new Map(
                [...state.trackedHistory, ...rows].map((row) => [row.id, row]),
              )
              state.trackedHistory = [...byId.values()].sort(
                (first, second) => Date.parse(second.created_at) - Date.parse(first.created_at),
              )
              window.R()
            })
            .catch((error) => {
              trackerHistoryKey = ''
              showError(error)
            })
        }
      }
      const updateLocation = (position) => {
        const point = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
        }
        state.gpsPosition = point
        lastGpsPositionAt = Date.now()
        state.gpsError = ''
        if (!state.zone.center) {
          state.zone.center = { latitude: point.latitude, longitude: point.longitude }
        }
        state.gpsDistance = distanceMeters(state.zone.center, point)
        if (state.collarTrackingCatId) void sendCollarLocation(point)
        const clinicChanged = updateClinicFromGps(point)
        const outside = state.gpsDistance > (Number(state.zone.r) || 150)
        if (state.zone.on && outside && lastOutsideZone === false) {
          window.toast(`Perangkat berada di luar zona aman (${Math.round(state.gpsDistance)} m).`)
        }
        lastOutsideZone = outside
        if (isReady && (state.tab === 2 || clinicChanged)) window.R()
      }
      const requestLocation = () => {
        if (!navigator.geolocation) {
          state.gpsError = 'Geolokasi tidak didukung perangkat atau browser ini.'
          if (clinicViewActive && state.clinicLocationSource !== 'manual') {
            state.clinicLocating = false
            state.clinicErrorStage = 'geolocation'
            state.clinicError =
              'GPS tidak didukung perangkat ini. Izinkan akses lokasi atau cari nama kota/daerah secara manual.'
          }
          const errorElement = document.querySelector('#gps-error')
          if (errorElement) {
            errorElement.textContent = state.gpsError
            errorElement.hidden = false
          }
          return
        }
        locationPermissionDenied = false
        state.gpsError = ''
        const errorElement = document.querySelector('#gps-error')
        if (errorElement) errorElement.hidden = true
        navigator.geolocation.getCurrentPosition(updateLocation, showLocationError, locationOptions)
        if (geoWatchId === undefined) {
          geoWatchId = navigator.geolocation.watchPosition(updateLocation, showLocationError, locationOptions)
        }
      }
      const syncLocationWatch = () => {
        const shouldWatch = activeUser && isReady
        if (!shouldWatch) {
          stopLocationWatch()
          state.gpsPosition = null
          state.gpsDistance = 0
          lastOutsideZone = null
          return
        }
        if (!navigator.geolocation) {
          state.gpsError = 'Geolokasi tidak didukung perangkat atau browser ini.'
          state.clinicErrorStage = 'geolocation'
          state.clinicError =
            'GPS tidak didukung perangkat ini. Izinkan akses lokasi atau cari nama kota/daerah secara manual.'
          state.clinicLocating = false
          const errorElement = document.querySelector('#gps-error')
          if (errorElement) {
            errorElement.textContent = state.gpsError
            errorElement.hidden = false
          }
          clinicStatus(state.clinicError)
          return
        }
        if (locationPermissionDenied) return
        if (geoWatchId !== undefined) return
        state.gpsError = ''
        geoWatchId = navigator.geolocation.watchPosition(updateLocation, showLocationError, locationOptions)
      }
      const handleLocationVisibility = () => {
        if (document.visibilityState !== 'visible' || !activeUser || !isReady) return
        if (locationPermissionDenied) {
          locationPermissionDenied = false
          syncLocationWatch()
        }
      }
      document.addEventListener('visibilitychange', handleLocationVisibility)
      let clinicRequestId = 0
      let clinicRequestController
      let clinicViewActive = false
      let clinicPlaces = []
      let clinicCache = null
      let lastClinicFetchCenter = null
      let lastClinicFetchSource = ''
      const cancelClinicRequest = () => {
        const wasLoading = Boolean(clinicRequestController)
        clinicRequestId += 1
        clinicRequestController?.abort()
        clinicRequestController = undefined
        if (wasLoading) {
          lastClinicFetchCenter = null
          lastClinicFetchSource = ''
        }
        state.clinicLoading = false
        state.clinicLocating = false
      }
      const clinicStatus = (message) => {
        const element = document.querySelector('#clinic-status')
        if (!element) return
        element.textContent = message
        element.hidden = !message
        element.className = message ? 'empty' : ''
      }
      const readServiceJson = async (response, serviceName) => {
        try {
          return await response.json()
        } catch {
          throw new Error(`${serviceName} tidak mengembalikan data JSON yang valid.`)
        }
      }
      const geocodeClinicQuery = async (query, signal) => {
        const fetchWithTimeout = async (url, options, timeoutMessage) => {
          const controller = new AbortController()
          const abortRequest = () => controller.abort()
          signal.addEventListener('abort', abortRequest, { once: true })
          const timeout = window.setTimeout(abortRequest, 10000)
          try {
            return await fetch(url, { ...options, signal: controller.signal })
          } catch (error) {
            if (signal.aborted) throw error
            if (controller.signal.aborted) throw new Error(timeoutMessage)
            throw error
          } finally {
            window.clearTimeout(timeout)
            signal.removeEventListener('abort', abortRequest)
          }
        }
        let primaryError
        try {
          const url = new URL('https://nominatim.openstreetmap.org/search')
          url.searchParams.set('format', 'json')
          url.searchParams.set('limit', '1')
          url.searchParams.set('q', query)
          const response = await fetchWithTimeout(
            url,
            { headers: { 'Accept-Language': 'id' } },
            'Waktu pencarian Nominatim habis.',
          )
          if (!response.ok) {
            throw new Error(`Nominatim merespons HTTP ${response.status}.`)
          }
          const results = await readServiceJson(response, 'Nominatim OpenStreetMap')
          const result = results[0]
          if (result && Number.isFinite(Number(result.lat)) && Number.isFinite(Number(result.lon))) {
            return { latitude: Number(result.lat), longitude: Number(result.lon) }
          }
          primaryError = new Error('Lokasi tidak ditemukan di Nominatim.')
        } catch (error) {
          if (signal.aborted || error.name === 'AbortError') throw error
          primaryError = error
        }

        try {
          const url = new URL('https://photon.komoot.io/api/')
          url.searchParams.set('q', query)
          url.searchParams.set('limit', '1')
          const response = await fetchWithTimeout(url, {}, 'Waktu pencarian Photon habis.')
          if (!response.ok) throw new Error(`Photon merespons HTTP ${response.status}.`)
          const data = await readServiceJson(response, 'Photon')
          const coordinates = data.features?.[0]?.geometry?.coordinates
          const longitude = Number(coordinates?.[0])
          const latitude = Number(coordinates?.[1])
          if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
            return { latitude, longitude }
          }
          throw new Error('Lokasi tidak ditemukan di Photon.')
        } catch (error) {
          if (signal.aborted || error.name === 'AbortError') throw error
          throw new Error(
            `Kota/alamat tidak ditemukan. Nominatim: ${primaryError instanceof Error ? primaryError.message : 'gagal'}. Photon: ${error instanceof Error ? error.message : 'gagal'}.`,
          )
        }
      }
      const parseClinicPlace = (element, center) => {
        const tags = element.tags ?? {}
        const latitude = element.lat ?? element.center?.lat
        const longitude = element.lon ?? element.center?.lon
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
        const emergency =
          tags.emergency === 'yes' ||
          tags['emergency:veterinary'] === 'yes' ||
          /emergency|darurat|24\s*jam|igd|siaga/i.test(tags.name ?? '')
        let category
        if (tags.amenity === 'veterinary') category = emergency ? 'Darurat' : 'Klinik'
        else if (tags.shop === 'pet') category = 'Pet shop'
        else if (tags.shop === 'pet_grooming') category = 'Grooming'
        else return null
        const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ')
        const locality = [tags['addr:suburb'], tags['addr:city'], tags['addr:state']].filter(Boolean).join(', ')
        const address =
          tags['addr:full'] ||
          [street, locality].filter(Boolean).join(', ') ||
          tags['addr:place'] ||
          tags['addr:street'] ||
          'Alamat tidak dicantumkan di OpenStreetMap'
        const distanceKm = distanceMeters(center, { latitude, longitude }) / 1000
        if (distanceKm > 10) return null
        return {
          id: `${element.type}/${element.id}`,
          category,
          name: tags.name || `Tempat ${category.toLocaleLowerCase('id-ID')}`,
          address,
          phone: tags['contact:phone'] || tags.phone || tags['contact:mobile'] || '',
          latitude,
          longitude,
          distanceKm,
        }
      }
      const sortClinicsFrom = (center) => {
        state.clinics = clinicPlaces
          .map((place) => ({
            ...place,
            distanceKm: distanceMeters(center, place) / 1000,
          }))
          .filter((place) => place.distanceKm <= 10)
          .sort((first, second) => first.distanceKm - second.distanceKm)
      }
      const clinicCacheDuration = 15 * 60 * 1000
      const restoreClinicCache = (center, source) => {
        if (!clinicCache || Date.now() - clinicCache.timestamp >= clinicCacheDuration) {
          clinicCache = null
          return false
        }
        if (distanceMeters(center, clinicCache.center) >= 300) return false
        clinicPlaces = clinicCache.places
        state.clinicCenter = center
        sortClinicsFrom(center)
        state.clinicsLoaded = true
        state.clinicLoading = false
        state.clinicError = ''
        state.clinicErrorStage = ''
        lastClinicFetchCenter = center
        lastClinicFetchSource = source
        return true
      }
      const saveClinicCache = (center, places) => {
        clinicCache = {
          center: { latitude: center.latitude, longitude: center.longitude },
          timestamp: Date.now(),
          places,
        }
      }
      const updateClinicFromGps = (point) => {
        if (!activeUser || !isReady || state.clinicLocationSource === 'manual') return false
        const center = { latitude: point.latitude, longitude: point.longitude }
        state.clinicLocationSource = 'gps'
        state.clinicCenter = center
        sortClinicsFrom(center)
        const shouldFetch =
          clinicViewActive &&
          (!lastClinicFetchCenter ||
            lastClinicFetchSource !== 'gps' ||
            distanceMeters(lastClinicFetchCenter, center) > 300)
        if (shouldFetch && !state.clinicLoading) {
          void loadClinicsAt(center, 'gps')
          return false
        }
        return clinicViewActive && state.clinicsLoaded
      }
      const fetchOverpass = async (query, signal) => {
        const endpoints = [
          'https://overpass-api.de/api/interpreter',
          'https://overpass.kumi.systems/api/interpreter',
          'https://overpass.private.coffee/api/interpreter',
        ]
        let lastError
        for (const endpoint of endpoints) {
          if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
          const requestController = new AbortController()
          const abortRequest = () => requestController.abort()
          signal.addEventListener('abort', abortRequest, { once: true })
          const timeout = window.setTimeout(abortRequest, 16000)
          try {
            const response = await fetch(endpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
              body: `data=${encodeURIComponent(query)}`,
              signal: requestController.signal,
            })
            if (!response.ok) throw new Error(`Layanan OpenStreetMap merespons HTTP ${response.status}.`)
            const data = await readServiceJson(response, 'Overpass OpenStreetMap')
            if (!Array.isArray(data.elements)) {
              throw new Error('Respons OpenStreetMap tidak berisi daftar tempat.')
            }
            return data
          } catch (error) {
            if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
            lastError =
              requestController.signal.aborted
                ? new Error('Waktu permintaan Overpass habis.')
                : error
          } finally {
            window.clearTimeout(timeout)
            signal.removeEventListener('abort', abortRequest)
          }
        }
        throw lastError instanceof Error
          ? lastError
          : new Error('Layanan OpenStreetMap tidak dapat dihubungi.')
      }
      const clinicBoundingBox = (center) => {
        const latitudeDelta = 10000 / 111320
        const longitudeDelta =
          10000 / (111320 * Math.max(Math.abs(Math.cos((center.latitude * Math.PI) / 180)), 0.01))
        return [
          Math.max(-90, center.latitude - latitudeDelta),
          Math.max(-180, center.longitude - longitudeDelta),
          Math.min(90, center.latitude + latitudeDelta),
          Math.min(180, center.longitude + longitudeDelta),
        ]
          .map((coordinate) => coordinate.toFixed(6))
          .join(',')
      }
      const clinicOverpassQuery = (center) => {
        const bounds = clinicBoundingBox(center)
        const selectors = [
          'node["amenity"="veterinary"]',
          'way["amenity"="veterinary"]',
          'node["shop"="pet"]',
          'way["shop"="pet"]',
          'node["shop"="pet_grooming"]',
          'way["shop"="pet_grooming"]',
        ]
        return `[out:json][timeout:15];(${selectors.map((selector) => `${selector}(${bounds});`).join('')});out center 60;`
      }
      const parsePhotonPlaces = (features, searchedCategory, center) => {
        const places = []
        for (const feature of features) {
          const coordinates = feature.geometry?.coordinates
          const longitude = Number(coordinates?.[0])
          const latitude = Number(coordinates?.[1])
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue
          const properties = feature.properties ?? {}
          const name = properties.name || `Tempat ${searchedCategory.toLocaleLowerCase('id-ID')}`
          const emergency =
            searchedCategory === 'Klinik' &&
            (properties.emergency === 'yes' || /emergency|darurat|24\s*jam|igd|siaga/i.test(name))
          const category = emergency ? 'Darurat' : searchedCategory
          const distanceKm = distanceMeters(center, { latitude, longitude }) / 1000
          if (distanceKm > 10) continue
          const address = [
            [properties.housenumber, properties.street].filter(Boolean).join(' '),
            properties.district,
            properties.city,
            properties.state,
            properties.postcode,
          ]
            .filter(Boolean)
            .join(', ')
          const osmId = properties.osm_id
            ? `${properties.osm_type ?? 'osm'}/${properties.osm_id}`
            : `${name.toLocaleLowerCase('id-ID')}/${latitude.toFixed(4)}/${longitude.toFixed(4)}`
          places.push({
            id: `photon/${osmId}`,
            category,
            name,
            address: address || properties.name || 'Alamat tidak dicantumkan',
            phone: properties.phone || properties['contact:phone'] || '',
            latitude,
            longitude,
            distanceKm,
          })
        }
        return places
      }
      const fetchPhotonPlaces = async (center, signal) => {
        const searches = [
          { query: 'klinik hewan', category: 'Klinik' },
          { query: 'pet shop', category: 'Pet shop' },
          { query: 'grooming', category: 'Grooming' },
        ]
        const results = await Promise.allSettled(
          searches.map(async ({ query, category }) => {
            const requestController = new AbortController()
            const abortRequest = () => requestController.abort()
            signal.addEventListener('abort', abortRequest, { once: true })
            const timeout = window.setTimeout(abortRequest, 10000)
            try {
              const url = new URL('https://photon.komoot.io/api/')
              url.searchParams.set('q', query)
              url.searchParams.set('lat', String(center.latitude))
              url.searchParams.set('lon', String(center.longitude))
              url.searchParams.set('limit', '40')
              const response = await fetch(url, { signal: requestController.signal })
              if (!response.ok) throw new Error(`Photon merespons HTTP ${response.status}.`)
              const data = await readServiceJson(response, 'Photon')
              return parsePhotonPlaces(data.features ?? [], category, center)
            } catch (error) {
              if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
              if (requestController.signal.aborted) {
                throw new Error('Waktu permintaan Photon habis.')
              }
              throw error
            } finally {
              window.clearTimeout(timeout)
              signal.removeEventListener('abort', abortRequest)
            }
          }),
        )
        if (signal.aborted) throw new DOMException('Permintaan dibatalkan.', 'AbortError')
        const successfulResults = results.filter((result) => result.status === 'fulfilled')
        if (!successfulResults.length) {
          const failure = results.find((result) => result.status === 'rejected')
          throw new Error(
            failure?.reason instanceof Error
              ? `Overpass tidak tersedia dan pencarian cadangan Photon gagal: ${failure.reason.message}`
              : 'Overpass dan pencarian cadangan Photon tidak tersedia.',
          )
        }
        const uniquePlaces = new Map()
        for (const result of successfulResults) {
          for (const place of result.value) {
            const key = `${place.name.toLocaleLowerCase('id-ID')}/${place.latitude.toFixed(4)}/${place.longitude.toFixed(4)}`
            if (!uniquePlaces.has(key)) uniquePlaces.set(key, place)
          }
        }
        return [...uniquePlaces.values()]
      }
      const loadClinicsAt = async (center, source = 'gps') => {
        clinicRequestController?.abort()
        const controller = new AbortController()
        clinicRequestController = controller
        const requestId = ++clinicRequestId
        state.clinicLocationSource = source
        state.clinicCenter = center
        if (restoreClinicCache(center, source)) {
          clinicRequestController = undefined
          window.R()
          return
        }
        state.clinicLoading = true
        state.clinicLocating = false
        state.clinicsLoaded = false
        state.clinicError = ''
        state.clinicErrorStage = ''
        lastClinicFetchCenter = center
        lastClinicFetchSource = source
        window.R()
        try {
          let places
          let overpassError
          try {
            const data = await fetchOverpass(clinicOverpassQuery(center), controller.signal)
            const uniquePlaces = new Map()
            for (const element of data.elements) {
              const place = parseClinicPlace(element, center)
              if (place) uniquePlaces.set(place.id, place)
            }
            places = [...uniquePlaces.values()]
          } catch (error) {
            if (error.name === 'AbortError' || controller.signal.aborted) throw error
            overpassError = error
            places = []
          }
          const availableCategories = new Set(places.map((place) => place.category))
          const missingCategories = ['Klinik', 'Pet shop', 'Grooming'].some(
            (category) => !availableCategories.has(category),
          )
          if (missingCategories) {
            try {
              const fallbackPlaces = await fetchPhotonPlaces(center, controller.signal)
              const uniquePlaces = new Map()
              for (const place of [...places, ...fallbackPlaces]) {
                const key = `${place.name.toLocaleLowerCase('id-ID')}/${place.latitude.toFixed(4)}/${place.longitude.toFixed(4)}`
                if (!uniquePlaces.has(key)) uniquePlaces.set(key, place)
              }
              places = [...uniquePlaces.values()]
            } catch (error) {
              if (error.name === 'AbortError' || controller.signal.aborted) throw error
              if (!places.length) {
                throw new Error(
                  overpassError instanceof Error
                    ? `${overpassError.message} Pencarian cadangan gagal: ${error.message}`
                    : error.message,
                )
              }
            }
          }
          if (requestId !== clinicRequestId) return
          clinicPlaces = places
          saveClinicCache(center, clinicPlaces)
          const activeCenter =
            source === 'gps' && state.gpsPosition
              ? { latitude: state.gpsPosition.latitude, longitude: state.gpsPosition.longitude }
              : center
          state.clinicCenter = activeCenter
          sortClinicsFrom(activeCenter)
          state.clinicsLoaded = true
          state.clinicLoading = false
          state.clinicError = ''
        } catch (error) {
          if (error.name === 'AbortError' || requestId !== clinicRequestId) return
          state.clinicLoading = false
          state.clinicsLoaded = false
          state.clinicErrorStage = 'places'
          state.clinicError =
            error instanceof Error
              ? `Data tempat tidak dapat dimuat: ${error.message}`
              : 'Data tempat tidak dapat dimuat. Periksa koneksi internet lalu coba lagi.'
        } finally {
          if (requestId === clinicRequestId) {
            clinicRequestController = undefined
            window.R()
          }
        }
      }
      const syncClinicData = () => {
        const shouldLoad =
          activeUser &&
          isReady &&
          state.tab === 3 &&
          state.sub[1] === 2
        if (!shouldLoad) {
          if (clinicViewActive) {
            clinicViewActive = false
            cancelClinicRequest()
          }
          return
        }
        clinicViewActive = true
        if (!navigator.geolocation && state.clinicLocationSource !== 'manual') {
          state.clinicErrorStage = 'geolocation'
          state.clinicError =
            'GPS tidak didukung perangkat ini. Izinkan akses lokasi atau cari nama kota/daerah secara manual.'
          state.clinicLocating = false
          return
        }
        if (state.clinicLocationSource === 'manual') {
          if (!state.clinicLoading && !state.clinicsLoaded && !state.clinicError && state.clinicCenter) {
            void loadClinicsAt(state.clinicCenter, 'manual')
          }
          return
        }
        if (!state.gpsPosition) {
          if (!state.clinicError) {
            if (state.gpsError) {
              state.clinicErrorStage = 'geolocation'
              state.clinicError = state.gpsError
              state.clinicLocating = false
            } else {
              state.clinicLocating = true
              clinicStatus('Menghubungkan ke GPS perangkat… Izinkan akses lokasi atau cari nama kota/daerah secara manual.')
            }
          }
          return
        }
        const center = {
          latitude: state.gpsPosition.latitude,
          longitude: state.gpsPosition.longitude,
        }
        state.clinicCenter = center
        sortClinicsFrom(center)
        if (
          !state.clinicLoading &&
          (!lastClinicFetchCenter ||
            lastClinicFetchSource !== 'gps' ||
            distanceMeters(lastClinicFetchCenter, center) > 300)
        ) {
          void loadClinicsAt(center, 'gps')
        }
      }
      window.clinicRoute = (clinicId) => {
        const clinic = state.clinics?.find((place) => place.id === clinicId)
        if (!clinic || !Number.isFinite(clinic.latitude) || !Number.isFinite(clinic.longitude)) {
          window.toast('Koordinat tempat tidak tersedia. Coba muat ulang daftar klinik.')
          return
        }
        const url = `https://www.google.com/maps/dir/?api=1&destination=${clinic.latitude},${clinic.longitude}`
        const mapsWindow = window.open(url, '_blank')
        if (mapsWindow) mapsWindow.opener = null
        else window.location.href = url
      }
      window.clinicOpenMaps = (clinicId) => {
        const clinic = state.clinics?.find((place) => place.id === clinicId)
        if (!clinic) {
          window.toast('Tempat tidak ditemukan. Muat ulang daftar klinik.')
          return
        }
        const query = [clinic.name, clinic.address].filter(Boolean).join(', ')
        const url = new URL('https://www.google.com/maps/search/')
        url.searchParams.set('api', '1')
        url.searchParams.set('query', query)
        const mapsWindow = window.open(url.toString(), '_blank')
        if (mapsWindow) mapsWindow.opener = null
        else window.location.href = url.toString()
      }
      window.clinicUseLocation = () => {
        if (!navigator.geolocation) {
          state.clinicError = 'GPS tidak didukung perangkat ini. Cari kota atau alamat secara manual.'
          state.clinicErrorStage = 'geolocation'
          state.clinicLocating = false
          window.R()
          return
        }
        state.clinicLocationSource = 'gps'
        state.clinicError = ''
        state.clinicErrorStage = ''
        state.clinicLocating = true
        state.clinicLoading = false
        state.clinicsLoaded = false
        window.R()
        navigator.geolocation.getCurrentPosition(
          (position) => {
            if (!clinicViewActive) return
            const center = {
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
            }
            state.gpsPosition = { ...center, accuracy: position.coords.accuracy }
            lastGpsPositionAt = Date.now()
            state.gpsError = ''
            void loadClinicsAt(center, 'gps')
          },
          (error) => {
            if (!clinicViewActive) return
            state.clinicLocating = false
            state.clinicErrorStage = 'geolocation'
            state.clinicError =
              error.code === 1
                ? 'Izin lokasi ditolak. Izinkan akses lokasi atau cari kota/alamat secara manual.'
                : error.code === 3
                  ? 'Waktu mendapatkan lokasi habis. Periksa layanan lokasi atau cari kota/alamat secara manual.'
                  : 'Lokasi belum tersedia. Periksa GPS atau cari kota/alamat secara manual.'
            window.R()
          },
          { enableHighAccuracy: false, maximumAge: 60000, timeout: 30000 },
        )
      }
      window.clinicQueryChanged = (value) => {
        state.clinicQuery = value
        if (value.trim() || state.clinicLocationSource !== 'manual') return
        clinicRequestController?.abort()
        clinicRequestController = undefined
        clinicRequestId += 1
        state.clinicLocationSource = 'gps'
        state.clinicError = state.gpsPosition ? '' : state.gpsError
        state.clinicErrorStage = state.clinicError ? 'geolocation' : ''
        state.clinicLoading = false
        state.clinicLocating = !state.gpsPosition && !state.clinicError
        state.clinicsLoaded = false
        if (state.gpsPosition) {
          state.clinicCenter = {
            latitude: state.gpsPosition.latitude,
            longitude: state.gpsPosition.longitude,
          }
          sortClinicsFrom(state.clinicCenter)
          lastClinicFetchSource = ''
        } else {
          state.clinicCenter = null
          state.clinics = []
          clinicStatus('Menghubungkan ke GPS perangkat… Izinkan akses lokasi atau cari nama kota/daerah secara manual.')
        }
        window.R()
      }
      window.clinicSearch = async () => {
        const query = document.querySelector('#clinic-query')?.value?.trim()
        if (!query) {
          window.clinicQueryChanged('')
          return
        }
        clinicRequestController?.abort()
        const controller = new AbortController()
        clinicRequestController = controller
        const requestId = ++clinicRequestId
        state.clinicQuery = query
        state.clinicLocationSource = 'manual'
        state.clinics = []
        state.clinicCenter = null
        clinicPlaces = []
        state.clinicLoading = true
        state.clinicLocating = false
        state.clinicsLoaded = false
        state.clinicError = ''
        state.clinicErrorStage = ''
        window.R()
        try {
          if (requestId !== clinicRequestId) return
          const center = await geocodeClinicQuery(query, controller.signal)
          if (requestId !== clinicRequestId) return
          void loadClinicsAt(center, 'manual')
        } catch (error) {
          if (error.name === 'AbortError' || requestId !== clinicRequestId) return
          state.clinicLoading = false
          state.clinicsLoaded = false
          state.clinicErrorStage = 'nominatim'
          state.clinicError =
            error instanceof Error ? error.message : 'Lokasi tidak dapat dicari. Coba lagi.'
          state.clinics = []
          state.clinicCenter = null
          state.clinicLocationSource = 'manual'
          clinicPlaces = []
          clinicRequestController = undefined
          window.R()
        }
      }
      window.clinicRetry = () => {
        if (state.clinicErrorStage === 'nominatim') {
          void window.clinicSearch()
          return
        }
        if (state.clinicErrorStage === 'geolocation') {
          locationPermissionDenied = false
          state.clinicError = ''
          state.clinicErrorStage = ''
          state.clinicLocating = true
          syncLocationWatch()
          window.R()
          return
        }
        if (state.clinicCenter) {
          state.clinicError = ''
          state.clinicErrorStage = ''
          void loadClinicsAt(
            state.clinicCenter,
            state.clinicLocationSource === 'manual' ? 'manual' : 'gps',
          )
        } else {
          state.clinicsLoaded = false
          state.clinicError = ''
          state.clinicErrorStage = ''
          window.R()
        }
      }
      window.requestTrackLocation = requestLocation
      window.createTrackerLink = async () => {
        const cat = state.cats[state.cur]
        if (!cat) {
          window.toast('Tambahkan kucing terlebih dahulu.')
          return
        }
        cat.trackingId ||= crypto.randomUUID()
        try {
          const token = await createTrackerCredentials(cat.trackingId)
          state.trackerCode = cat.trackingId
          state.trackerToken = token
          state.trackerLink = buildTrackerLink(cat.trackingId, token)
          window.R()
          window.toast('Tautan pelacak berhasil dibuat. Kirim tautan ke HP lain.')
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (
            message.includes('rotate_tracker_token') ||
            message.includes('schema cache') ||
            message.includes('could not find the function')
          ) {
            window.toast(
              'Fitur pelacak belum aktif di Supabase. Terapkan migrasi tracker di SQL Editor terlebih dahulu.',
            )
            state.collarError =
              'Migrasi pelacak belum diterapkan. Jalankan kedua file SQL tracker di Supabase SQL Editor.'
            window.R()
            return
          }
          showError(error)
        }
      }
      window.rotateTrackerLink = () => {
        state.trackerLink = ''
        state.trackerToken = ''
        void window.createTrackerLink()
      }
      window.copyTrackerLink = async () => {
        if (!state.trackerLink) return
        await navigator.clipboard.writeText(state.trackerLink)
        window.toast('Tautan pelacak disalin.')
      }
      window.toggleCollarMode = () => {
        const cat = state.cats[state.cur]
        if (!cat) {
          window.toast('Tambahkan kucing terlebih dahulu.')
          return
        }
        cat.trackingId ||= crypto.randomUUID()
        const enabling = state.collarTrackingCatId !== cat.trackingId
        state.collarTrackingCatId = enabling ? cat.trackingId : null
        state.collarError = ''
        collarLastSentAt = 0
        collarLastSentPoint = null
        window.R()
        if (enabling) {
          requestLocation()
          if (state.gpsPosition) void sendCollarLocation(state.gpsPosition)
          window.toast(`Mode Kalung aktif untuk ${cat.n}.`)
        } else {
          window.toast('Mode Kalung dinonaktifkan.')
        }
      }
      window.openTrackedCatMaps = () => {
        const point = state.trackedPosition
        if (!point) {
          window.toast('Lokasi kalung belum tersedia.')
          return
        }
        const url = `https://www.google.com/maps/dir/?api=1&destination=${point.latitude},${point.longitude}`
        const mapsWindow = window.open(url, '_blank')
        if (mapsWindow) mapsWindow.opener = null
        else window.location.href = url
      }
      window.reportLostFromTracker = () => {
        const point = state.trackedPosition
        if (!point) {
          window.toast('Lokasi terakhir kucing belum tersedia.')
          return
        }
        window.rep('Hilang')
        const location = document.querySelector('#rl')
        const description = document.querySelector('#rdc')
        if (location) location.value = `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`
        if (description) {
          const lastSeen = `Lokasi terakhir GPS: ${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`
          description.value = description.value
            ? `${description.value}\n${lastSeen}`
            : lastSeen
        }
      }
      window.__kkCleanupSocial = () => {
        window.clearInterval(dmPollTimer)
        window.clearTimeout(storyTimer)
        window.clearInterval(collarInterval)
        window.clearInterval(trackerHistoryInterval)
        trackerHistoryInterval = undefined
        stopTrackerRealtime()
        removeTrackerMap()
        stopLocationWatch()
        cancelClinicRequest()
        if (trackerChannel) void removeCatLocationsSubscription(trackerChannel).catch(showError)
        trackerChannel = undefined
        trackerKey = ''
        document.removeEventListener('visibilitychange', handleLocationVisibility)
        clinicPlaces = []
        lastClinicFetchCenter = null
        lastClinicFetchSource = ''
        socialRoot.remove()
      }

      const originalAuth = window.auth
      const originalRender = window.R
      const originalHome = window.home
      const originalMoney = window.money
      const originalHealth = window.health
      const originalChart = window.chart

      window.auth = (mode = 0) => {
        originalAuth(mode)
      }

      window.app = async (registering) => {
        const email = document.querySelector('#x2')?.value?.trim()
        const password = document.querySelector('#x3')?.value ?? ''
        const name = document.querySelector('#x1')?.value?.trim() ?? ''
        try {
          const result = registering
            ? await signUp(email, password, name)
            : await signIn(email, password)

          if (!result.session) {
            window.toast('Akun dibuat. Periksa email untuk konfirmasi, lalu masuk.')
            return
          }
          activeUser = result.user
          window.__kkUser = result.user
          await initializeForUser(state, result.user)
        } catch (error) {
          showError(error)
        }
      }

      window.R = (...args) => {
        state.fp.forEach((post) => {
          if (!post.__rowId) post.__rowId = crypto.randomUUID()
        })
        syncCollarInterval()
        const previousTrackerMap = document.querySelector('#tracker-live-map')
        const result = originalRender(...args)
        const renderedTrackerMap = document.querySelector('#tracker-live-map')
        if (previousTrackerMap && renderedTrackerMap && previousTrackerMap !== renderedTrackerMap) {
          renderedTrackerMap.replaceWith(previousTrackerMap)
        }
        const currentTrackerMap = document.querySelector('#tracker-live-map')
        if (currentTrackerMap) {
          syncTrackerMap(
            state.trackedPosition || state.gpsPosition || state.zone?.center,
            state.cats[state.cur]?.photo,
          )
        } else {
          removeTrackerMap()
        }
        saveState(state)
        syncLocationWatch()
        syncClinicData()
        syncTrackingData()
        return result
      }

      window.home = () =>
        state.cats.length
          ? originalHome()
          : '<div class="card hero"><h1>Selamat datang di KucingKu</h1><p class="m" style="margin:8px 0 16px">Tambahkan kucing untuk mulai mencatat perawatannya.</p><button class="btn" onclick="S.tab=1;S.sub[0]=0;R()">Tambah kucing</button></div>'
      window.money = () =>
        !state.ex.length && !state.bud
          ? '<div class="empty">Belum ada biaya atau anggaran.<br><br><button class="btn s" onclick="setBud()">Atur anggaran</button></div>'
          : originalMoney()
      window.health = () =>
        !state.wt.length && !state.hv.length
          ? '<div class="empty">Belum ada catatan kesehatan atau berat badan.<br><br><button class="btn s" onclick="addHv()">Tambah catatan kesehatan</button> <button class="btn s o" onclick="addWt()">Catat berat</button></div>'
          : originalHealth()
      window.chart = (values) =>
        values?.length ? originalChart(values) : '<div class="empty">Belum ada catatan berat badan.</div>'

      window.signOutKucingKu = async () => {
        try {
          await signOut()
          window.closeSocialScreen?.()
          stopLocationWatch()
          cancelClinicRequest()
          window.clearInterval(collarInterval)
          collarInterval = undefined
          window.clearInterval(trackerHistoryInterval)
          trackerHistoryInterval = undefined
          stopTrackerRealtime()
          if (trackerChannel) void removeCatLocationsSubscription(trackerChannel).catch(showError)
          trackerChannel = undefined
          trackerKey = ''
          clinicViewActive = false
          clinicPlaces = []
          lastClinicFetchCenter = null
          lastClinicFetchSource = ''
          activeUser = null
          isReady = false
          emptyLegacyData(state)
          window.__kkAiHistory = []
          window.__kkUser = null
          window.auth(0)
          originalRender()
        } catch (error) {
          showError(error)
        }
      }

      window.__kkSaveProfile = async (fullName, phone, photo) => {
        try {
          await updateProfile({ fullName, phone, photo })
        } catch (error) {
          showError(error)
          throw error
        }
      }

      const initializeForUser = async (legacyState, user) => {
        isReady = false
        const loaded = await loadAppData(user.id)
        for (const [key, rows] of Object.entries(loaded.collections)) {
          legacyState[key] = rows
        }
        const commentLikesMap = new Map()
        legacyState.interactions
          .filter(
            (interaction) =>
              (interaction.type === 'comment_like' || interaction.kind === 'comment_like') &&
              interaction.active !== false,
          )
          .forEach((interaction) => {
            const cId = interaction.commentId
            if (!cId) return
            const entry = commentLikesMap.get(cId) ?? { count: 0, liked: false }
            entry.count += 1
            if (interaction.userId === user.id) entry.liked = true
            commentLikesMap.set(cId, entry)
          })

        legacyState.fp.forEach((post) => {
          const likes = legacyState.interactions.filter(
            (interaction) =>
              interaction.postId === post.__rowId &&
              interaction.type === 'like' &&
              interaction.active !== false,
          )
          post.l = likes.length
          post.k = likes.some(
            (interaction) =>
              interaction.userId === user.id,
          )
          post.saved = legacyState.interactions.some(
            (interaction) =>
              interaction.postId === post.__rowId &&
              interaction.type === 'save_post' &&
              interaction.userId === user.id &&
              interaction.active !== false,
          )
          post.cm = legacyState.interactions
            .filter((interaction) => interaction.postId === post.__rowId && interaction.type === 'comment')
            .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
            .map((interaction) => {
              const cId = interaction.__rowId
              const lInfo = commentLikesMap.get(cId) ?? { count: 0, liked: false }
              return {
                id: cId,
                authorName: interaction.authorName,
                authorId: interaction.userId,
                text: interaction.text,
                parentCommentId: interaction.parentCommentId ?? null,
                replyToName: interaction.replyToName ?? null,
                createdAt: interaction.createdAt,
                likes: lInfo.count,
                liked: lInfo.liked,
              }
            })
        })
        legacyState.bud = loaded.preferences.budget ?? 0
        legacyState.wmap = loaded.preferences.waterMap ?? {}
        const savedZone = loaded.preferences.zone ?? {}
        legacyState.zone = {
          r: Math.min(500, Math.max(50, Number(savedZone.r) || 150)),
          on: savedZone.on ? 1 : 0,
          center:
            Number.isFinite(Number(savedZone.centerLat)) &&
            Number.isFinite(Number(savedZone.centerLng))
              ? {
                  latitude: Number(savedZone.centerLat),
                  longitude: Number(savedZone.centerLng),
                }
              : null,
        }
        legacyState.gpsPosition = null
        legacyState.gpsDistance = 0
        legacyState.gpsError = ''
        legacyState.collarTrackingCatId = null
        legacyState.collarError = ''
        legacyState.trackerCode = loaded.preferences.trackerCode ?? ''
        legacyState.trackerToken = loaded.preferences.trackerToken ?? ''
        legacyState.trackerLink =
          legacyState.trackerCode && legacyState.trackerToken
            ? buildTrackerLink(legacyState.trackerCode, legacyState.trackerToken)
            : loaded.preferences.trackerLink ?? ''
        legacyState.trackedPosition = null
        legacyState.trackedHistory = []
        const today = localDateKey()
        legacyState.waterDate = loaded.preferences.waterDate ?? ''
        if (legacyState.waterDate !== today) legacyState.wmap = {}
        legacyState.waterDate = today
        legacyState.taskDate = loaded.preferences.taskDate ?? ''
        if (legacyState.taskDate !== today) {
          legacyState.tk.forEach((task) => {
            if (Array.isArray(task)) task[2] = 0
          })
        }
        legacyState.taskDate = today
        legacyState.dk = loaded.preferences.darkMode ?? 0
        legacyState.st = loaded.preferences.settings ?? [0, 0]
        legacyState.name =
          loaded.preferences.fullName ||
          user.user_metadata?.full_name ||
          user.email?.split('@')[0] ||
          ''
        legacyState.email = user.email ?? ''
        legacyState.phone = loaded.preferences.phone ?? ''
        legacyState.pph = loaded.preferences.profilePhoto ?? null
        legacyState.cur = Math.min(legacyState.cur, Math.max(0, legacyState.cats.length - 1))
        window.__kkAiHistory = []
        window.__kkUser = user
        activeUser = user
        isReady = true
        document.querySelector('#au')?.classList.add('off')
        document.querySelector('#ob')?.classList.add('off')
        document.querySelector('#ld')?.classList.add('off')
        window.R()
        window.toast(`Selamat datang, ${legacyState.name}`)
      }

      window.aiSend = async (question) => {
        const input = document.querySelector('#aiq')
        const prompt = (typeof question === 'string' ? question : input?.value ?? '').trim()
        const box = document.querySelector('#aim')
        if (!prompt || !box || window.__kkAiBusy) return
        if (input) input.value = ''
        window.__kkAiBusy = true
        const userBubble = document.createElement('div')
        userBubble.className = 'bb me'
        userBubble.textContent = prompt
        const reply = document.createElement('div')
        reply.className = 'bb ai'
        reply.textContent = 'Mengetik…'
        box.append(userBubble, reply)
        box.scrollTop = box.scrollHeight
        try {
          const context = window.__kkState
          const cat = context.cats[context.cur]
          const history = (window.__kkAiHistory ??= [])
          const answer = await generateGeminiText(prompt, {
            history,
            cat: cat ?? null,
            ownerName: context.name,
            data: {
              schedules: context.tk,
              nutrition: context.fd,
              health: context.hv,
              weights: context.wt,
              expenses: context.ex,
            },
          })
          history.push({ role: 'user', text: prompt }, { role: 'model', text: answer })
          reply.textContent = answer
        } catch (error) {
          reply.textContent = error instanceof Error ? error.message : 'AI belum dapat menjawab saat ini.'
        } finally {
          window.__kkAiBusy = false
          box.scrollTop = box.scrollHeight
        }
      }

      window.aiWrite = async () => {
        const textArea = document.querySelector('#pt')
        if (!textArea) return
        const stateNow = window.__kkState
        const cat = stateNow.cats[stateNow.cur]
        textArea.placeholder = 'AI sedang menulis…'
        try {
          const text = await generateGeminiText(
            `Bantu tulis postingan komunitas kategori ${window.NP?.cat ?? 'Diskusi'} dalam bahasa Indonesia, maksimal 40 kata, hangat, tanpa hashtag. ${cat ? `Konteks kucing: ${cat.n}, ${cat.r}.` : ''} ${textArea.value ? `Kembangkan ide ini: ${textArea.value}` : ''} Balas hanya dengan teks postingan.`,
            { cat: cat ?? null, ownerName: stateNow.name },
          )
          textArea.value = text
        } catch (error) {
          showError(error)
        } finally {
          textArea.placeholder = 'Tulis postingan atau tips…'
        }
      }

      window.usePostLocation = async () => {
        const draft = window.NP
        const button = document.querySelector('#np-location-btn')
        const postButton = document.querySelector('#np-post-btn')
        const status = document.querySelector('#np-location-status')
        if (!draft || !button || !status) return
        if (!navigator.geolocation) {
          status.textContent = 'GPS tidak didukung perangkat atau browser ini.'
          return
        }

        button.disabled = true
        if (postButton) postButton.disabled = true
        status.textContent = 'Mengambil kota/daerah dari lokasi GPS…'
        try {
          const cachedPoint =
            state.gpsPosition && Date.now() - lastGpsPositionAt < 5 * 60 * 1000
              ? state.gpsPosition
              : null
          const point =
            cachedPoint ??
            (await new Promise((resolve, reject) => {
              navigator.geolocation.getCurrentPosition(
                (position) =>
                  resolve({
                    latitude: position.coords.latitude,
                    longitude: position.coords.longitude,
                  }),
                (error) => {
                  const message =
                    error.code === 1
                      ? 'Izin lokasi ditolak. Izinkan akses lokasi untuk menambahkan kota/daerah.'
                      : error.code === 3
                        ? 'Lokasi GPS belum didapat dalam 30 detik. Periksa izin lokasi dan layanan lokasi perangkat, lalu coba lagi.'
                        : 'Lokasi belum tersedia. Periksa layanan lokasi perangkat lalu coba lagi.'
                  reject(new Error(message))
                },
                { enableHighAccuracy: false, maximumAge: 300000, timeout: 30000 },
              )
            }))
          const url = new URL('https://nominatim.openstreetmap.org/reverse')
          url.searchParams.set('format', 'jsonv2')
          url.searchParams.set('zoom', '10')
          url.searchParams.set('addressdetails', '1')
          url.searchParams.set('lat', String(point.latitude))
          url.searchParams.set('lon', String(point.longitude))
          const response = await fetch(url, { headers: { 'Accept-Language': 'id' } })
          if (!response.ok) {
            throw new Error(`Layanan pencarian lokasi merespons HTTP ${response.status}.`)
          }
          const result = await readServiceJson(response, 'Nominatim OpenStreetMap')
          const address = result.address ?? {}
          const locality =
            address.city ||
            address.town ||
            address.village ||
            address.municipality ||
            address.county ||
            address.state
          if (!locality) throw new Error('Nama kota/daerah tidak ditemukan dari lokasi GPS.')
          const locationName =
            address.state && address.state !== locality ? `${locality}, ${address.state}` : locality
          if (window.NP !== draft) return
          draft.locationName = locationName
          status.textContent = `Lokasi posting: ${locationName}`
          button.disabled = false
          if (postButton) postButton.disabled = false
          button.textContent = 'Hapus lokasi'
          button.onclick = window.removePostLocation
        } catch (error) {
          if (window.NP !== draft) return
          status.textContent =
            error instanceof Error ? error.message : 'Lokasi tidak dapat ditambahkan.'
          button.disabled = false
          if (postButton) postButton.disabled = false
        }
      }
      window.removePostLocation = () => {
        const draft = window.NP
        const button = document.querySelector('#np-location-btn')
        const status = document.querySelector('#np-location-status')
        if (!draft || !button || !status) return
        delete draft.locationName
        status.textContent = ''
        button.textContent = 'Tambahkan lokasi'
        button.disabled = false
        button.onclick = window.usePostLocation
      }

      const socialEscape = (value) =>
        String(value ?? '').replace(/[&<>"']/g, (character) => ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[character])
      const storyList = () =>
        state.stories
          .filter((story) => {
            const created = Date.parse(story.createdAt)
            return Number.isFinite(created) && created <= Date.now() && Date.now() - created < 86400000
          })
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      const closeStoryTimer = () => window.clearTimeout(storyTimer)
      const initials = (name) =>
        String(name || 'Pengguna')
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((part) => part[0] ?? '')
          .join('')
          .toUpperCase()

      window.closeSocialScreen = () => {
        window.clearInterval(dmPollTimer)
        dmPollTimer = undefined
        closeStoryTimer()
        socialRoot.hidden = true
        socialRoot.replaceChildren()
      }

      window.newStory = () => {
        if (!activeUser) return
        window.__kkStoryPhoto = null
        window.open_(
          `<h2 style="margin-bottom:12px">Buat Story</h2><div class="up"><div class="upv" id="story-preview"><div class="nop">Pilih foto</div></div><div style="flex:1"><label class="btn o s" style="margin:0;cursor:pointer">Pilih foto<input type="file" accept="image/*" capture="environment" style="display:none" onchange="storyPhoto(this)"></label><div class="m" style="font-size:12px;margin-top:8px">Ambil foto atau pilih dari galeri</div></div></div><label>Caption singkat</label><textarea id="story-caption" rows="2" maxlength="140" placeholder="Tambahkan cerita…"></textarea><button class="btn w" onclick="storyCreate()">Bagikan Story</button>`,
        )
      }
      window.storyPhoto = (input) =>
        window.proc(input.files?.[0], (photo) => {
          window.__kkStoryPhoto = photo
          document.querySelector('#story-preview').innerHTML =
            `<img src="${photo}" alt="Pratinjau Story" style="width:100%;height:100%;object-fit:cover;border-radius:16px">`
        })
      window.storyCreate = async () => {
        const photo = window.__kkStoryPhoto
        const caption = document.querySelector('#story-caption')?.value?.trim() ?? ''
        if (!activeUser) return
        if (!photo) {
          window.toast('Pilih foto untuk Story terlebih dahulu.')
          return
        }
        if (state.storySaving) return
        state.storySaving = true
        const createdAt = new Date().toISOString()
        const storyId = crypto.randomUUID()
        const payload = { authorName: state.name, photo, caption, createdAt }
        const story = { ...payload, me: 1, __rowId: storyId }
        state.stories.unshift(story)
        window.cl_()
        window.R()
        try {
          await insertStory(activeUser.id, storyId, payload)
          window.toast('Story dibagikan dan akan hilang setelah 24 jam.')
        } catch (error) {
          state.stories = state.stories.filter((item) => item.__rowId !== storyId)
          window.R()
          showError(error)
        } finally {
          state.storySaving = false
        }
      }

      const showStory = (storyId) => {
        const stories = storyList()
        const index = stories.findIndex((story) => story.__rowId === storyId)
        const story = stories[index]
        if (!story) {
          window.closeSocialScreen()
          return
        }
        closeStoryTimer()
        socialRoot.hidden = false
        socialRoot.innerHTML = `<div class="story-viewer"><div><div class="story-progress"><i></i></div><div class="social-head" style="color:#fff;margin-top:12px"><b>${socialEscape(story.authorName || 'Pengguna')}</b><span style="flex:1"></span>${story.me ? `<button class="btn s d" onclick="storyDelete('${story.__rowId}')">Hapus</button>` : ''}<button class="btn s o" style="color:#fff" onclick="closeSocialScreen()">Tutup</button></div></div><div class="story-content"><img src="${socialEscape(story.photo)}" alt="Story ${socialEscape(story.authorName)}"><div class="story-caption">${socialEscape(story.caption)}</div></div><div class="m" style="color:#fff;text-align:center">${index + 1} / ${stories.length}</div></div>`
        storyTimer = window.setTimeout(() => {
          if (index + 1 < stories.length) showStory(stories[index + 1].__rowId)
          else window.closeSocialScreen()
        }, 5000)
      }
      window.storyOpen = showStory
      window.storyDelete = async (storyId) => {
        const story = state.stories.find((item) => item.__rowId === storyId)
        if (!story?.me || !activeUser) return
        state.stories = state.stories.filter((item) => item.__rowId !== storyId)
        window.R()
        window.closeSocialScreen()
        try {
          await deleteStory(activeUser.id, storyId)
          window.toast('Story dihapus.')
        } catch (error) {
          state.stories.push(story)
          window.R()
          showError(error)
        }
      }

      const knownName = (userId) =>
        state.fp.find((post) => post.authorId === userId)?.a ??
        state.stories.find((story) => story.authorId === userId)?.authorName ??
        'Pengguna'
      const participantFor = (message) => {
        const participant =
          message.senderId === activeUser.id
            ? { id: message.recipientId, name: message.recipientName }
            : { id: message.senderId, name: message.senderName }
        return { ...participant, name: participant.name || knownName(participant.id) }
      }
      const messagesFor = (messages, otherUserId) =>
        messages.filter(
          (message) =>
            (message.senderId === activeUser.id && message.recipientId === otherUserId) ||
            (message.senderId === otherUserId && message.recipientId === activeUser.id),
        )
      const renderConversationList = (messages) => {
        const latestByUser = new Map()
        messages.slice().reverse().forEach((message) => {
          const partner = participantFor(message)
          if (partner.id && !latestByUser.has(partner.id)) latestByUser.set(partner.id, { partner, message })
        })
        const conversations = [...latestByUser.values()]
        socialRoot.innerHTML = `<div class="social-head"><button class="btn s o" onclick="closeSocialScreen()">Tutup</button><h2>Pesan</h2></div><div class="social-scroll">${conversations.length ? conversations.map(({ partner, message }) => `<div class="dm-item" onclick="openConversation('${socialEscape(partner.id)}')"><div class="dm-avatar">${socialEscape(initials(partner.name))}</div><div class="dm-text"><b>${socialEscape(partner.name || 'Pengguna')}</b><div class="m" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${socialEscape(message.text)}</div></div><span class="m">${new Date(message.createdAt).toLocaleDateString('id-ID')}</span></div>`).join('') : '<div class="empty">Belum ada percakapan. Ketuk nama pengguna di Feed untuk memulai.</div>'}</div>`
      }
      const renderMessageBubbles = (messages) =>
        messages.map((message) => `<div class="dm-bubble ${message.senderId === activeUser.id ? 'mine' : ''}"><div>${socialEscape(message.text)}</div><div style="font-size:10px;opacity:.72;margin-top:4px">${new Date(message.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</div></div>`).join('')
      const renderChatMessages = () => {
        const bubbles = socialRoot.querySelector('#dm-bubbles')
        if (!bubbles) return
        bubbles.innerHTML = renderMessageBubbles(state.dmMessages ?? [])
        bubbles.scrollTop = bubbles.scrollHeight
      }
      const renderChatScreen = () => {
        const partner = state.dmPartner
        socialRoot.hidden = false
        socialRoot.innerHTML = `<div class="social-head"><button class="btn s o" onclick="dmBack()">Kembali</button><div class="dm-avatar">${socialEscape(initials(partner.name))}</div><h2>${socialEscape(partner.name)}</h2></div><div class="dm-bubbles" id="dm-bubbles"></div><div class="dm-compose"><input id="dm-input" placeholder="Tulis pesan…" onkeydown="if(event.key==='Enter')sendDm()"><button class="btn" onclick="sendDm()">Kirim</button></div>`
        renderChatMessages()
      }
      const refreshConversation = async () => {
        const messages = await loadDirectMessages(activeUser.id, state.dmPartner.id)
        state.dmMessages = messagesFor(messages, state.dmPartner.id)
        renderChatMessages()
      }
      window.openInbox = async () => {
        if (!activeUser) return
        window.clearInterval(dmPollTimer)
        closeStoryTimer()
        socialRoot.hidden = false
        socialRoot.innerHTML = '<div class="social-head"><button class="btn s o" onclick="closeSocialScreen()">Tutup</button><h2>Pesan</h2></div><div class="empty">Memuat percakapan…</div>'
        try {
          renderConversationList(await loadDirectMessages(activeUser.id))
        } catch (error) {
          showError(error)
          socialRoot.innerHTML = '<div class="social-head"><button class="btn s o" onclick="closeSocialScreen()">Tutup</button><h2>Pesan</h2></div><div class="empty">Percakapan tidak dapat dimuat.</div>'
        }
      }
      window.openUserCard = (userId) => {
        if (!activeUser || !userId || userId === activeUser.id) return
        const post = state.fp.find((item) => item.authorId === userId)
        const story = state.stories.find((item) => item.authorId === userId)
        const name = post?.a ?? story?.authorName ?? 'Pengguna'
        window.open_(
          `<div style="text-align:center;padding:8px 0 16px"><div class="dm-avatar" style="margin:0 auto 10px">${socialEscape(initials(name))}</div><h2>${socialEscape(name)}</h2></div><button class="btn w" onclick="cl_();openConversation('${socialEscape(userId)}')">Kirim Pesan</button>`,
        )
      }
      window.openConversation = async (recipientId) => {
        if (!activeUser || !recipientId || recipientId === activeUser.id) return
        const post = state.fp.find((item) => item.authorId === recipientId)
        const story = state.stories.find((item) => item.authorId === recipientId)
        state.dmPartner = {
          id: recipientId,
          name: post?.a ?? story?.authorName ?? 'Pengguna',
        }
        window.clearInterval(dmPollTimer)
        closeStoryTimer()
        state.dmMessages = []
        renderChatScreen()
        try {
          await refreshConversation()
          dmPollTimer = window.setInterval(async () => {
            try {
              await refreshConversation()
            } catch (error) {
              window.clearInterval(dmPollTimer)
              dmPollTimer = undefined
              showError(error)
            }
          }, 4000)
        } catch (error) {
          showError(error)
        }
      }
      window.dmBack = () => {
        window.clearInterval(dmPollTimer)
        dmPollTimer = undefined
        window.openInbox()
      }
      window.sendDm = async () => {
        const input = socialRoot.querySelector('#dm-input')
        const text = input?.value?.trim()
        if (!text || !activeUser || !state.dmPartner || state.dmSending) return
        state.dmSending = true
        const payload = {
          senderId: activeUser.id,
          senderName: state.name,
          recipientId: state.dmPartner.id,
          recipientName: state.dmPartner.name,
          text,
          createdAt: new Date().toISOString(),
        }
        const optimisticId = crypto.randomUUID()
        state.dmMessages.push({ ...payload, __optimisticId: optimisticId })
        if (input) input.value = ''
        renderChatMessages()
        try {
          const saved = await sendDirectMessage(activeUser.id, payload)
          state.dmMessages = state.dmMessages.map((message) =>
            message.__optimisticId === optimisticId ? saved : message,
          )
          renderChatMessages()
        } catch (error) {
          state.dmMessages = state.dmMessages.filter((message) => message.__optimisticId !== optimisticId)
          renderChatMessages()
          showError(error)
        } finally {
          state.dmSending = false
        }
      }

      window.apply = (name) => {
        window.open_(
          `<h2 style="margin-bottom:14px">Ajukan adopsi · ${name}</h2><label>Nama lengkap</label><input id="ap_name"><label>No. HP</label><input id="ap_phone" type="tel"><label>Alasan ingin mengadopsi</label><textarea id="ap_reason" rows="3"></textarea><button class="btn w" onclick="submitAdoption('${name.replaceAll("'", "\\'")}')">Kirim</button>`,
        )
      }
      window.submitAdoption = (name) => {
        const applicant = document.querySelector('#ap_name')?.value?.trim()
        const phone = document.querySelector('#ap_phone')?.value?.trim()
        const reason = document.querySelector('#ap_reason')?.value?.trim()
        if (!applicant || !phone || !reason) {
          window.toast('Lengkapi nama, nomor HP, dan alasan adopsi.')
          return
        }
        state.applications.push({ petName: name, applicant, phone, reason, createdAt: new Date().toISOString() })
        if (!state.ap.includes(name)) state.ap.push(name)
        window.cl_()
        window.R()
        window.toast('Pengajuan adopsi terkirim.')
      }

      const interactionWrites = new Set()
      window.fLike = async (index) => {
        const post = state.fp[index]
        if (!post || !activeUser) return
        const postId = post.__rowId
        if (interactionWrites.has(postId)) return
        interactionWrites.add(postId)

        const previousInteractions = state.interactions
        const previousLiked = Boolean(post.k)
        const previousCount = Number(post.l) || 0
        const ownLikes = previousInteractions.filter(
          (interaction) =>
            interaction.postId === postId &&
            interaction.type === 'like' &&
            interaction.userId === activeUser.id &&
            interaction.active !== false,
        )
        if (previousLiked) {
          state.interactions = previousInteractions.filter((interaction) => !ownLikes.includes(interaction))
          post.k = 0
          post.l = Math.max(0, previousCount - Math.max(1, ownLikes.length))
        } else {
          state.interactions = [
            ...previousInteractions,
            {
              type: 'like',
              postId,
              authorName: state.name,
              userId: activeUser.id,
              __optimisticId: crypto.randomUUID(),
            },
          ]
          post.k = 1
          post.l = previousCount + 1
        }
        window.R()

        try {
          if (previousLiked) {
            await deleteCommunityLikes(activeUser.id, postId)
          } else {
            await insertCommunityInteraction(activeUser.id, {
              type: 'like',
              postId,
              authorName: state.name,
            })
          }
        } catch (error) {
          state.interactions = previousInteractions
          post.k = previousLiked ? 1 : 0
          post.l = previousCount
          window.R()
          showError(error)
        } finally {
          interactionWrites.delete(postId)
        }
      }

      window.fSend = async (index) => {
        const post = state.fp[index]
        const input = document.querySelector('#cmi')
        const text = input?.value?.trim()
        if (!post || !text || !activeUser) return

        const replyTarget =
          state.replyTarget?.postId === post.__rowId ? state.replyTarget : null
        const commentId = crypto.randomUUID()
        const payload = {
          type: 'comment',
          postId: post.__rowId,
          authorName: state.name,
          text,
          createdAt: new Date().toISOString(),
        }
        if (replyTarget) {
          payload.parentCommentId = replyTarget.commentId
          payload.replyToName = replyTarget.authorName
        }
        const comment = {
          ...payload,
          id: commentId,
          authorId: activeUser.id,
          __optimisticId: commentId,
        }
        state.interactions.push(comment)
        ;(post.cm ??= []).push(comment)
        state.replyTarget = null
        if (input) input.value = ''
        window.R()

        try {
          await insertCommunityInteraction(activeUser.id, payload, commentId)
        } catch (error) {
          state.interactions = state.interactions.filter(
            (interaction) => interaction.__optimisticId !== comment.__optimisticId,
          )
          post.cm = post.cm.filter((item) => item !== comment)
          if (replyTarget && !state.replyTarget) state.replyTarget = replyTarget
          window.R()
          showError(error)
        }
      }
      window.fReply = (index, commentId) => {
        const post = state.fp[index]
        const comment = post?.cm.find((item) => item.id === commentId)
        if (!post || !comment) return
        state.replyTarget = {
          postId: post.__rowId,
          commentId,
          authorName: comment.authorName,
        }
        state.fo = index
        window.R()
        document.querySelector('#cmi')?.focus()
      }
      window.fReplyCancel = () => {
        state.replyTarget = null
        window.R()
      }

      window.syncCommentLike = async (post, comment) => {
        if (!activeUser) return
        const cId = comment.id || comment.__rowId
        if (!cId) return
        try {
          if (comment.liked) {
            await insertCommunityInteraction(activeUser.id, {
              type: 'comment_like',
              commentId: cId,
              postId: post.__rowId,
              createdAt: new Date().toISOString(),
            })
          } else {
            await deleteCommentLikes(activeUser.id, cId)
          }
        } catch (error) {
          showError(error)
        }
      }

      window.fSendWithText = async (index, text) => {
        const post = state.fp[index]
        if (!post || !text || !activeUser) return

        const commentId = crypto.randomUUID()
        const payload = {
          type: 'comment',
          postId: post.__rowId,
          authorName: state.name,
          text,
          createdAt: new Date().toISOString(),
        }
        const comment = {
          ...payload,
          id: commentId,
          authorId: activeUser.id,
          __optimisticId: commentId,
        }
        state.interactions.push(comment)
        ;(post.cm ??= []).push(comment)
        window.R()

        try {
          await insertCommunityInteraction(activeUser.id, payload, commentId)
        } catch (error) {
          post.cm = post.cm.filter((item) => item !== comment)
          window.R()
          showError(error)
        }
      }

      window.syncSavePost = async (post) => {
        if (!activeUser || !post.__rowId) return
        try {
          if (post.saved) {
            await insertCommunityInteraction(activeUser.id, {
              type: 'save_post',
              postId: post.__rowId,
              createdAt: new Date().toISOString(),
            })
          } else {
            await deleteSavePost(activeUser.id, post.__rowId)
          }
        } catch (error) {
          showError(error)
        }
      }

      window.fdAdd = (kind, grams) => {
        if (!state.cats.length) {
          window.toast('Tambahkan kucing terlebih dahulu.')
          return
        }
        state.fd.unshift([
          new Date().toTimeString().slice(0, 5),
          grams,
          kind,
          state.cur,
          localDateKey(),
        ])
        window.R()
        window.toast(`Makan tercatat untuk ${state.cats[state.cur].n}`)
      }
      window.gzFeed = (kind, grams) => window.fdAdd(kind, grams)

      window.drink = (ml) => {
        if (!state.cats.length) {
          window.toast('Tambahkan kucing terlebih dahulu.')
          return
        }
        state.water = Math.max(0, state.water + ml)
        state.waterLog.unshift({
          catId: state.cats[state.cur].id ?? state.cur,
          deltaMl: ml,
          loggedAt: new Date().toISOString(),
        })
        window.R()
        window.toast(ml > 0 ? `+${ml} ml air tercatat untuk ${state.cats[state.cur].n}` : 'Catatan minum dikurangi')
      }

      const originalSignOut = window.signOutKucingKu
      window.__kkSignOut = originalSignOut
      window.auth(0)

      const setInitialSession = async () => {
        const fallbackTimer = window.setTimeout(() => {
          document.querySelector('#ld')?.classList.add('off')
        }, 3000)
        try {
          const sessionPromise = getSession()
          const timeoutPromise = new Promise((resolve) => window.setTimeout(() => resolve(null), 2500))
          const session = await Promise.race([sessionPromise, timeoutPromise])
          if (session?.user) {
            await initializeForUser(state, session.user)
          } else {
            window.R()
            window.setTimeout(() => {
              document.querySelector('#ld')?.classList.add('off')
              window.onb()
            }, 500)
          }
        } catch (error) {
          showError(error)
          window.R()
          document.querySelector('#ld')?.classList.add('off')
          window.auth(0)
        } finally {
          window.clearTimeout(fallbackTimer)
          document.querySelector('#ld')?.classList.add('off')
        }
      }

      await setInitialSession()
    }

    try {
      cleanup = installLegacyApp(mountRef.current)
    } catch (error) {
      showError(error)
    }

    return () => {
      window.clearTimeout(saveTimer)
      cleanup()
      document.body.classList.remove('native-app')
      delete window.__kkLegacyReady
      delete window.__kkState
      delete window.__kkUser
      delete window.__kkSaveProfile
      delete window.__kkSignOut
      delete window.__kkToday
    }
  }, [])

  return <div id="prototype-root" ref={mountRef} />
}

export default App
