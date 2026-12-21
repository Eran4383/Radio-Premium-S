import { useRef, useEffect, useCallback } from 'react';
import Hls from 'hls.js';
import { Station, EqPreset, CustomEqSettings, StationTrackInfo } from '../types';

interface AudioEngineProps {
  status: string;
  station: Station | null;
  volume: number;
  eqPreset: EqPreset;
  customEqSettings: CustomEqSettings;
  shouldUseProxy: boolean;
  onPlayerEvent: (event: any) => void;
  setFrequencyData: (data: Uint8Array) => void;
  isPlaying: boolean;
  trackInfo: StationTrackInfo | null;
  onPlay: () => void;
  onPause: () => void;
  onNext: () => void;
  onPrev: () => void;
}

export const useAudioEngine = ({
  status,
  station,
  volume,
  onPlayerEvent,
  trackInfo,
  onPlay,
  onPause,
  onNext,
  onPrev,
}: AudioEngineProps) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const lastTimeUpdateRef = useRef<number>(Date.now());
  const recoveryAttemptRef = useRef<number>(0);
  const watchdogIntervalRef = useRef<number | null>(null);

  const statusRef = useRef(status);
  statusRef.current = status;
  const shouldPlayRef = useRef(false);
  shouldPlayRef.current = status === 'LOADING' || status === 'PLAYING';

  const isBypass = !!(station?.stationuuid?.startsWith('100fm-') || 
                     station?.url_resolved?.includes('streamgates.net'));

  const handlePlayError = useCallback((e: any, context: string) => {
    if (!shouldPlayRef.current) return;

    const errorName = e?.name || '';
    const errorMessage = e?.message || String(e);
    const isAbort = errorName === 'AbortError' || errorMessage.includes('interrupted');
    const isNotAllowed = errorName === 'NotAllowedError' || 
                         errorMessage.includes('user didn\'t interact') || 
                         errorMessage.includes('interaction');

    if (isAbort) {
      console.debug(`${context} play() request was interrupted (normal behavior).`);
    } else if (isNotAllowed) {
      console.warn(`${context} play() blocked by browser policy. User interaction required.`);
      onPlayerEvent({ type: 'AUTOPLAY_BLOCKED' });
    } else {
      console.warn(`${context} play() failed:`, errorMessage);
      onPlayerEvent({ 
        type: 'STREAM_ERROR', 
        payload: "לא ניתן לנגן את התחנה." 
      });
    }
  }, [onPlayerEvent]);

  const attemptRecovery = useCallback(() => {
    if (!shouldPlayRef.current) return;

    const rawUrl = (station?.url_resolved || '').trim();
    if (!audioRef.current || !station || !rawUrl || recoveryAttemptRef.current >= 3) {
      if (recoveryAttemptRef.current >= 3 || !rawUrl) {
        onPlayerEvent({ type: 'STREAM_ERROR', payload: "החיבור נכשל סופית" });
      }
      return;
    }

    recoveryAttemptRef.current += 1;
    lastTimeUpdateRef.current = Date.now();

    const audio = audioRef.current;
    audio.removeAttribute('crossOrigin');
    audio.src = `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}retry=${Date.now()}`;
    audio.load();
    if (!shouldPlayRef.current) return;
    audio.play().catch(e => handlePlayError(e, 'Recovery'));
  }, [station, onPlayerEvent, handlePlayError]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !station) return;

    const destroyHls = () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };

    const playDirectUrl = (targetUrl: string, contextLabel: string, allowHttpsFallback: boolean) => {
      audio.removeAttribute('crossOrigin');
      if (audio.src !== targetUrl || audio.error) {
        audio.src = targetUrl;
      } else {
        // Force fresh live connection when resuming a paused live radio stream
        audio.load();
      }
      if (!shouldPlayRef.current) return;

      audio.play().catch((e) => {
        if (!shouldPlayRef.current) return;
        const msg = e?.message || String(e);
        const isNotSupported =
          e?.name === 'NotSupportedError' || msg.includes('no supported source');

        if (
          allowHttpsFallback &&
          isNotSupported &&
          targetUrl.toLowerCase().startsWith('http://') &&
          typeof window !== 'undefined' &&
          window.location.protocol === 'https:'
        ) {
          const upgradedUrl = targetUrl.replace(/^http:\/\//i, 'https://');
          playDirectUrl(upgradedUrl, `${contextLabel} (HTTPS)`, false);
          return;
        }
        handlePlayError(e, contextLabel);
      });
    };

    const playAudio = async () => {
      const streamUrl = (station.url_resolved || '').trim();
      if (!streamUrl) {
        onPlayerEvent({ type: 'STREAM_ERROR', payload: "כתובת השידור חסרה." });
        return;
      }

      // Always tear down any prior HLS session before starting
      destroyHls();

      // Bypass logic for 100FM / Streamgates - Direct playback without HLS
      if (isBypass) {
        playDirectUrl(streamUrl, 'Standard (Bypass)', true);
        return;
      }

      // Standard HLS/Direct logic for other stations
      const isHls = streamUrl.toLowerCase().includes('.m3u8');

      if (isHls && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
        });
        hlsRef.current = hls;
        hls.loadSource(streamUrl);
        hls.attachMedia(audio);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!shouldPlayRef.current || hlsRef.current !== hls) return;
          audio.play().catch(e => handlePlayError(e, 'HLS'));
        });
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (!shouldPlayRef.current || hlsRef.current !== hls) return;
          if (data.fatal) {
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
            else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
            else onPlayerEvent({ type: 'STREAM_ERROR', payload: "שגיאה בטעינת הזרם." });
          }
        });
      } else {
        playDirectUrl(streamUrl, 'Standard', true);
      }
    };

    if (status === 'LOADING') {
      playAudio();
    } else if (status === 'PAUSED' || status === 'IDLE' || status === 'ERROR') {
      destroyHls();
      audio.pause();
    }
  }, [status, station, onPlayerEvent, isBypass, handlePlayError]);

  useEffect(() => {
    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [station?.stationuuid]);

  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume; }, [volume]);
  
  useEffect(() => {
    if (!('mediaSession' in navigator) || !station) return;

    const buildArtwork = (): MediaImage[] => {
      const rawFavicon = station.favicon?.trim();
      if (
        rawFavicon &&
        (/^https:\/\//i.test(rawFavicon) ||
          /^data:image\//i.test(rawFavicon) ||
          rawFavicon.startsWith('/'))
      ) {
        return [{ src: rawFavicon, sizes: '256x256' }];
      }
      if (typeof window !== 'undefined') {
        return [{ src: `${window.location.origin}/icon_premium_s.svg`, sizes: 'any', type: 'image/svg+xml' }];
      }
      return [];
    };

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${station.name}${trackInfo?.program ? ` | ${trackInfo.program}` : ''}`,
        artist: trackInfo?.current || 'רדיו פרימיום S',
        album: 'שידור חי',
        artwork: buildArtwork(),
      });
    } catch {
      // Ignore MediaMetadata errors on unsupported browsers/inputs
    }

    const safeSetHandler = (action: MediaSessionAction, handler: (() => void) | null) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Some browsers do not support every MediaSession action (e.g., 'stop')
      }
    };

    safeSetHandler('play', onPlay);
    safeSetHandler('pause', onPause);
    safeSetHandler('stop', onPause);
    safeSetHandler('nexttrack', onPrev);
    safeSetHandler('previoustrack', onNext);

    const syncPlaybackState = () => {
      try {
        const s = statusRef.current;
        navigator.mediaSession.playbackState =
          s === 'PLAYING' || s === 'LOADING'
            ? 'playing'
            : s === 'PAUSED'
            ? 'paused'
            : 'none';
      } catch {
        // Ignore
      }
    };

    syncPlaybackState();
    document.addEventListener('visibilitychange', syncPlaybackState);
    return () => {
      document.removeEventListener('visibilitychange', syncPlaybackState);
    };
  }, [station, status, trackInfo, onPlay, onPause, onNext, onPrev]);

  useEffect(() => {
    const clearWatchdog = () => { if (watchdogIntervalRef.current) { clearInterval(watchdogIntervalRef.current); watchdogIntervalRef.current = null; } };
    const audio = audioRef.current;
    if (status === 'PLAYING') {
      clearWatchdog();
      lastTimeUpdateRef.current = Date.now();
      recoveryAttemptRef.current = 0;

      const handleTimeUpdate = () => {
        lastTimeUpdateRef.current = Date.now();
      };

      if (audio) {
        audio.addEventListener('timeupdate', handleTimeUpdate);
        audio.addEventListener('playing', handleTimeUpdate);
      }

      watchdogIntervalRef.current = window.setInterval(() => {
        if (statusRef.current !== 'PLAYING') return;
        const timeSinceLastUpdate = Date.now() - lastTimeUpdateRef.current;
        if (timeSinceLastUpdate > 10000) {
          console.warn(`Watchdog triggered: No audio progress for ${timeSinceLastUpdate}ms. Attempting recovery...`);
          attemptRecovery();
        }
      }, 5000);

      return () => {
        clearWatchdog();
        if (audio) {
          audio.removeEventListener('timeupdate', handleTimeUpdate);
          audio.removeEventListener('playing', handleTimeUpdate);
        }
      };
    } else {
      clearWatchdog();
      recoveryAttemptRef.current = 0;
    }
    return clearWatchdog;
  }, [status, attemptRecovery]);

  const handleAudioPlaying = useCallback(() => {
    if (!shouldPlayRef.current) {
      audioRef.current?.pause();
      return;
    }
    onPlayerEvent({ type: 'STREAM_STARTED' });
  }, [onPlayerEvent]);

  const handleAudioPause = useCallback(() => {
    if (statusRef.current === 'PLAYING') {
      onPlayerEvent({ type: 'STREAM_PAUSED' });
    }
  }, [onPlayerEvent]);

  const handleAudioStalled = useCallback(() => {
    if (!shouldPlayRef.current) return;
    attemptRecovery();
  }, [attemptRecovery]);

  const handleAudioError = useCallback(() => {
    if (!shouldPlayRef.current) return;
    onPlayerEvent({ type: 'STREAM_ERROR', payload: "שגיאה בניגון התחנה." });
  }, [onPlayerEvent]);

  return {
    audioRef,
    attemptRecovery,
    handleAudioPlaying,
    handleAudioPause,
    handleAudioStalled,
    handleAudioError,
  };
};
