import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabase =
  url && anonKey
    ? createClient(url, anonKey, {
        auth: {
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true,
        },
      })
    : null

const tableFor = {
  cats: 'cats',
  tk: 'care_schedules',
  fd: 'nutrition_logs',
  hv: 'health_records',
  wt: 'weight_logs',
  ex: 'expenses',
  lr: 'missing_reports',
  fp: 'community_posts',
  interactions: 'community_interactions',
  stories: 'stories',
  waterLog: 'water_logs',
  ad: 'adoptions',
  applications: 'adoption_applications',
}

const sharedCollections = new Set(['lr', 'fp', 'ad'])
const objectIds = new WeakMap()
const objectOwners = new WeakMap()
const primitiveIds = new Map()
const signatures = new Map()
let profileUserId = null

function client() {
  if (!supabase) {
    throw new Error('Supabase belum dikonfigurasi. Isi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY.')
  }
  return supabase
}

function getId(collection, value, index) {
  if (value !== null && typeof value === 'object') {
    let id = collection === 'cats' ? value.trackingId : null
    id ||= collection === 'fp' ? value.__rowId : null
    id ||= objectIds.get(value)
    if (!id) {
      id = crypto.randomUUID()
      objectIds.set(value, id)
    }
    if (collection === 'cats') value.trackingId = id
    if (collection === 'fp') value.__rowId = id
    return id
  }
  const key = `${collection}:${index}`
  let id = primitiveIds.get(key)
  if (!id) {
    id = crypto.randomUUID()
    primitiveIds.set(key, id)
  }
  return id
}

function bindId(value, id, ownerId) {
  if (value !== null && typeof value === 'object') {
    objectIds.set(value, id)
    objectOwners.set(value, ownerId)
  }
}

function normalizePublicRecord(collection, payload, ownerId, userId) {
  if (!Array.isArray(payload)) {
    if (!payload || typeof payload !== 'object') return payload
    if (collection === 'lr') return { ...payload, own: ownerId === userId ? 1 : 0 }
    if (collection === 'fp') {
      return { ...payload, me: ownerId === userId ? 1 : 0, authorId: ownerId }
    }
    if (collection === 'stories') return { ...payload, me: ownerId === userId ? 1 : 0 }
    return payload
  }
  const row = [...payload]
  if (collection === 'lr') {
    row.own = ownerId === userId ? 1 : 0
  } else if (collection === 'fp') {
    row.me = ownerId === userId ? 1 : 0
  } else if (collection === 'ad') {
    row[5] = ownerId === userId ? 1 : 0
  }
  return row
}

async function resultOrThrow(query) {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data
}

export async function getSession() {
  const { data, error } = await client().auth.getSession()
  if (error) throw new Error(error.message)
  return data.session
}

export async function signIn(email, password) {
  if (!email || !password) throw new Error('Masukkan email dan password.')
  const { data, error } = await client().auth.signInWithPassword({ email, password })
  if (error) throw new Error(error.message)
  return data
}

export async function signUp(email, password, fullName) {
  if (!email || !password || !fullName) throw new Error('Nama, email, dan password wajib diisi.')
  const { data, error } = await client().auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName } },
  })
  if (error) throw new Error(error.message)
  return data
}

export async function signOut() {
  const { error } = await client().auth.signOut()
  if (error) throw new Error(error.message)
}

export async function updateProfile({ fullName, phone, photo }) {
  const current = await getSession()
  if (!current?.user) throw new Error('Sesi login telah berakhir. Silakan masuk kembali.')
  const { error } = await client()
    .from('profiles')
    .upsert({
      id: current.user.id,
      full_name: fullName,
      phone,
      avatar_url: photo,
      updated_at: new Date().toISOString(),
    })
  if (error) throw new Error(error.message)
}

