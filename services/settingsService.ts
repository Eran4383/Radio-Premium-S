import { 
  doc, 
  getDoc, 
  setDoc,
  updateDoc,
  onSnapshot,
  arrayUnion,
  arrayRemove,
  serverTimestamp,
  collection,
  getDocs,
  deleteDoc,
  deleteField
} from 'firebase/firestore';
import { auth, db } from './firebaseConfig';
import {
  AllSettings,
  DIM_LEVELS,
  DEVICE_MODES,
  DETECTED_DEVICE_LABELS,
  DetectedDeviceType,
  DeviceProfile,
  DeviceTypeDefaults,
  MAX_MANUAL_BACKUP_SLOTS,
  SettingsBackupSlot,
  SettingsBackupSnapshot,
  StationFilter,
} from '../types/settings';
import { defaultSettings } from '../store/initialSettings';
import { Station, StationAdminMeta } from '../types/station';

const ADMINS_COLLECTION = 'admins';
const APP_DATA_COLLECTION = 'app_data';
const STATIONS_DOC_ID = 'stations_list';
const ADMIN_META_LOCAL_KEY = 'radio_admin_meta_v1';

const stripUndefinedDeep = <T>(val: T): T => {
  if (Array.isArray(val)) {
    return val.map(stripUndefinedDeep) as unknown as T;
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return val;
};

export interface SaveSettingsResult {
  success: boolean;
  permissionDenied?: boolean;
}

const isPermissionDeniedError = (error: unknown): boolean => {
  const err = error as { code?: string; message?: string } | null;
  return (
    err?.code === 'permission-denied' ||
    (typeof err?.message === 'string' && err.message.includes('Missing or insufficient permissions'))
  );
};

export type FetchUserSettingsResult =
  | { status: 'found'; data: AllSettings }
  | { status: 'not-found' }
  | { status: 'error'; permissionDenied: boolean; error: unknown };

const isNotFoundDocError = (error: unknown): boolean => {
  const err = error as { code?: string } | null;
  return err?.code === 'not-found';
};

export const saveUserSettings = async (userId: string, settings: AllSettings): Promise<SaveSettingsResult> => {
  if (!userId || auth.currentUser?.uid !== userId) {
    return { success: false };
  }
  const userDocRef = doc(db, 'users', userId);
  try {
    const payload = stripUndefinedDeep({ ...settings });
    await setDoc(userDocRef, { ...payload, lastUpdated: serverTimestamp() }, { merge: true });
    return { success: true };
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      return { success: false, permissionDenied: true };
    }
    console.warn("Could not save user settings to Firestore:", error);
    return { success: false };
  }
};

export const saveUserSettingsPatch = async (
  userId: string,
  prev: AllSettings | null,
  next: AllSettings,
  options?: { skipFavorites?: boolean }
): Promise<SaveSettingsResult> => {
  if (!userId || auth.currentUser?.uid !== userId) {
    return { success: false };
  }
  if (!prev) {
    return saveUserSettings(userId, next);
  }

  const patch: Record<string, unknown> = {};
  const keys = Array.from(
    new Set([...Object.keys(prev), ...Object.keys(next)])
  ) as (keyof AllSettings)[];

  for (const key of keys) {
    if (options?.skipFavorites && key === 'favorites') continue;

    const prevVal = prev[key];
    const nextVal = next[key];
    if (JSON.stringify(prevVal) === JSON.stringify(nextVal)) continue;

    if (key === 'deviceProfiles') {
      const prevProfiles = prev.deviceProfiles || {};
      const nextProfiles = next.deviceProfiles || {};
      const profileIds = Array.from(
        new Set([...Object.keys(prevProfiles), ...Object.keys(nextProfiles)])
      );
      const hasUnsafeKey = profileIds.some((id) => id.includes('.') || !id);
      if (hasUnsafeKey) {
        patch.deviceProfiles = stripUndefinedDeep(nextProfiles);
      } else {
        for (const id of profileIds) {
          if (JSON.stringify(prevProfiles[id]) === JSON.stringify(nextProfiles[id])) continue;
          if (!(id in nextProfiles)) {
            patch[`deviceProfiles.${id}`] = deleteField();
          } else {
            patch[`deviceProfiles.${id}`] = stripUndefinedDeep(nextProfiles[id]);
          }
        }
      }
    } else if (nextVal === undefined) {
      patch[key] = deleteField();
    } else {
      patch[key] = stripUndefinedDeep(nextVal);
    }
  }

  if (Object.keys(patch).length === 0) {
    return { success: true };
  }

  patch.lastUpdated = serverTimestamp();

  const userDocRef = doc(db, 'users', userId);
  try {
    await updateDoc(userDocRef, patch);
    return { success: true };
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      return { success: false, permissionDenied: true };
    }
    if (isNotFoundDocError(error)) {
      return saveUserSettings(userId, next);
    }
    console.warn("Could not patch user settings in Firestore:", error);
    return { success: false };
  }
};

