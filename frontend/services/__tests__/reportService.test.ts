import { callSubmitReport } from '@/services/firebaseService';
import { mapReportError, sendReport } from '@/services/reportService';

jest.mock('@/services/firebaseService', () => ({
  callSubmitReport: jest.fn(),
}));

const call = callSubmitReport as jest.Mock;

const device = {
  appVersion: '2.1.1',
  profile: 'preview',
  platform: 'ios',
  osVersion: '18',
  model: 'iPhone',
  currency: 'USD',
};

beforeEach(() => jest.clearAllMocks());

describe('mapReportError', () => {
  it('maps user-limit', () => {
    expect(
      mapReportError(
        { code: 'functions/resource-exhausted', details: { reason: 'user-limit' } },
        true,
      ),
    ).toBe('user-limit');
  });
  it('maps daily-limit', () => {
    expect(
      mapReportError(
        { code: 'functions/resource-exhausted', details: { reason: 'daily-limit' } },
        true,
      ),
    ).toBe('daily-limit');
  });
  it('maps unavailable to offline', () => {
    expect(mapReportError({ code: 'functions/unavailable' }, true)).toBe('offline');
  });
  it('maps internal offline vs online', () => {
    expect(mapReportError({ code: 'functions/internal' }, false)).toBe('offline');
    expect(mapReportError({ code: 'functions/internal' }, true)).toBe('failed');
  });
  it('maps an App Check refusal to app-check', () => {
    expect(mapReportError({ code: 'functions/failed-precondition' }, true)).toBe('app-check');
  });
  it('maps a plain Error to failed', () => {
    expect(mapReportError(new Error('x'), true)).toBe('failed');
  });
});

describe('sendReport', () => {
  it('returns offline without calling when offline', async () => {
    const res = await sendReport({ type: 'bug', text: 'hi', device }, false);
    expect(res).toEqual({ ok: false, reason: 'offline' });
    expect(call).not.toHaveBeenCalled();
  });

  it('passes input through on success', async () => {
    call.mockResolvedValue({});
    const input = { type: 'bug' as const, text: 'hi', device, screenshot: 'abc' };
    expect(await sendReport(input, true)).toEqual({ ok: true });
    expect(call).toHaveBeenCalledWith(input);
  });

  it('omits screenshot when undefined', async () => {
    call.mockResolvedValue({});
    await sendReport({ type: 'feature', text: 'hi', device, screenshot: undefined }, true);
    expect(call.mock.calls[0][0]).not.toHaveProperty('screenshot');
  });

  it('maps a thrown error', async () => {
    call.mockRejectedValue({ code: 'functions/internal' });
    expect(await sendReport({ type: 'bug', text: 'hi', device }, true)).toEqual({
      ok: false,
      reason: 'failed',
    });
  });
});
