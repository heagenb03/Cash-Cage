import { REVIEW_KEYS } from '@/utils/reviewPrompt';
import { registerDevReviewReset, resetReviewPromptForQa } from '@/utils/devReviewReset';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: jest.fn(async (k: string) => (k in data ? data[k] : null)),
    setItem: jest.fn(async (k: string, v: string) => {
      data[k] = v;
    }),
    removeItem: jest.fn(async (k: string) => {
      delete data[k];
    }),
  };
}

describe('resetReviewPromptForQa', () => {
  it('clears the cooldown and marks a completion now', async () => {
    const s = memoryStorage({ [REVIEW_KEYS.lastPrompt]: '123', [REVIEW_KEYS.pending]: '1' });
    await resetReviewPromptForQa(s, () => 5000);
    expect(s.data[REVIEW_KEYS.lastPrompt]).toBeUndefined();
    expect(s.data[REVIEW_KEYS.pending]).toBe('5000');
  });
});

describe('registerDevReviewReset', () => {
  it('registers one menu item that runs the reset', async () => {
    const register = jest.fn(async () => {});
    const s = memoryStorage({ [REVIEW_KEYS.lastPrompt]: '9' });
    await registerDevReviewReset({ register, storage: s, now: () => 42, dev: true });
    expect(register).toHaveBeenCalledTimes(1);
    const items = (register.mock.calls[0] as unknown as [{ name: string; callback: () => void }[]])[0];
    expect(items.map((i) => i.name)).toEqual(['Reset review prompt (QA)']);
    items[0].callback();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.data[REVIEW_KEYS.lastPrompt]).toBeUndefined();
    expect(s.data[REVIEW_KEYS.pending]).toBe('42');
  });

  it('does nothing outside a dev build', async () => {
    const register = jest.fn(async () => {});
    await registerDevReviewReset({ register, dev: false });
    expect(register).not.toHaveBeenCalled();
  });

  it('never throws when registering fails', async () => {
    const register = jest.fn(async () => {
      throw new Error('no dev menu');
    });
    await expect(registerDevReviewReset({ register, dev: true })).resolves.toBeUndefined();
  });
});