export const addFavoriteInCloud = async (userId: string, uuid: string): Promise<SaveSettingsResult> => {
  if (!userId || !uuid || auth.currentUser?.uid !== userId) {
    return { success: false };
  }
  const userDocRef = doc(db, 'users', userId);
  try {
    await updateDoc(userDocRef, {
      favorites: arrayUnion(uuid),
      lastUpdated: serverTimestamp(),
    });
    return { success: true };
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      return { success: false, permissionDenied: true };
    }
    console.warn("Could not add favorite in Firestore:", error);
    return { success: false };
  }
};

export const removeFavoriteInCloud = async (userId: string, uuid: string): Promise<SaveSettingsResult> => {
  if (!userId || !uuid || auth.currentUser?.uid !== userId) {
    return { success: false };
  }
  const userDocRef = doc(db, 'users', userId);
  try {
    await updateDoc(userDocRef, {
      favorites: arrayRemove(uuid),
      lastUpdated: serverTimestamp(),
    });
    return { success: true };
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      return { success: false, permissionDenied: true };
    }
    console.warn("Could not remove favorite in Firestore:", error);
    return { success: false };
  }
};

export const getUserSettingsResult = async (userId: string): Promise<FetchUserSettingsResult> => {
  if (!userId) return { status: 'error', permissionDenied: false, error: new Error('Missing userId') };
  const userDocRef = doc(db, 'users', userId);
  try {
    const docSnap = await getDoc(userDocRef);
    if (docSnap.exists()) {
      const data = { ...docSnap.data() };
      delete data.lastUpdated;
      return { status: 'found', data: data as AllSettings };
    }
    return { status: 'not-found' };
  } catch (error) {
    const permissionDenied = isPermissionDeniedError(error);
    if (permissionDenied) {
      console.warn("Firestore read permission denied for user settings.");
    } else {
      console.warn("Error fetching user settings from Firestore:", error);
    }
    return { status: 'error', permissionDenied, error };
  }
};

export const getUserSettings = async (userId: string): Promise<AllSettings | null> => {
  const res = await getUserSettingsResult(userId);
  return res.status === 'found' ? res.data : null;
};

export const subscribeToUserSettings = (
  userId: string,
  onRemoteUpdate: (data: AllSettings) => void,
  onError?: (permissionDenied: boolean, error: unknown) => void
): (() => void) => {
  const userDocRef = doc(db, 'users', userId);
  return onSnapshot(
    userDocRef,
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites || !snapshot.exists()) return;
      const raw = { ...snapshot.data() };
      delete raw.lastUpdated;
      onRemoteUpdate(raw as AllSettings);
    },
    (error) => {
      const permissionDenied = isPermissionDeniedError(error);
      onError?.(permissionDenied, error);
    }
  );
};

export const checkAdminRole = async (email: string): Promise<boolean> => {
    if (!email) return false;
    try {
        const normalizedEmail = email.toLowerCase();
        const docRef = doc(db, ADMINS_COLLECTION, normalizedEmail);
        const docSnap = await getDoc(docRef);
        return docSnap.exists();
    } catch (error) {
        console.error("Error checking admin role:", error);
        return false;
    }
};

export const fetchAdmins = async (): Promise<string[]> => {
    try {
        const querySnapshot = await getDocs(collection(db, ADMINS_COLLECTION));
        return querySnapshot.docs.map(doc => doc.id);
    } catch (error) {
        console.error("Error fetching admins:", error);
        return [];
    }
};

export const addAdmin = async (email: string) => {
    const normalizedEmail = email.toLowerCase();
    await setDoc(doc(db, ADMINS_COLLECTION, normalizedEmail), {
        addedAt: serverTimestamp(),
        role: 'admin'
    });
    return true;
};

export const removeAdmin = async (email: string) => {
    const normalizedEmail = email.toLowerCase();
    await deleteDoc(doc(db, ADMINS_COLLECTION, normalizedEmail));
    return true;
};

