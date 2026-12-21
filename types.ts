
import type { User as FirebaseUser } from 'firebase/auth';

export type User = FirebaseUser;

export interface Station {
  stationuuid: string;
  name: string;
  aliases?: string[];
  url_resolved: string;
  favicon: string;
  tags: string;
  countrycode: string;
  codec: string;
  bitrate: number;
  sliders?: { audio: string; info: string }[];
}

export interface StationTrackInfo {
    program: string | null;
    current: string | null;
    next: string | null;
}

export interface SmartPlaylistItem {
    artist: string;
    name: string;
    timestamp: number; // Unix timestamp in seconds
    before: number;
}

export interface ArchivedNonHttpsStation {
    id: string;
    station: Station;
    deletedAt: number;
    reason: string;
    deletedBy?: string | null;
    lastCheckedAt?: number;
}

export interface StationAdminMeta {
    archivedNonHttps: ArchivedNonHttpsStation[];
    ignoredDuplicatePairs: string[];
    lastBulkCheckAt: number | null;
}

export const THEMES = ['dark', 'light', 'blue', 'sunset', 'forest', 'ocean', 'rose', 'matrix'] as const;
export type Theme = typeof THEMES[number];

export const EQ_PRESET_KEYS = ['flat', 'bassBoost', 'vocalBoost', 'rock', 'movie', 'custom'] as const;
export type EqPreset = typeof EQ_PRESET_KEYS[number];

export interface CustomEqSettings {
  bass: number;
  mid: number;
  treble: number;
}

export const EQ_PRESETS: Record<Exclude<EqPreset, 'custom'>, { bass: number; mid: number; treble: number }> = {
  flat: { bass: 0, mid: 0, treble: 0 },
  bassBoost: { bass: 6, mid: -2, treble: -2 },
  vocalBoost: { bass: -2, mid: 4, treble: 2 },
  rock: { bass: 4, mid: -3, treble: 4 },
  movie: { bass: 3, mid: 2, treble: 1 },
};

export const EQ_PRESET_LABELS: Record<EqPreset, string> = {
  flat: 'רגיל',
  bassBoost: 'הגברת בס',
  vocalBoost: 'הגברת קולות',
  rock: 'רוק',
  movie: 'סרט',
  custom: 'מותאם אישית',
};

export const VISUALIZER_STYLES = ['bars', 'wave', 'pulse', 'spectrum', 'aurora', 'rings', 'static', 'vortex', 'speaker', 'galaxy', 'equalizer'] as const;
export type VisualizerStyle = typeof VISUALIZER_STYLES[number];

export const VISUALIZER_STYLE_LABELS: Record<VisualizerStyle, string> = {
    bars: 'עמודות',
    wave: 'גל קול',
    pulse: 'פעימה',
    spectrum: 'ספקטרום',
    aurora: 'זוהר צפוני',
    rings: 'טבעות',
    static: 'חשמל סטטי',
    vortex: 'מערבולת',
    speaker: 'רמקול',
    galaxy: 'גלקסיה',
    equalizer: 'אקולייזר',
};

export const GRID_SIZES = [0, 1, 2, 3, 4, 5] as const;
export type GridSize = typeof GRID_SIZES[number]; // 0=Micro, 1=Smallest, 5=Largest

export type SortOrder = 'priority' | 'name_asc' | 'name_desc' | 'custom' | 'category_style' | 'category_identity' | 'category_region' | 'category_nameStructure' | 'category_percent100';

export enum StationFilter {
  All = 'הכל',
  Favorites = 'מועדפים',
}

// --- Keyboard Shortcuts Types ---
export type KeyAction = 
    | 'playPause' 
    | 'volumeUp' 
    | 'volumeDown' 
    | 'toggleMute'
    | 'nextStation' 
    | 'prevStation' 
    | 'toggleFullscreen'
    | 'eqFlat'
    | 'eqBassBoost'
    | 'eqVocalBoost'
    | 'eqRock'
    | 'eqMovie'
    | 'eqCustom';

export type KeyMap = Record<KeyAction, string[]>;

export const KEY_ACTION_LABELS: Record<KeyAction, string> = {
    playPause: 'נגן / השהה',
    volumeUp: 'הגבר עוצמה',
    volumeDown: 'הנמך עוצמה',
    toggleMute: 'השתק / בטל השתקה',
    nextStation: 'תחנה הבאה (ימינה)',
    prevStation: 'תחנה קודמת (שמאלה)',
    toggleFullscreen: 'מסך מלא',
    eqFlat: 'EQ: רגיל (0)',
    eqBassBoost: 'EQ: בס (1)',
    eqVocalBoost: 'EQ: קולות (2)',
    eqRock: 'EQ: רוק (3)',
    eqMovie: 'EQ: סרט (4)',
    eqCustom: 'EQ: מותאם (5)',
};

