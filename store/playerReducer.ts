import { PlayerState, PlayerAction } from '../types/player';

export const initialPlayerState: PlayerState = {
  status: 'IDLE',
  station: null,
};

export function playerReducer(state: PlayerState, action: PlayerAction): PlayerState {
  switch (action.type) {
    case 'SELECT_STATION':
      if (state.station?.stationuuid === action.payload.stationuuid) {
        if (state.status === 'PLAYING' || state.status === 'LOADING') return { ...state, status: 'PAUSED' };
        else if (state.status === 'PAUSED' || state.status === 'ERROR' || state.status === 'IDLE') return { ...state, status: 'LOADING', error: undefined };
      }
      return { status: 'LOADING', station: action.payload, error: undefined };
    case 'PLAY':
      return { ...state, status: 'LOADING', station: action.payload, error: undefined };
    case 'PAUSE':
      if (state.status === 'IDLE') return state;
      return { ...state, status: 'PAUSED' };
    case 'RESUME':
      if ((state.status === 'PAUSED' || state.status === 'ERROR' || state.status === 'IDLE') && state.station) {
        return { ...state, status: 'LOADING', error: undefined };
      }
      return state;
    case 'TOGGLE_PAUSE':
      if (state.status === 'PLAYING' || state.status === 'LOADING') return { ...state, status: 'PAUSED' };
      if ((state.status === 'PAUSED' || state.status === 'ERROR' || state.status === 'IDLE') && state.station) {
        return { ...state, status: 'LOADING', error: undefined };
      }
      return state;
    case 'STREAM_STARTED':
      if (state.status === 'PAUSED' || state.status === 'IDLE') return state;
      return { ...state, status: 'PLAYING', error: undefined };
    case 'STREAM_PAUSED':
      if (state.status === 'LOADING') return state;
      return { ...state, status: 'PAUSED' };
    case 'STREAM_ERROR':
      if (state.status === 'PAUSED' || state.status === 'IDLE') return state;
      return { ...state, status: 'ERROR', error: action.payload };
    case 'AUTOPLAY_BLOCKED':
      return { ...state, status: 'PAUSED', error: undefined };
    default:
      return state;
  }
}
