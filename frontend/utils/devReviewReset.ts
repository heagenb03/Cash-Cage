/**
 * Dev builds only: a dev-menu entry that clears the review prompt's 90-day cooldown and
 * marks a completion now, so the review-prompt QA items can run on a real iPhone (where
 * AsyncStorage can't be edited from outside). Release builds never register it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { REVIEW_KEYS } from '@/utils/reviewPrompt';

type ResetStorage = {
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

type MenuItem = { name: string; callback: () => void; shouldCollapse?: boolean };

export async function resetReviewPromptForQa(
  storage: ResetStorage = AsyncStorage,
  now: () => number = Date.now,
): Promise<void> {
  await storage.removeItem(REVIEW_KEYS.lastPrompt);
  await storage.setItem(REVIEW_KEYS.pending, String(now()));
}

export async function registerDevReviewReset(opts: {
  register?: (items: MenuItem[]) => Promise<void>;
  storage?: ResetStorage;
  now?: () => number;
  dev?: boolean;
} = {}): Promise<void> {
  const dev = opts.dev ?? __DEV__;
  if (!dev) return;
  try {
    const register =
      opts.register ??
      // Lazy so jest and release bundles never load the dev menu module.
      (require('expo-dev-client') as { registerDevMenuItems: (i: MenuItem[]) => Promise<void> })
        .registerDevMenuItems;
    await register([
      {
        name: 'Reset review prompt (QA)',
        shouldCollapse: true,
        callback: () => {
          resetReviewPromptForQa(opts.storage, opts.now)
            .then(() => console.log('[review] QA reset: cooldown cleared, pending = now'))
            .catch((e) => console.warn('[review] QA reset failed', e));
        },
      },
    ]);
  } catch (e) {
    console.warn('[review] dev menu item not registered', e);
  }
}
