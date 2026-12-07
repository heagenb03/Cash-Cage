import { useEffect } from 'react';
import { useNavigationContainerRef } from 'expo-router';

import { releaseNav } from '@/utils/navLock';

/**
 * Frees the navigation lock whenever the navigation state changes. The
 * container ref accepts addListener before the container is ready and attaches
 * it once it is, so subscribing on mount is safe.
 */
export default function NavLockReleaser(): null {
  const ref = useNavigationContainerRef();
  useEffect(() => {
    const unsubscribe = ref.addListener('state', releaseNav);
    return unsubscribe;
  }, [ref]);
  return null;
}
