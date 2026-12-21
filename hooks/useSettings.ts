import { useState, useEffect, useRef, useCallback } from 'react';
import {
  AllSettings,
  BackupSlotSource,
  DETECTED_DEVICE_LABELS,
  DetectedDeviceType,
  DeviceProfile,
  DeviceScopedSettingKey,
  DeviceScopedSettings,
  MAX_MANUAL_BACKUP_SLOTS,
  SettingsBackupSlot,
  SettingsEditScope,
  SettingsSections,
} from '../types/settings';
import { User } from '../types/user';
import {
  saveUserSettings,
  saveUserSettingsPatch,
  addFavoriteInCloud,
  removeFavoriteInCloud,
  getUserSettingsResult,
  subscribeToUserSettings,
  settingsHaveConflict,
  normalizeSettings,
  buildBackupSnapshot,
  mergeFavoritesLists,
} from '../services/settingsService';
import {
  loadSettingsFromLocalStorage,
  saveSettingsToLocalStorage,
  saveUserSettingsCache,
  loadUserSettingsCache,
  hasUserSyncedBefore,
  setUserSyncedBefore,
} from '../services/storageService';
import {
  applyScopedUpdate,
  collectDeviceSignature,
  createDefaultDeviceName,
  detectFriendlyDeviceModelAsync,
  extractCustomOverridesForMigration,
  generateDeviceId,
  getStoredDeviceIdSync,
  isBrokenOrLegacyDeviceName,
  isCompatibleDeviceProfile,
  persistActiveDeviceId,
  rankRecoveryCandidates,
  recoverDeviceIdFromIndexedDB,
  resetAllDeviceOverrides,
  resetDeviceOverrideKey,
} from '../services/deviceProfileService';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline-readonly' | 'permission-denied';

export interface MergeModalState {
  isOpen: boolean;
  cloudFavoritesCount: number;
  localFavoritesCount: number;
  onMergeBoth: () => void;
  onDiscardLocal: () => void;
  onReplaceCloudWithLocal: () => void;
}

export interface DeviceRecoveryModalState {
  isOpen: boolean;
  candidates: { profile: DeviceProfile; score: number }[];
  suggestedName: string;
  detectedLabel: string;
}

const createSafetyBackupSlot = (
  settings: AllSettings,
  source: Exclude<BackupSlotSource, 'manual'>,
  name: string,
  deviceName?: string
): SettingsBackupSlot => {
  const snapshot = buildBackupSnapshot(settings);
  return {
    id: `bkp_safety_${Date.now()}`,
    slotIndex: -1,
    name,
    createdAt: Date.now(),
    favoritesCount: snapshot.favorites.length,
    deviceName,
    source,
    snapshot,
  };
};

const upsertSafetyBackup = (
  backups: SettingsBackupSlot[] | undefined,
  safetySlot: SettingsBackupSlot
): SettingsBackupSlot[] => {
  const manualOnly = (Array.isArray(backups) ? backups : []).filter((b) => b.slotIndex !== -1);
  return [safetySlot, ...manualOnly];
};

const mergeBackupsOnSync = (
  cloudBackups: SettingsBackupSlot[] | undefined,
  localBackups: SettingsBackupSlot[] | undefined
): SettingsBackupSlot[] => {
  const base = Array.isArray(cloudBackups) ? [...cloudBackups] : [];
  const usedSlots = new Set(base.map((b) => b.slotIndex));
  for (const item of Array.isArray(localBackups) ? localBackups : []) {
    if (!usedSlots.has(item.slotIndex)) {
      base.push(item);
      usedSlots.add(item.slotIndex);
    }
  }
  return base;
};

const cloneSettings = (settings: AllSettings): AllSettings => {
  return normalizeSettings(JSON.parse(JSON.stringify(settings)));
};

const EMPTY_MERGE_MODAL: MergeModalState = {
  isOpen: false,
  cloudFavoritesCount: 0,
  localFavoritesCount: 0,
  onMergeBoth: () => {},
  onDiscardLocal: () => {},
  onReplaceCloudWithLocal: () => {},
};