export const fetchCustomStations = async (): Promise<Station[] | null> => {
    try {
        const docRef = doc(db, APP_DATA_COLLECTION, STATIONS_DOC_ID);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
            const data = docSnap.data();
            return Array.isArray(data.stations) ? (data.stations as Station[]) : null;
        }
        return null;
    } catch (error) {
        console.error("Error fetching custom stations:", error);
        return null;
    }
};

export const saveCustomStations = async (stations: Station[]) => {
    const docRef = doc(db, APP_DATA_COLLECTION, STATIONS_DOC_ID);
    const sanitizedStations = stripUndefinedDeep(stations);
    await setDoc(docRef, { 
        stations: sanitizedStations,
        updatedAt: serverTimestamp() 
    }, { merge: true });
    return true;
};

export const resetStationsInFirestore = async () => {
    const docRef = doc(db, APP_DATA_COLLECTION, STATIONS_DOC_ID);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists() && docSnap.data()?.adminMeta) {
        await setDoc(docRef, { stations: deleteField(), updatedAt: serverTimestamp() }, { merge: true });
    } else {
        await deleteDoc(docRef);
    }
    return true;
};

const EMPTY_ADMIN_META: StationAdminMeta = {
    archivedNonHttps: [],
    ignoredDuplicatePairs: [],
    lastBulkCheckAt: null,
};

const normalizeAdminMeta = (raw: any): StationAdminMeta => ({
    archivedNonHttps: Array.isArray(raw?.archivedNonHttps) ? raw.archivedNonHttps : [],
    ignoredDuplicatePairs: Array.isArray(raw?.ignoredDuplicatePairs) ? raw.ignoredDuplicatePairs : [],
    lastBulkCheckAt: typeof raw?.lastBulkCheckAt === 'number' ? raw.lastBulkCheckAt : null,
});

export const getLocalStationAdminMeta = (): StationAdminMeta => {
    try {
        const raw = localStorage.getItem(ADMIN_META_LOCAL_KEY);
        if (!raw) return EMPTY_ADMIN_META;
        return normalizeAdminMeta(JSON.parse(raw));
    } catch {
        return EMPTY_ADMIN_META;
    }
};

export const fetchStationAdminMeta = async (): Promise<StationAdminMeta> => {
    const local = getLocalStationAdminMeta();
    try {
        const docRef = doc(db, APP_DATA_COLLECTION, STATIONS_DOC_ID);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists() && docSnap.data()?.adminMeta) {
            const cloud = normalizeAdminMeta(docSnap.data().adminMeta);
            try {
                localStorage.setItem(ADMIN_META_LOCAL_KEY, JSON.stringify(cloud));
            } catch {}
            return cloud;
        }
    } catch (error) {
        console.warn("Could not fetch admin meta from Firestore, using local cache:", error);
    }
    return local;
};

export const saveStationAdminMeta = async (meta: StationAdminMeta): Promise<boolean> => {
    const cleanMeta = stripUndefinedDeep(normalizeAdminMeta(meta));
    try {
        localStorage.setItem(ADMIN_META_LOCAL_KEY, JSON.stringify(cleanMeta));
    } catch {}
    try {
        const docRef = doc(db, APP_DATA_COLLECTION, STATIONS_DOC_ID);
        await setDoc(docRef, {
            adminMeta: cleanMeta,
            adminMetaUpdatedAt: serverTimestamp(),
        }, { merge: true });
        return true;
    } catch (error) {
        console.warn("Could not save admin meta to Firestore:", error);
        return false;
    }
};

