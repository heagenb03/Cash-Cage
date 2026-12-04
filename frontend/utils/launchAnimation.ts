/** Launch animation constants and the ready rule. Source units are the SVG's. */

export const LAUNCH_BG = '#0A0A0A';
export const LOGO_WIDTH_PT = 300;

/** Rim bounding box and centre, computed from the outer subpath. */
export const RIM_BOX = { x: 205.37, y: 916.24, w: 1512.83, h: 1762.71 } as const;
export const LOGO_CENTER = { x: 961.79, y: 1797.59 } as const;

export function logoScale(): number {
  return LOGO_WIDTH_PT / RIM_BOX.w;
}

/** Subpath 1 of clippath-3 in 1.svg (the diamond hole). */
export const HOLE_PATH =
  'M961.53,1018.04c-88.49,144.05-188.3,280.9-298.39,409.52-112.67,132.73-236.14,256.21-369.39,369.91,133.25,113.7,256.72,237.17,369.39,369.91,110.1,128.62,209.9,265.47,298.39,409.52,89-144.05,188.81-280.9,298.39-409.52,113.18-132.73,236.66-256.21,369.91-369.91-133.25-113.7-256.72-237.17-369.91-369.91-109.58-128.62-209.39-265.47-298.39-409.52h0Z';
/** Subpath 2 of clippath-3 in 1.svg (the outer rim). */
export const RIM_PATH =
  'M610.66,1382.8c119.36-139.94,226.88-290.16,321.03-449.13,3.09-5.14,7.2-9.26,12.35-12.86,16.46-9.26,38.07-4.12,47.33,12.35,94.66,158.97,202.19,309.2,321.55,449.65,119.36,139.94,250.55,269.58,392.54,387.91,1.54,1.03,3.09,3.09,4.63,4.63,12.35,14.92,10.29,36.53-4.12,48.88-141.99,117.81-273.7,247.98-393.06,388.43-119.36,139.94-226.88,289.65-321.03,448.62-3.09,5.14-7.2,9.26-12.35,12.86-16.46,9.78-38.07,4.12-47.85-12.35-94.15-158.97-201.67-309.2-321.03-449.13-119.36-140.45-250.55-270.1-392.54-388.43-1.54-1.03-3.09-2.57-4.63-4.63-12.35-14.92-10.29-36.53,4.12-48.87,141.99-117.81,273.7-247.98,393.06-387.91h0Z';

export const DIAMOND_TOP = 920;

export type LaunchBar = {
  key: 'left' | 'mid' | 'right';
  x: number;
  y: number;
  w: number;
  h: number;
  delayMs: number;
};

export const BARS: ReadonlyArray<LaunchBar> = [
  { key: 'left', x: 560.75, y: 1450.2, w: 82.83, h: 694.54, delayMs: 0 },
  { key: 'right', x: 1279.99, y: 1450.2, w: 82.83, h: 694.54, delayMs: 0 },
  { key: 'mid', x: 920.37, y: 996.43, w: 82.83, h: 1602.07, delayMs: 220 },
];

export function barStartY(bar: LaunchBar): number {
  return DIAMOND_TOP - bar.h - 20;
}

export const FALL_MS = 360;
export const BOUNCE_MS = 80;
export const BOUNCE_FRACTION = 0.025;
export const BARS_DONE_MS = 220 + FALL_MS + 2 * BOUNCE_MS;
export const WINDOW_CLEAR_MS = 150;
export const ZOOM_MS = 1000;
export const ZOOM_SCALE = 10;
export const MID_FADE_MS = 450;
export const REDUCED_FADE_MS = 200;

export const RIM_GRADIENT = {
  x1: 213,
  y1: 920,
  x2: 1710,
  y2: 2675,
  stops: [
    [0, '#C882D4'],
    [0.3, '#C17DCD'],
    [1, '#49264F'],
  ] as ReadonlyArray<readonly [number, string]>,
};
export const BAR_LIGHT = '#C882D4';
export const BAR_DARK = '#49264F';
export const BAR_SHADE_MAX = 0.35;

export type LaunchReadyInput = {
  isLoading: boolean;
  hydrated: boolean;
  seg0: string | undefined;
  hasUser: boolean;
  mustVerify: boolean;
  gamesLoading: boolean;
};

/**
 * True once the screen the user will land on is mounted and settled. Pure on
 * purpose: it must not call resolveAuthGateNavigation, which consumes a
 * pending share.
 */
export function isLaunchReady(i: LaunchReadyInput): boolean {
  if (i.isLoading || !i.hydrated) return false;
  if (!i.hasUser) return i.seg0 === '(auth)';
  if (i.mustVerify) return i.seg0 === 'verify-email';
  if (i.seg0 === undefined || i.seg0 === '(auth)' || i.seg0 === 'verify-email') return false;
  return !i.gamesLoading;
}
