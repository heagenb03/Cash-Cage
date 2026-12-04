import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

/** The animated launch stage runs on native only. */
export function launchStageEnabled(os: string): boolean {
  return os === 'ios' || os === 'android';
}

type State = { active: boolean; ready: boolean };

let state: State = { active: launchStageEnabled(Platform.OS), ready: false };
const listeners = new Set<() => void>();

function set(next: State): void {
  if (next.active === state.active && next.ready === state.ready) return;
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useLaunchActive(): boolean {
  return useSyncExternalStore(subscribe, () => state.active);
}

export function useLaunchReady(): boolean {
  return useSyncExternalStore(subscribe, () => state.ready);
}

export function setLaunchReady(ready: boolean): void {
  set({ ...state, ready });
}

/** Ends the stage for good; nothing re-activates it. */
export function endLaunch(): void {
  set({ ...state, active: false });
}

export function resetLaunchStageForTests(active: boolean): void {
  state = { active, ready: false };
  listeners.forEach((l) => l());
}
