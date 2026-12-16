import { Station } from './station';

export type PlayerStatus = 'IDLE' | 'LOADING' | 'PLAYING' | 'PAUSED' | 'ERROR';

export interface PlayerState {
  status: PlayerStatus;
  station: Station | null;
  error?: string;
}

export type PlayerAction =
  | { type: 'PLAY'; payload: Station }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'TOGGLE_PAUSE' }
  | { type: 'STREAM_STARTED' }
  | { type: 'STREAM_PAUSED' }
  | { type: 'STREAM_ERROR'; payload: string }
  | { type: 'SELECT_STATION'; payload: Station }
  | { type: 'AUTOPLAY_BLOCKED' };
