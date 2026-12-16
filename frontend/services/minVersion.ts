import { doc, getDoc } from 'firebase/firestore';

import { db } from '@/services/firebaseService';

/**
 * Reads the public /config/app doc. Any failure (offline, rules, missing doc,
 * non-string value) yields null, which the gate treats as "no minimum".
 */
export async function fetchMinVersion(): Promise<string | null> {
  try {
    const snap = await getDoc(doc(db, 'config', 'app'));
    if (!snap.exists()) return null;
    const value: unknown = snap.data()?.minVersion;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}