const normalizeBackupSnapshot = (raw: any): SettingsBackupSnapshot | null => {
  if (!raw || typeof raw !== 'object') return null;
  const rawTypeDefaults = raw.deviceTypeDefaults || {};
  return {
    favorites: Array.isArray(raw.favorites) ? raw.favorites.filter((x: unknown): x is string => typeof x === 'string') : [],
    customOrder: Array.isArray(raw.customOrder) ? raw.customOrder.filter((x: unknown): x is string => typeof x === 'string') : [],
    sortOrderAll: raw.sortOrderAll || defaultSettings.sortOrderAll,
    sortOrderFavorites: raw.sortOrderFavorites || defaultSettings.sortOrderFavorites,
    theme: raw.theme || defaultSettings.theme,
    keyMap: { ...defaultSettings.keyMap, ...(raw.keyMap || {}) },
    deviceTypeDefaults: {
      mobile: { ...defaultSettings.deviceTypeDefaults.mobile, ...(rawTypeDefaults.mobile || {}) },
      tablet: { ...defaultSettings.deviceTypeDefaults.tablet, ...(rawTypeDefaults.tablet || {}) },
      desktop: { ...defaultSettings.deviceTypeDefaults.desktop, ...(rawTypeDefaults.desktop || {}) },
    },
    deviceProfiles: raw.deviceProfiles && typeof raw.deviceProfiles === 'object' ? raw.deviceProfiles : {},
    customDisplayName: typeof raw.customDisplayName === 'string' && raw.customDisplayName.trim() ? raw.customDisplayName.trim() : null,
  };
};

export const normalizeBackups = (raw: unknown): SettingsBackupSlot[] => {
  if (!Array.isArray(raw)) return [];
  const valid: SettingsBackupSlot[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const snapshot = normalizeBackupSnapshot(obj.snapshot);
    if (!snapshot) continue;
    const slotIndex = typeof obj.slotIndex === 'number' ? obj.slotIndex : -1;
    if (slotIndex < -1 || slotIndex >= MAX_MANUAL_BACKUP_SLOTS) continue;
    const source =
      obj.source === 'manual' || obj.source === 'pre-restore' || obj.source === 'auto-guard'
        ? obj.source
        : slotIndex === -1
        ? 'auto-guard'
        : 'manual';
    valid.push({
      id: typeof obj.id === 'string' && obj.id ? obj.id : `bkp_${slotIndex}_${Date.now()}`,
      slotIndex,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `גיבוי ${slotIndex + 1}`,
      createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
      favoritesCount: Array.isArray(snapshot.favorites) ? snapshot.favorites.length : 0,
      deviceName: typeof obj.deviceName === 'string' && obj.deviceName.trim() ? obj.deviceName.trim() : undefined,
      source,
      snapshot,
    });
  }
  return valid;
};

export const buildBackupSnapshot = (settings: AllSettings): SettingsBackupSnapshot => {
  return stripUndefinedDeep({
    favorites: Array.isArray(settings.favorites) ? [...settings.favorites] : [],
    customOrder: Array.isArray(settings.customOrder) ? [...settings.customOrder] : [],
    sortOrderAll: settings.sortOrderAll,
    sortOrderFavorites: settings.sortOrderFavorites,
    theme: settings.theme,
    keyMap: { ...settings.keyMap },
    deviceTypeDefaults: {
      mobile: { ...(settings.deviceTypeDefaults?.mobile || {}) },
      tablet: { ...(settings.deviceTypeDefaults?.tablet || {}) },
      desktop: { ...(settings.deviceTypeDefaults?.desktop || {}) },
    },
    deviceProfiles: settings.deviceProfiles ? { ...settings.deviceProfiles } : {},
    customDisplayName: settings.customDisplayName ?? null,
  });
};

export const mergeFavoritesLists = (primary: string[], secondary: string[]): string[] => {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const id of [...(primary || []), ...(secondary || [])]) {
    if (typeof id === 'string' && id && !seen.has(id)) {
      seen.add(id);
      merged.push(id);
    }
  }
  return merged;
};