export const DIM_LEVELS = ['light', 'balanced', 'deep', 'warm', 'custom'] as const;
export type DimLevel = typeof DIM_LEVELS[number];

export type DimWakeMode = 'singleTap' | 'doubleTap';

export const DEVICE_MODES = ['auto', 'mobile', 'tablet', 'desktop'] as const;
export type DeviceMode = typeof DEVICE_MODES[number];
export type DetectedDeviceType = 'mobile' | 'tablet' | 'desktop';

export const DEVICE_MODE_LABELS: Record<DeviceMode, string> = {
    auto: 'אוטומטי',
    mobile: 'טלפון',
    tablet: 'טאבלט',
    desktop: 'מחשב',
};

export const DETECTED_DEVICE_LABELS: Record<DetectedDeviceType, string> = {
    mobile: 'טלפון',
    tablet: 'טאבלט',
    desktop: 'מחשב',
};

export interface DeviceSignature {
    platform: string;
    screenBucket: string;
    touchCapable: boolean;
    userAgentFamily: string;
}

export const DEVICE_SCOPED_SETTING_KEYS = [
    'eqPreset',
    'customEqSettings',
    'isWakeLockEnabled',
    'isPixelShiftEnabled',
    'autoDimSeconds',
    'dimLevel',
    'dimOpacity',
    'dimWakeMode',
    'emergencyTimeoutMinutes',
    'deviceMode',
    'gridSize',
    'isNowPlayingVisualizerEnabled',
    'isPlayerBarVisualizerEnabled',
    'visualizerStyle',
    'isStatusIndicatorEnabled',
    'isVolumeControlVisible',
    'showNextSong',
    'isMarqueeProgramEnabled',
    'isMarqueeCurrentTrackEnabled',
    'isMarqueeNextTrackEnabled',
    'marqueeSpeed',
    'marqueeDelay',
] as const;

export type DeviceScopedSettingKey = typeof DEVICE_SCOPED_SETTING_KEYS[number];

export type DeviceScopedSettings = Pick<AllSettings, DeviceScopedSettingKey>;

export type DeviceTypeDefaults = Record<DetectedDeviceType, Partial<DeviceScopedSettings>>;

export interface DeviceProfile {
    id: string;
    name: string;
    deviceType: DetectedDeviceType;
    signature: DeviceSignature;
    createdAt: number;
    lastSeenAt: number;
    overrides: Partial<DeviceScopedSettings>;
}

export type SettingsEditScope =
    | { kind: 'device'; deviceId: string }
    | { kind: 'type'; deviceType: DetectedDeviceType };

export interface SettingsSections {
    theme: boolean;
    eq: boolean;
    interface: boolean;
    screenProtection: boolean;
    shortcuts: boolean;
}

export type AllSettings = {
    favorites: string[];
    customOrder: string[];
    theme: Theme;
    eqPreset: EqPreset;
    customEqSettings: CustomEqSettings;
    volume: number;
    isNowPlayingVisualizerEnabled: boolean;
    isPlayerBarVisualizerEnabled: boolean;
    visualizerStyle: VisualizerStyle;
    isStatusIndicatorEnabled: boolean;
    isVolumeControlVisible: boolean;
    showNextSong: boolean;
    isWakeLockEnabled: boolean;
    isPixelShiftEnabled: boolean;
    autoDimSeconds: number;
    dimLevel: DimLevel;
    dimOpacity: number;
    dimWakeMode: DimWakeMode;
    emergencyTimeoutMinutes: number;
    deviceMode: DeviceMode;
    gridSize: GridSize;
    isMarqueeProgramEnabled: boolean;
    isMarqueeCurrentTrackEnabled: boolean;
    isMarqueeNextTrackEnabled: boolean;
    marqueeSpeed: number;
    marqueeDelay: number;
    filter: StationFilter;
    sortOrderAll: SortOrder;
    sortOrderFavorites: SortOrder;
    keyMap: KeyMap;
    settingsSections: SettingsSections;
    deviceTypeDefaults: DeviceTypeDefaults;
    deviceProfiles: Record<string, DeviceProfile>;
    customAvatarUrl?: string | null;
    customDisplayName?: string | null;
};