export async function loadAppData(userId) {
  const db = client()
  profileUserId = userId
  const collectionEntries = await Promise.all(
    Object.entries(tableFor).map(async ([key, table]) => {
      let query = db.from(table).select('id,user_id,payload,created_at').order('created_at', { ascending: true })
      if (key === 'stories') {
        query = query.gte('created_at', new Date(Date.now() - 86400000).toISOString())
      }
      const data = await resultOrThrow(query)
      const rows = data.map((record) => {
        let payload = normalizePublicRecord(key, record.payload, record.user_id, userId)
        if (key === 'cats' && payload && typeof payload === 'object') {
          payload = { ...payload, trackingId: record.id }
        }
        if (key === 'fd' && Array.isArray(payload) && !payload[4]) {
          payload = [...payload, record.created_at.slice(0, 10)]
        }
        if (key === 'fp' && payload && typeof payload === 'object') {
          payload = { ...payload, authorId: record.user_id, __rowId: record.id }
        } else if (key === 'stories' && payload && typeof payload === 'object') {
          payload = {
            ...payload,
            me: record.user_id === userId ? 1 : 0,
            authorId: record.user_id,
            createdAt: payload.createdAt ?? record.created_at,
            __rowId: record.id,
          }
        } else if (key === 'interactions' && payload && typeof payload === 'object') {
          payload = {
            ...payload,
            type: payload.type ?? payload.kind,
            authorName: payload.authorName ?? payload.name ?? '',
            createdAt: payload.createdAt ?? record.created_at,
            userId: record.user_id,
            __rowId: record.id,
          }
        }
        bindId(payload, record.id, record.user_id)
        return payload
      })
      signatures.set(key, JSON.stringify(rows))
      return [key, rows]
    }),
  )

  const profile = await resultOrThrow(
    db.from('profiles').select('full_name,phone,avatar_url').eq('id', userId).maybeSingle(),
  )
  const preferences = await resultOrThrow(
    db.from('user_preferences').select('payload').eq('user_id', userId).maybeSingle(),
  )
  const savedPreferences = preferences?.payload ?? {}
  return {
    collections: Object.fromEntries(collectionEntries),
    preferences: {
      ...savedPreferences,
      fullName: profile?.full_name ?? savedPreferences.fullName ?? '',
      phone: profile?.phone ?? savedPreferences.phone ?? '',
      profilePhoto: profile?.avatar_url ?? savedPreferences.profilePhoto ?? null,
    },
  }
}

export async function insertCatLocation(userId, catId, point) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum mengirim lokasi.')
  const { latitude, longitude, accuracy, batteryPercent } = point
  await resultOrThrow(
    client().from('cat_locations').insert({
      user_id: userId,
      cat_id: catId,
      latitude,
      longitude,
      accuracy,
      battery_percent: batteryPercent,
    }),
  )
}

export async function loadLatestCatLocation(userId, catId) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum membaca lokasi.')
  return resultOrThrow(
    client()
      .from('cat_locations')
      .select('id,user_id,cat_id,latitude,longitude,accuracy,battery_percent,created_at')
      .eq('user_id', userId)
      .eq('cat_id', catId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  )
}

export async function loadTodayCatLocations(userId, catId, start, end) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum membaca riwayat.')
  return resultOrThrow(
    client()
      .from('cat_locations')
      .select('id,user_id,cat_id,latitude,longitude,accuracy,battery_percent,created_at')
      .eq('user_id', userId)
      .eq('cat_id', catId)
      .gte('created_at', start)
      .lt('created_at', end)
      .order('created_at', { ascending: false }),
  )
}