export const normalizeSettings = (raw: any): AllSettings => {
  if (!raw) return defaultSettings;

  const rawTypeDefaults = raw.deviceTypeDefaults || {};
  const deviceTypeDefaults: DeviceTypeDefaults = {
    mobile: { ...defaultSettings.deviceTypeDefaults.mobile, ...(rawTypeDefaults.mobile || {}) },
    tablet: { ...defaultSettings.deviceTypeDefaults.tablet, ...(rawTypeDefaults.tablet || {}) },
    desktop: { ...defaultSettings.deviceTypeDefaults.desktop, ...(rawTypeDefaults.desktop || {}) },
  };

  const normalizedProfiles: Record<string, DeviceProfile> = {};
  if (raw.deviceProfiles && typeof raw.deviceProfiles === 'object') {
    for (const [id, profile] of Object.entries(raw.deviceProfiles as Record<string, any>)) {
      if (!profile || typeof profile !== 'object') continue;
      const validType: DetectedDeviceType =
        profile.deviceType === 'mobile' || profile.deviceType === 'tablet' || profile.deviceType === 'desktop'
          ? profile.deviceType
          : 'mobile';
      const rawName = typeof profile.name === 'string' ? profile.name.trim() : '';
      const isBrokenName = !rawName || /^(?:undefined|null)(?:[\s_-]*\d+)?$/i.test(rawName);
      const normalizedCasingName = rawName.replace(/^WIN(10|11|8\.1|8|7)(_\d+)?$/, 'Win$1$2');
      normalizedProfiles[id] = {
        id: typeof profile.id === 'string' && profile.id ? profile.id : id,
        name: isBrokenName ? (DETECTED_DEVICE_LABELS[validType] || 'מכשיר') : normalizedCasingName,
        deviceType: validType,
        signature: {
          platform: typeof profile.signature?.platform === 'string' ? profile.signature.platform : 'unknown',
          screenBucket: typeof profile.signature?.screenBucket === 'string' ? profile.signature.screenBucket : '0x0',
          touchCapable: Boolean(profile.signature?.touchCapable),
          userAgentFamily: typeof profile.signature?.userAgentFamily === 'string' ? profile.signature.userAgentFamily : 'Browser',
        },
        createdAt: typeof profile.createdAt === 'number' ? profile.createdAt : Date.now(),
        lastSeenAt: typeof profile.lastSeenAt === 'number' ? profile.lastSeenAt : Date.now(),
        overrides: profile.overrides && typeof profile.overrides === 'object' ? profile.overrides : {},
      };
    }
  }

  return {
    ...defaultSettings,
    ...raw,
    favorites: Array.isArray(raw.favorites) ? raw.favorites : defaultSettings.favorites,
    customOrder: Array.isArray(raw.customOrder) ? raw.customOrder : defaultSettings.customOrder,
    isWakeLockEnabled: typeof raw.isWakeLockEnabled === 'boolean' ? raw.isWakeLockEnabled : defaultSettings.isWakeLockEnabled,
    isPixelShiftEnabled: typeof raw.isPixelShiftEnabled === 'boolean' ? raw.isPixelShiftEnabled : defaultSettings.isPixelShiftEnabled,
    autoDimSeconds: typeof raw.autoDimSeconds === 'number' && raw.autoDimSeconds >= 0 ? raw.autoDimSeconds : defaultSettings.autoDimSeconds,
    dimLevel: DIM_LEVELS.includes(raw.dimLevel) ? raw.dimLevel : defaultSettings.dimLevel,
    dimOpacity: typeof raw.dimOpacity === 'number' && raw.dimOpacity >= 15 && raw.dimOpacity <= 80 ? Math.round(raw.dimOpacity) : defaultSettings.dimOpacity,
    dimWakeMode: raw.dimWakeMode === 'singleTap' || raw.dimWakeMode === 'doubleTap' ? raw.dimWakeMode : defaultSettings.dimWakeMode,
    emergencyTimeoutMinutes: typeof raw.emergencyTimeoutMinutes === 'number' && raw.emergencyTimeoutMinutes >= 0 ? raw.emergencyTimeoutMinutes : defaultSettings.emergencyTimeoutMinutes,
    deviceMode: DEVICE_MODES.includes(raw.deviceMode) ? raw.deviceMode : defaultSettings.deviceMode,
    gridSize: typeof raw.gridSize === 'number' && raw.gridSize >= 0 && raw.gridSize <= 5 ? raw.gridSize : defaultSettings.gridSize,
    settingsSections: { ...defaultSettings.settingsSections, ...raw.settingsSections },
    keyMap: { ...defaultSettings.keyMap, ...raw.keyMap },
    deviceTypeDefaults,
    deviceProfiles: normalizedProfiles,
    customAvatarUrl: typeof raw.customAvatarUrl === 'string' ? raw.customAvatarUrl : null,
    customDisplayName: typeof raw.customDisplayName === 'string' && raw.customDisplayName.trim() ? raw.customDisplayName.trim() : null,
    filter: raw.filter === StationFilter.Favorites || raw.filter === StationFilter.All ? raw.filter : defaultSettings.filter,
    backups: normalizeBackups(raw.backups),
  };
};

export const settingsHaveConflict = (local: AllSettings, cloud: AllSettings): boolean => {
  if (!cloud) return false;
  const localFavs = JSON.stringify([...(local.favorites || [])].sort());
  const cloudFavs = JSON.stringify([...(cloud.favorites || [])].sort());
  return localFavs !== cloudFavs;
};
