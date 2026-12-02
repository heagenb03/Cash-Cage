const mockFiles: { uri: string; exists: boolean; delete: jest.Mock; create: jest.Mock; write: jest.Mock }[] = [];
let mockExistingNext = false;

jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache/' },
  File: class {
    uri: string;
    exists: boolean;
    delete = jest.fn();
    create = jest.fn();
    write = jest.fn();
    constructor(dir: string, name: string) {
      this.uri = `${dir}${name}`;
      this.exists = mockExistingNext;
      mockFiles.push(this as never);
    }
  },
}));

jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(),
  shareAsync: jest.fn(),
}));

import * as Sharing from 'expo-sharing';
import { shareCsvFile } from '@/services/csvShareService';

const isAvailable = Sharing.isAvailableAsync as jest.Mock;
const shareAsync = Sharing.shareAsync as jest.Mock;

beforeEach(() => {
  mockFiles.length = 0;
  mockExistingNext = false;
  isAvailable.mockReset().mockResolvedValue(true);
  shareAsync.mockReset().mockResolvedValue(undefined);
});

describe('shareCsvFile', () => {
  it('writes the contents to the named cache file and shares it as text/csv', async () => {
    await shareCsvFile('cashcage-2026-12-01.csv', 'a,b');
    const f = mockFiles[0];
    expect(f.uri).toBe('file:///cache/cashcage-2026-12-01.csv');
    expect(f.delete).not.toHaveBeenCalled();
    expect(f.create).toHaveBeenCalledTimes(1);
    expect(f.write).toHaveBeenCalledWith('a,b');
    expect(shareAsync).toHaveBeenCalledWith(f.uri, {
      mimeType: 'text/csv',
      UTI: 'public.comma-separated-values-text',
      dialogTitle: 'Export games',
    });
  });

  it('deletes an existing file first', async () => {
    mockExistingNext = true;
    await shareCsvFile('x.csv', 'a');
    const f = mockFiles[0];
    expect(f.delete).toHaveBeenCalledTimes(1);
    expect(f.delete.mock.invocationCallOrder[0]).toBeLessThan(f.create.mock.invocationCallOrder[0]);
  });

  it('throws when sharing is unavailable', async () => {
    isAvailable.mockResolvedValue(false);
    await expect(shareCsvFile('x.csv', 'a')).rejects.toThrow();
    expect(shareAsync).not.toHaveBeenCalled();
  });
});