export function subscribeToCatLocations(userId, onInsert, onStatus) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum berlangganan lokasi.')
  const channel = client()
    .channel(`cat-locations-${userId}-${crypto.randomUUID()}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'cat_locations',
        filter: `user_id=eq.${userId}`,
      },
      (payload) => onInsert(payload.new),
    )
    .subscribe(onStatus)
  return channel
}

export async function removeCatLocationsSubscription(channel) {
  const status = await client().removeChannel(channel)
  if (status !== 'ok') throw new Error(`Berhenti berlangganan lokasi gagal (${status}).`)
}

export async function createTrackerCredentials(trackerCode) {
  if (!trackerCode) throw new Error('Kode pelacak wajib diisi.')
  const { data, error } = await client().rpc('rotate_tracker_token', {
    p_tracker_code: trackerCode,
  })
  if (error) throw new Error(error.message)
  if (!data) throw new Error('Token pelacak tidak dapat dibuat.')
  return data
}

export async function insertTrackerLocation(trackerCode, token, point) {
  if (!trackerCode || !token) throw new Error('Kode atau token pelacak tidak valid.')
  const { latitude, longitude, accuracy } = point
  const { data, error } = await client().rpc('insert_tracker_location', {
    p_tracker_code: trackerCode,
    p_token: token,
    p_latitude: latitude,
    p_longitude: longitude,
    p_altitude: point.altitude ?? 0,
    p_accuracy: accuracy ?? 0,
  })
  if (error) throw new Error(error.message)
  return data
}

export async function loadTrackerHistory(trackerCode, token, limit = 100) {
  if (!trackerCode || !token) throw new Error('Kode atau token pelacak tidak valid.')
  const { data, error } = await client().rpc('get_tracker_history', {
    p_tracker_code: trackerCode,
    p_token: token,
    p_limit: limit,
  })
  if (error) throw new Error(error.message)
  return data ?? []
}

export async function subscribeToTrackerLocations(trackerCode, onInsert, onStatus) {
  if (!trackerCode) throw new Error('Kode pelacak wajib diisi.')
  await client().realtime.setAuth()
  return client()
    .channel(`tracker:${trackerCode}`, { config: { private: true } })
    .on('broadcast', { event: 'INSERT' }, (payload) => {
      const row = payload?.new
      if (row?.tracker_code === trackerCode) onInsert(row)
    })
    .subscribe(onStatus)
}

export async function removeTrackerLocationsSubscription(channel) {
  const status = await client().removeChannel(channel)
  if (status !== 'ok') throw new Error(`Berhenti berlangganan lokasi pelacak gagal (${status}).`)
}

export async function insertCommunityInteraction(userId, payload, rowId = crypto.randomUUID()) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum menyimpan.')
  await resultOrThrow(
    client().from('community_interactions').insert({ id: rowId, user_id: userId, payload }),
  )
  return rowId
}

export async function deleteCommunityLikes(userId, postId) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum menyimpan.')
  const db = client()
  const records = await resultOrThrow(
    db.from('community_interactions').select('id,payload').eq('user_id', userId),
  )
  const ids = records
    .filter(({ payload }) =>
      payload?.postId === postId &&
      (payload.type ?? payload.kind) === 'like' &&
      payload.active !== false,
    )
    .map(({ id }) => id)
  if (!ids.length) return
  await resultOrThrow(db.from('community_interactions').delete().eq('user_id', userId).in('id', ids))
}

export async function deleteCommentLikes(userId, commentId) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum menyimpan.')
  const db = client()
  const records = await resultOrThrow(
    db.from('community_interactions').select('id,payload').eq('user_id', userId),
  )
  const ids = records
    .filter(({ payload }) =>
      payload?.commentId === commentId &&
      (payload.type ?? payload.kind) === 'comment_like',
    )
    .map(({ id }) => id)
  if (!ids.length) return
  await resultOrThrow(db.from('community_interactions').delete().eq('user_id', userId).in('id', ids))
}

export async function deleteSavePost(userId, postId) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum menyimpan.')
  const db = client()
  const records = await resultOrThrow(
    db.from('community_interactions').select('id,payload').eq('user_id', userId),
  )
  const ids = records
    .filter(({ payload }) =>
      payload?.postId === postId &&
      (payload.type ?? payload.kind) === 'save_post',
    )
    .map(({ id }) => id)
  if (!ids.length) return
  await resultOrThrow(db.from('community_interactions').delete().eq('user_id', userId).in('id', ids))
}

export async function insertStory(userId, storyId, payload) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum menyimpan.')
  await resultOrThrow(
    client().from('stories').insert({ id: storyId, user_id: userId, payload }),
  )
}

export async function deleteStory(userId, storyId) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum menghapus.')
  await resultOrThrow(
    client().from('stories').delete().eq('id', storyId).eq('user_id', userId),
  )
}

export async function loadDirectMessages(userId, otherUserId) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum membaca pesan.')
  const db = client()
  const columns = 'id,sender_id,receiver_id,message,sender_name,receiver_name,created_at'
  const query = () =>
    db.from('direct_messages').select(columns).order('created_at', { ascending: false }).limit(500)
  const [sent, received] = await Promise.all([
    resultOrThrow(
      otherUserId
        ? query().eq('sender_id', userId).eq('receiver_id', otherUserId)
        : query().eq('sender_id', userId),
    ),
    resultOrThrow(
      otherUserId
        ? query().eq('sender_id', otherUserId).eq('receiver_id', userId)
        : query().eq('receiver_id', userId),
    ),
  ])
  return [...sent, ...received]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .slice(-500)
    .map(({ id, sender_id, receiver_id, message, sender_name, receiver_name, created_at }) => ({
      senderId: sender_id,
      senderName: sender_name,
      recipientId: receiver_id,
      recipientName: receiver_name,
      text: message,
      createdAt: created_at,
      __rowId: id,
    }))
}

export async function sendDirectMessage(userId, payload) {
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum mengirim pesan.')
  if (payload.senderId !== userId || !payload.recipientId || payload.recipientId === userId) {
    throw new Error('Penerima pesan tidak valid.')
  }
  const record = await resultOrThrow(
    client()
      .from('direct_messages')
      .insert({
        sender_id: userId,
        receiver_id: payload.recipientId,
        message: payload.text,
        sender_name: payload.senderName,
        receiver_name: payload.recipientName,
        created_at: payload.createdAt,
      })
      .select('id,created_at')
      .single(),
  )
  return { ...payload, createdAt: record.created_at, __rowId: record.id }
}

async function saveCollection(userId, collection, table, values) {
  const db = client()
  const ownValues = values.filter((value) => {
    const ownerId = value !== null && typeof value === 'object' ? objectOwners.get(value) : null
    return !sharedCollections.has(collection) || !ownerId || ownerId === userId
  })
  const rows = ownValues.map((payload, index) => {
    const id = getId(collection, payload, index)
    if (payload !== null && typeof payload === 'object') objectOwners.set(payload, userId)
    return { id, user_id: userId, payload }
  })
  const signature = JSON.stringify(rows.map(({ payload }) => payload))
  if (signatures.get(collection) === signature) return

  if (rows.length) {
    await resultOrThrow(db.from(table).upsert(rows, { onConflict: 'id' }))
  }
  let remove = db.from(table).delete().eq('user_id', userId)
  if (rows.length) remove = remove.not('id', 'in', `(${rows.map(({ id }) => `"${id}"`).join(',')})`)
  await resultOrThrow(remove)
  signatures.set(collection, signature)
}

export async function persistAppData(userId, state) {
  const db = client()
  if (profileUserId !== userId) throw new Error('Sesi Supabase berubah. Muat ulang data sebelum menyimpan.')
  await Promise.all(
    Object.entries(tableFor)
      .filter(([key]) => key !== 'interactions' && key !== 'stories')
      .map(([key, table]) =>
        saveCollection(userId, key, table, Array.isArray(state[key]) ? state[key] : []),
      ),
  )
  const { budget, waterMap, fullName, phone, profilePhoto } = state.preferences
  const preferencePayload = { ...state.preferences, budget, waterMap, fullName, phone, profilePhoto }
  const preferenceSignature = JSON.stringify(preferencePayload)
  if (signatures.get('preferences') !== preferenceSignature) {
    await resultOrThrow(
      db.from('user_preferences').upsert({
        user_id: userId,
        payload: preferencePayload,
        updated_at: new Date().toISOString(),
      }),
    )
    await resultOrThrow(
      db.from('profiles').upsert({
        id: userId,
        full_name: fullName,
        phone,
        avatar_url: profilePhoto,
        updated_at: new Date().toISOString(),
      }),
    )
    signatures.set('preferences', preferenceSignature)
  }
}
