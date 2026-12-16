import { getDoc } from 'firebase/firestore';

import { fetchMinVersion } from '@/services/minVersion';

jest.mock('firebase/firestore', () => ({
  doc: jest.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  getDoc: jest.fn(),
}));
jest.mock('@/services/firebaseService', () => ({ db: {} }));

const mockGetDoc = getDoc as jest.Mock;

describe('fetchMinVersion', () => {
  beforeEach(() => mockGetDoc.mockReset());

  it('returns the minVersion string', async () => {
    mockGetDoc.mockResolvedValue({ exists: () => true, data: () => ({ minVersion: '2.1.1' }) });
    await expect(fetchMinVersion()).resolves.toBe('2.1.1');
  });

  it('returns null when getDoc rejects', async () => {
    mockGetDoc.mockRejectedValue(new Error('offline'));
    await expect(fetchMinVersion()).resolves.toBeNull();
  });

  it('returns null when the doc is missing', async () => {
    mockGetDoc.mockResolvedValue({ exists: () => false, data: () => undefined });
    await expect(fetchMinVersion()).resolves.toBeNull();
  });

  it('returns null when minVersion is not a string', async () => {
    mockGetDoc.mockResolvedValue({ exists: () => true, data: () => ({ minVersion: 2 }) });
    await expect(fetchMinVersion()).resolves.toBeNull();
  });
});