export const useSettings = (
  user: User | null,
  isAuthReady: boolean,
  detectedDevice: DetectedDeviceType
) => {
  const [allSettings, setAllSettings] = useState<AllSettings>(() => loadSettingsFromLocalStorage());
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(() => getStoredDeviceIdSync());
  const [isCloudSyncing, setIsCloudSyncing] = useState(false);
  const [isInitialSyncDone, setIsInitialSyncDone] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [updateStatus, setUpdateStatus] = useState<'idle' | 'checking' | 'downloading' | 'found' | 'not-found' | 'error'>('idle');
  const [mergeModal, setMergeModal] = useState<MergeModalState>(EMPTY_MERGE_MODAL);
  const [deviceRecoveryModal, setDeviceRecoveryModal] = useState<DeviceRecoveryModalState>({
    isOpen: false,
    candidates: [],
    suggestedName: '',
    detectedLabel: '',
  });

  const settingsRef = useRef(allSettings);
  const lastSyncedSettingsRef = useRef<AllSettings | null>(null);
  const isCloudWriteBlockedRef = useRef(false);
  const recoveryPromptedForUidRef = useRef<string | null>(null);
  const isResolvingIdentityRef = useRef(false);
  const prevUidRef = useRef<string | null>(null);
  const syncAttemptIdRef = useRef(0);

  useEffect(() => {
    settingsRef.current = allSettings;
  }, [allSettings]);

  // Reset sync state cleanly when user logs out or switches accounts
  useEffect(() => {
    const currentUid = user?.uid ?? null;
    if (prevUidRef.current && prevUidRef.current !== currentUid) {
      syncAttemptIdRef.current += 1;
      setIsInitialSyncDone(false);
      setIsCloudSyncing(false);
      setSyncStatus('idle');
      lastSyncedSettingsRef.current = null;
      isCloudWriteBlockedRef.current = false;
      recoveryPromptedForUidRef.current = null;
      setMergeModal(EMPTY_MERGE_MODAL);
      setDeviceRecoveryModal({ isOpen: false, candidates: [], suggestedName: '', detectedLabel: '' });
      if (!currentUid) {
        setAllSettings(loadSettingsFromLocalStorage());
      }
    }
    prevUidRef.current = currentUid;
  }, [user]);

  // Retry initial sync automatically when connectivity returns from offline-readonly mode
  useEffect(() => {
    if (!user || syncStatus !== 'offline-readonly') return;
    const handleOnline = () => {
      isCloudWriteBlockedRef.current = false;
      setIsInitialSyncDone(false);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [user, syncStatus]);

  // Cloud Initial Sync Logic
  useEffect(() => {
    if (!isAuthReady) return;
    if (!user) {
      setSyncStatus('idle');
      return;
    }
    if (isInitialSyncDone) return;

    const attemptId = ++syncAttemptIdRef.current;

    const syncSettings = async () => {
      setIsCloudSyncing(true);
      setSyncStatus('syncing');

      const result = await getUserSettingsResult(user.uid);
      if (attemptId !== syncAttemptIdRef.current) return;

      // 1) Network or permission error: NEVER overwrite cloud data!
      if (result.status === 'error') {
        isCloudWriteBlockedRef.current = true;
        setSyncStatus(result.permissionDenied ? 'permission-denied' : 'offline-readonly');
        const cached = loadUserSettingsCache(user.uid);
        if (cached) {
          const normalizedCache = normalizeSettings(cached);
          setAllSettings(normalizedCache);
          lastSyncedSettingsRef.current = normalizedCache;
        }
        setIsInitialSyncDone(true);
        setIsCloudSyncing(false);
        return;
      }

      // 2) Brand-new account document (confirmed does not exist in Firestore)
      if (result.status === 'not-found') {
        const cached = loadUserSettingsCache(user.uid);
        const initialAccountSettings = normalizeSettings(cached || loadSettingsFromLocalStorage());
        lastSyncedSettingsRef.current = initialAccountSettings;
        setAllSettings(initialAccountSettings);
        saveUserSettingsCache(user.uid, initialAccountSettings);

        const saveRes = await saveUserSettings(user.uid, initialAccountSettings);
        if (attemptId !== syncAttemptIdRef.current) return;

        if (!saveRes.success) {
          if (saveRes.permissionDenied) {
            isCloudWriteBlockedRef.current = true;
            setSyncStatus('permission-denied');
          } else {
            isCloudWriteBlockedRef.current = true;
            setSyncStatus('offline-readonly');
          }
        } else {
          isCloudWriteBlockedRef.current = false;
          setSyncStatus('synced');
          setUserSyncedBefore(user.uid, true);
        }

        setIsInitialSyncDone(true);
        setIsCloudSyncing(false);
        return;
      }

      // 3) Existing cloud document found
      const cloudSettings = normalizeSettings(result.data);
      saveUserSettingsCache(user.uid, cloudSettings);

      const syncedBefore = hasUserSyncedBefore(user.uid);
      const localSettings = normalizeSettings(settingsRef.current);

      if (syncedBefore) {
        isCloudWriteBlockedRef.current = false;
        lastSyncedSettingsRef.current = cloudSettings;
        setAllSettings(cloudSettings);
        setSyncStatus('synced');
        setIsInitialSyncDone(true);
        setIsCloudSyncing(false);
        return;
      }

      // On first sign-in on this browser: if local has no favorites while cloud has favorites,
      // adopt cloud directly so a fresh browser can never wipe an account's favorites.
      const localHasFavorites = (localSettings.favorites?.length || 0) > 0;
      const cloudHasFavorites = (cloudSettings.favorites?.length || 0) > 0;
      const hasConflict =
        settingsHaveConflict(localSettings, cloudSettings) &&
        (localHasFavorites || !cloudHasFavorites);

      if (!hasConflict) {
        isCloudWriteBlockedRef.current = false;
        lastSyncedSettingsRef.current = cloudSettings;
        setAllSettings(cloudSettings);
        saveUserSettingsCache(user.uid, cloudSettings);
        setUserSyncedBefore(user.uid, true);
        setSyncStatus('synced');
        setIsInitialSyncDone(true);
        setIsCloudSyncing(false);
        return;
      }

      // Real conflict with local favorites present: let user choose explicitly
      setMergeModal({
        isOpen: true,
        cloudFavoritesCount: cloudSettings.favorites.length,
        localFavoritesCount: localSettings.favorites.length,
        onMergeBoth: async () => {
          const mergedFavorites = mergeFavoritesLists(cloudSettings.favorites, localSettings.favorites);
          const mergedSettings: AllSettings = {
            ...cloudSettings,
            favorites: mergedFavorites,
            customOrder: cloudSettings.customOrder.length > 0 ? cloudSettings.customOrder : localSettings.customOrder,
            deviceProfiles: {
              ...cloudSettings.deviceProfiles,
              ...localSettings.deviceProfiles,
            },
            backups: mergeBackupsOnSync(cloudSettings.backups, localSettings.backups),
          };
          lastSyncedSettingsRef.current = mergedSettings;
          setAllSettings(mergedSettings);
          saveUserSettingsCache(user.uid, mergedSettings);
          const res = await saveUserSettings(user.uid, mergedSettings);
          if (!res.success) {
            isCloudWriteBlockedRef.current = true;
            setSyncStatus(res.permissionDenied ? 'permission-denied' : 'offline-readonly');
          } else {
            isCloudWriteBlockedRef.current = false;
            setSyncStatus('synced');
            setUserSyncedBefore(user.uid, true);
          }
          setMergeModal(EMPTY_MERGE_MODAL);
          setIsInitialSyncDone(true);
          setIsCloudSyncing(false);
        },
        onDiscardLocal: () => {
          isCloudWriteBlockedRef.current = false;
          lastSyncedSettingsRef.current = cloudSettings;
          setAllSettings(cloudSettings);
          saveUserSettingsCache(user.uid, cloudSettings);
          setUserSyncedBefore(user.uid, true);
          setSyncStatus('synced');
          setMergeModal(EMPTY_MERGE_MODAL);
          setIsInitialSyncDone(true);
          setIsCloudSyncing(false);
        },
        onReplaceCloudWithLocal: async () => {
          // Always preserve the previous cloud state in the automatic safety slot before replacing
          const safetySlot = createSafetyBackupSlot(
            cloudSettings,
            'auto-guard',
            'לפני החלפה מהמכשיר'
          );
          const nextSettings: AllSettings = {
            ...localSettings,
            deviceProfiles: {
              ...cloudSettings.deviceProfiles,
              ...localSettings.deviceProfiles,
            },
            backups: upsertSafetyBackup(
              mergeBackupsOnSync(cloudSettings.backups, localSettings.backups),
              safetySlot
            ),
          };
          lastSyncedSettingsRef.current = nextSettings;
          setAllSettings(nextSettings);
          saveUserSettingsCache(user.uid, nextSettings);
          const res = await saveUserSettings(user.uid, nextSettings);
          if (!res.success) {
            isCloudWriteBlockedRef.current = true;
            setSyncStatus(res.permissionDenied ? 'permission-denied' : 'offline-readonly');
          } else {
            isCloudWriteBlockedRef.current = false;
            setSyncStatus('synced');
            setUserSyncedBefore(user.uid, true);
          }
          setMergeModal(EMPTY_MERGE_MODAL);
          setIsInitialSyncDone(true);
          setIsCloudSyncing(false);
        },
      });
    };

    syncSettings();
  }, [user, isAuthReady, isInitialSyncDone]);

  // Real-time Firestore listener so multiple open devices stay in sync
  useEffect(() => {
    if (!user || !isInitialSyncDone || isCloudSyncing || mergeModal.isOpen || isCloudWriteBlockedRef.current) {
      return;
    }

    const unsubscribe = subscribeToUserSettings(
      user.uid,
      (rawRemote) => {
        const remoteSettings = normalizeSettings(rawRemote);
        const remoteJson = JSON.stringify(remoteSettings);
        const currentJson = JSON.stringify(settingsRef.current);

        lastSyncedSettingsRef.current = remoteSettings;
        saveUserSettingsCache(user.uid, remoteSettings);
        setSyncStatus('synced');

        if (remoteJson !== currentJson) {
          setAllSettings(remoteSettings);
        }
      },
      (permissionDenied) => {
        if (permissionDenied) {
          isCloudWriteBlockedRef.current = true;
          setSyncStatus('permission-denied');
        } else {
          setSyncStatus('offline-readonly');
        }
      }
    );

    return () => unsubscribe();
  }, [user, isInitialSyncDone, isCloudSyncing, mergeModal.isOpen]);

  // Persistent Device Identity Resolution & Post-Reset Recovery
  useEffect(() => {
    if (!isAuthReady) return;
    if (user && (!isInitialSyncDone || isCloudSyncing || mergeModal.isOpen)) return;
    if (isResolvingIdentityRef.current) return;

    let cancelled = false;

    const resolveDeviceIdentity = async () => {
      isResolvingIdentityRef.current = true;
      try {
        let candidateId = activeDeviceId || getStoredDeviceIdSync();
        if (!candidateId) {
          candidateId = await recoverDeviceIdFromIndexedDB();
        }
        if (cancelled) return;

        const profiles = settingsRef.current.deviceProfiles || {};
        const currentSig = collectDeviceSignature();
        const existing = candidateId ? profiles[candidateId] : undefined;

        if (candidateId && existing && isCompatibleDeviceProfile(existing, detectedDevice, currentSig)) {
          if (activeDeviceId !== candidateId) {
            setActiveDeviceId(candidateId);
          }
          await persistActiveDeviceId(candidateId);
          if (cancelled) return;

          const now = Date.now();
          const isStale = now - (existing.lastSeenAt || 0) > 600_000;
          const needsNameUpgrade = isBrokenOrLegacyDeviceName(existing.name);
          const upgradedModelName = needsNameUpgrade
            ? await detectFriendlyDeviceModelAsync(detectedDevice)
            : null;
          if (cancelled) return;

          if (isStale || existing.deviceType !== detectedDevice || (upgradedModelName && upgradedModelName !== existing.name)) {
            setAllSettings(prev => {
              const target = prev.deviceProfiles?.[candidateId!];
              if (!target) return prev;
              const nextName =
                upgradedModelName && isBrokenOrLegacyDeviceName(target.name)
                  ? createDefaultDeviceName(detectedDevice, prev.deviceProfiles, upgradedModelName, target.id)
                  : target.name;
              return {
                ...prev,
                deviceProfiles: {
                  ...prev.deviceProfiles,
                  [candidateId!]: {
                    ...target,
                    name: nextName,
                    deviceType: detectedDevice,
                    signature: currentSig,
                    lastSeenAt: now,
                  },
                },
              };
            });
          }
          return;
        }

        // Missing, unknown, or incompatible local deviceId:
        const detectedModel = await detectFriendlyDeviceModelAsync(detectedDevice);
        if (cancelled) return;

        const ranked = rankRecoveryCandidates(profiles, detectedDevice, currentSig);
        const typeLabel = DETECTED_DEVICE_LABELS[detectedDevice];
        const detectedLabel =
          detectedModel && detectedModel !== typeLabel
            ? `${typeLabel} · ${detectedModel}`
            : typeLabel;

        if (user && ranked.length > 0 && recoveryPromptedForUidRef.current !== user.uid) {
          recoveryPromptedForUidRef.current = user.uid;
          setDeviceRecoveryModal({
            isOpen: true,
            candidates: ranked,
            suggestedName: createDefaultDeviceName(detectedDevice, profiles, detectedModel),
            detectedLabel,
          });
          return;
        }

        // First device of this type/OS or offline/guest mode: auto-register profile cleanly
        const newId = !candidateId || profiles[candidateId] ? generateDeviceId() : candidateId;
        const now = Date.now();
        await persistActiveDeviceId(newId);
        if (cancelled) return;

        setActiveDeviceId(newId);
        setAllSettings(prev => {
          const prevProfiles = prev.deviceProfiles || {};
          if (prevProfiles[newId]) return prev;
          const isFirstProfileEver = Object.keys(prevProfiles).length === 0;
          const newProfile: DeviceProfile = {
            id: newId,
            name: createDefaultDeviceName(detectedDevice, prevProfiles, detectedModel),
            deviceType: detectedDevice,
            signature: currentSig,
            createdAt: now,
            lastSeenAt: now,
            overrides: isFirstProfileEver ? extractCustomOverridesForMigration(prev) : {},
          };
          return {
            ...prev,
            deviceProfiles: {
              ...prevProfiles,
              [newId]: newProfile,
            },
          };
        });
      } finally {
        isResolvingIdentityRef.current = false;
      }
    };

    resolveDeviceIdentity();

    return () => {
      cancelled = true;
    };
  }, [
    isAuthReady,
    user,
    isInitialSyncDone,
    isCloudSyncing,
    mergeModal.isOpen,
    activeDeviceId,
    detectedDevice,
  ]);

  const confirmRecoveryProfile = useCallback(async (profileId: string) => {
    const sig = collectDeviceSignature();
    const target = settingsRef.current.deviceProfiles?.[profileId];
    if (!target || !isCompatibleDeviceProfile(target, detectedDevice, sig)) {
      setDeviceRecoveryModal({ isOpen: false, candidates: [], suggestedName: '', detectedLabel: '' });
      return;
    }
    const now = Date.now();
    await persistActiveDeviceId(profileId);
    setActiveDeviceId(profileId);
    setAllSettings(prev => {
      const currentTarget = prev.deviceProfiles?.[profileId];
      if (!currentTarget) return prev;
      return {
        ...prev,
        deviceProfiles: {
          ...prev.deviceProfiles,
          [profileId]: {
            ...currentTarget,
            deviceType: detectedDevice,
            signature: sig,
            lastSeenAt: now,
          },
        },
      };
    });
    setDeviceRecoveryModal({ isOpen: false, candidates: [], suggestedName: '', detectedLabel: '' });
  }, [detectedDevice]);

  const createNewRecoveryProfile = useCallback(async (customName: string) => {
    const newId = generateDeviceId();
    const sig = collectDeviceSignature();
    const now = Date.now();
    await persistActiveDeviceId(newId);
    setActiveDeviceId(newId);
    setAllSettings(prev => {
      const prevProfiles = prev.deviceProfiles || {};
      const finalName = customName.trim() || createDefaultDeviceName(detectedDevice, prevProfiles);
      const newProfile: DeviceProfile = {
        id: newId,
        name: finalName,
        deviceType: detectedDevice,
        signature: sig,
        createdAt: now,
        lastSeenAt: now,
        overrides: {},
      };
      return {
        ...prev,
        deviceProfiles: {
          ...prevProfiles,
          [newId]: newProfile,
        },
      };
    });
    setDeviceRecoveryModal({ isOpen: false, candidates: [], suggestedName: '', detectedLabel: '' });
  }, [detectedDevice]);

  // Persistence: diffed field-level patch writes to Firestore + always-fresh per-uid local mirror
  useEffect(() => {
    if (!user) {
      saveSettingsToLocalStorage(allSettings);
      return;
    }

    if (!isInitialSyncDone || isCloudSyncing || mergeModal.isOpen) {
      return;
    }

    saveUserSettingsCache(user.uid, allSettings);

    if (isCloudWriteBlockedRef.current) {
      return;
    }

    const prevSynced = lastSyncedSettingsRef.current;
    if (prevSynced && JSON.stringify(allSettings) === JSON.stringify(prevSynced)) {
      return;
    }

    const snapshotToCommit = cloneSettings(allSettings);
    lastSyncedSettingsRef.current = snapshotToCommit;

    saveUserSettingsPatch(user.uid, prevSynced, snapshotToCommit).then((res) => {
      if (!res.success) {
        if (res.permissionDenied) {
          isCloudWriteBlockedRef.current = true;
          setSyncStatus('permission-denied');
        } else {
          setSyncStatus('offline-readonly');
        }
      } else {
        setSyncStatus('synced');
      }
    });
  }, [allSettings, user, isCloudSyncing, isInitialSyncDone, mergeModal.isOpen]);

  // Atomic favorite operations (arrayUnion / arrayRemove) so concurrent devices cannot clobber each other
  const addFavorite = useCallback((uuid: string) => {
    if (!uuid) return;
    setAllSettings((prev) => {
      if (prev.favorites.includes(uuid)) return prev;
      const nextFavs = [...prev.favorites, uuid];
      if (lastSyncedSettingsRef.current && user && isInitialSyncDone && !isCloudWriteBlockedRef.current) {
        lastSyncedSettingsRef.current = {
          ...lastSyncedSettingsRef.current,
          favorites: nextFavs,
        };
      }
      return { ...prev, favorites: nextFavs };
    });

    if (user && isInitialSyncDone && !isCloudWriteBlockedRef.current) {
      addFavoriteInCloud(user.uid, uuid).then((res) => {
        if (!res.success) {
          if (res.permissionDenied) {
            isCloudWriteBlockedRef.current = true;
            setSyncStatus('permission-denied');
          } else {
            setSyncStatus('offline-readonly');
          }
        } else {
          setSyncStatus('synced');
        }
      });
    }
  }, [user, isInitialSyncDone]);

  const removeFavorite = useCallback((uuid: string) => {
    if (!uuid) return;
    setAllSettings((prev) => {
      if (!prev.favorites.includes(uuid)) return prev;
      const nextFavs = prev.favorites.filter((id) => id !== uuid);
      if (lastSyncedSettingsRef.current && user && isInitialSyncDone && !isCloudWriteBlockedRef.current) {
        lastSyncedSettingsRef.current = {
          ...lastSyncedSettingsRef.current,
          favorites: nextFavs,
        };
      }
      return { ...prev, favorites: nextFavs };
    });

    if (user && isInitialSyncDone && !isCloudWriteBlockedRef.current) {
      removeFavoriteInCloud(user.uid, uuid).then((res) => {
        if (!res.success) {
          if (res.permissionDenied) {
            isCloudWriteBlockedRef.current = true;
            setSyncStatus('permission-denied');
          } else {
            setSyncStatus('offline-readonly');
          }
        } else {
          setSyncStatus('synced');
        }
      });
    }
  }, [user, isInitialSyncDone]);

  // 5-Slot Manual Backup & Restore System (+ automatic safety slot -1)
  const saveBackupToSlot = useCallback((slotIndex: number, customName?: string) => {
    if (slotIndex < 0 || slotIndex >= MAX_MANUAL_BACKUP_SLOTS) return;
    setAllSettings((prev) => {
      const existingList = Array.isArray(prev.backups) ? prev.backups : [];
      const existingSlot = existingList.find((b) => b.slotIndex === slotIndex);
      const snapshot = buildBackupSnapshot(prev);
      const activeDeviceName = activeDeviceId ? prev.deviceProfiles?.[activeDeviceId]?.name : undefined;
      const resolvedName =
        customName?.trim() ||
        existingSlot?.name ||
        `גיבוי ${slotIndex + 1}`;
      const newSlot: SettingsBackupSlot = {
        id: `bkp_${slotIndex}_${Date.now()}`,
        slotIndex,
        name: resolvedName,
        createdAt: Date.now(),
        favoritesCount: snapshot.favorites.length,
        deviceName: activeDeviceName,
        source: 'manual',
        snapshot,
      };
      const others = existingList.filter((b) => b.slotIndex !== slotIndex);
      return {
        ...prev,
        backups: [...others, newSlot],
      };
    });
  }, [activeDeviceId]);

  const renameBackupSlot = useCallback((slotIndex: number, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setAllSettings((prev) => {
      const existingList = Array.isArray(prev.backups) ? prev.backups : [];
      const hasSlot = existingList.some((b) => b.slotIndex === slotIndex);
      if (!hasSlot) return prev;
      return {
        ...prev,
        backups: existingList.map((b) =>
          b.slotIndex === slotIndex ? { ...b, name: trimmed } : b
        ),
      };
    });
  }, []);

  const deleteBackupSlot = useCallback((slotIndex: number) => {
    setAllSettings((prev) => {
      const existingList = Array.isArray(prev.backups) ? prev.backups : [];
      if (!existingList.some((b) => b.slotIndex === slotIndex)) return prev;
      return {
        ...prev,
        backups: existingList.filter((b) => b.slotIndex !== slotIndex),
      };
    });
  }, []);

  const restoreBackupSlot = useCallback((slotId: string): { ok: boolean; favoritesCount?: number } => {
    const current = settingsRef.current;
    const existingList = Array.isArray(current.backups) ? current.backups : [];
    const target = existingList.find((b) => b.id === slotId);
    if (!target) return { ok: false };

    setAllSettings((prev) => {
      const prevBackups = Array.isArray(prev.backups) ? prev.backups : [];
      const activeDeviceName = activeDeviceId ? prev.deviceProfiles?.[activeDeviceId]?.name : undefined;
      const safetySlot = createSafetyBackupSlot(
        prev,
        'pre-restore',
        'לפני השחזור האחרון',
        activeDeviceName
      );
      const nextBackups = upsertSafetyBackup(prevBackups, safetySlot);
      const snap = target.snapshot;

      return normalizeSettings({
        ...prev,
        favorites: [...snap.favorites],
        customOrder: [...snap.customOrder],
        sortOrderAll: snap.sortOrderAll,
        sortOrderFavorites: snap.sortOrderFavorites,
        theme: snap.theme,
        keyMap: { ...snap.keyMap },
        deviceTypeDefaults: {
          mobile: { ...(snap.deviceTypeDefaults?.mobile || {}) },
          tablet: { ...(snap.deviceTypeDefaults?.tablet || {}) },
          desktop: { ...(snap.deviceTypeDefaults?.desktop || {}) },
        },
        deviceProfiles: snap.deviceProfiles ? { ...snap.deviceProfiles } : {},
        customDisplayName: snap.customDisplayName ?? prev.customDisplayName ?? null,
        backups: nextBackups,
      });
    });

    return { ok: true, favoritesCount: target.snapshot.favorites.length };
  }, [activeDeviceId]);

  const updateSettings = (updater: (prev: AllSettings) => AllSettings) => {
    setAllSettings(updater);
  };

  const updateScopedSettings = useCallback(
    (scope: SettingsEditScope, partial: Partial<DeviceScopedSettings>) => {
      setAllSettings(prev => applyScopedUpdate(prev, scope, partial));
    },
    []
  );

  const resetScopedOverrideKey = useCallback((deviceId: string, key: DeviceScopedSettingKey) => {
    setAllSettings(prev => resetDeviceOverrideKey(prev, deviceId, key));
  }, []);

  const resetScopedAllOverrides = useCallback((deviceId: string) => {
    setAllSettings(prev => resetAllDeviceOverrides(prev, deviceId));
  }, []);

  const renameDeviceProfile = useCallback((deviceId: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setAllSettings(prev => {
      const target = prev.deviceProfiles?.[deviceId];
      if (!target) return prev;
      return {
        ...prev,
        deviceProfiles: {
          ...prev.deviceProfiles,
          [deviceId]: {
            ...target,
            name: trimmed,
          },
        },
      };
    });
  }, []);

  const deleteDeviceProfile = useCallback((deviceId: string) => {
    if (deviceId === activeDeviceId) return;
    setAllSettings(prev => {
      if (!prev.deviceProfiles?.[deviceId]) return prev;
      const nextProfiles = { ...prev.deviceProfiles };
      delete nextProfiles[deviceId];
      return {
        ...prev,
        deviceProfiles: nextProfiles,
      };
    });
  }, [activeDeviceId]);

  const switchActiveDeviceProfile = useCallback(async (profileId: string) => {
    await confirmRecoveryProfile(profileId);
  }, [confirmRecoveryProfile]);

  const handleToggleSettingsSection = (section: keyof SettingsSections) => {
    setAllSettings(prev => ({
      ...prev,
      settingsSections: {
        ...prev.settingsSections,
        [section]: !prev.settingsSections[section],
      },
    }));
  };

  const handleManualUpdateCheck = useCallback(async () => {
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.ready) {
      setUpdateStatus('error');
      setTimeout(() => setUpdateStatus('idle'), 3000);
      return;
    }
    setUpdateStatus('checking');
    try {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
      setTimeout(() => {
        setUpdateStatus(cs => (cs === 'checking' ? 'not-found' : cs));
        if (updateStatus === 'not-found') setTimeout(() => setUpdateStatus('idle'), 3000);
      }, 5000);
    } catch {
      setUpdateStatus('error');
      setTimeout(() => setUpdateStatus('idle'), 3000);
    }
  }, [updateStatus]);

  return {
    allSettings,
    setAllSettings,
    updateSettings,
    activeDeviceId,
    isCloudSyncing,
    syncStatus,
    mergeModal,
    setMergeModal,
    deviceRecoveryModal,
    confirmRecoveryProfile,
    createNewRecoveryProfile,
    updateScopedSettings,
    resetScopedOverrideKey,
    resetScopedAllOverrides,
    renameDeviceProfile,
    deleteDeviceProfile,
    switchActiveDeviceProfile,
    handleToggleSettingsSection,
    updateStatus,
    handleManualUpdateCheck,
    addFavorite,
    removeFavorite,
    backups: allSettings.backups || [],
    saveBackupToSlot,
    renameBackupSlot,
    deleteBackupSlot,
    restoreBackupSlot,
  };
};
