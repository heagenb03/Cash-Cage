import type { ReportDevice, ReportType } from '@/constants/report';
import { callSubmitReport } from '@/services/firebaseService';
import { isCallableAppCheckRefusal } from '@/utils/appCheckErrors';

export type SendReportFailure = 'offline' | 'user-limit' | 'daily-limit' | 'app-check' | 'failed';

export function mapReportError(err: unknown, isOnline: boolean): SendReportFailure {
  const e = err as { code?: unknown; details?: { reason?: unknown } } | null;
  const code = typeof e?.code === 'string' ? e.code : '';
  if (code === 'functions/resource-exhausted') {
    if (e?.details?.reason === 'user-limit') return 'user-limit';
    if (e?.details?.reason === 'daily-limit') return 'daily-limit';
    return 'failed';
  }
  if (isCallableAppCheckRefusal(err)) return 'app-check';
  if (code === 'functions/unavailable') return 'offline';
  if (!isOnline) return 'offline';
  return 'failed';
}

export async function sendReport(
  input: { type: ReportType; text: string; device: ReportDevice; screenshot?: string },
  isOnline: boolean,
): Promise<{ ok: true } | { ok: false; reason: SendReportFailure }> {
  if (!isOnline) return { ok: false, reason: 'offline' };
  const { screenshot, ...rest } = input;
  const data = screenshot === undefined ? rest : { ...rest, screenshot };
  try {
    await callSubmitReport(data);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: mapReportError(err, isOnline) };
  }
}
