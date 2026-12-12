'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  acquireSingleTabLock,
  getSingleTabMode,
  subscribeSingleTabMode,
  type SingleTabHandle,
  type SingleTabScope,
  type SingleTabStatus,
} from '@/lib/single-tab';

const getServerSnapshot = () => false;

/**
 * Keeps a screen active in only one browser tab at a time when the opt-in "One Tab at a Time"
 * setting is enabled. When the setting is off (the default), immediately reports `'active'`
 * without acquiring any lock.
 */
export function useSingleTab(scope: SingleTabScope): {
  status: SingleTabStatus;
  enabled: boolean;
  takeOver: () => void;
} {
  const enabled = useSyncExternalStore(subscribeSingleTabMode, getSingleTabMode, getServerSnapshot);
  const [lockStatus, setLockStatus] = useState<SingleTabStatus>('checking');
  const handleRef = useRef<SingleTabHandle | null>(null);

  useEffect(() => {
    if (!enabled) {
      handleRef.current?.dispose();
      handleRef.current = null;
      return;
    }
    setLockStatus('checking');
    const handle = acquireSingleTabLock(scope, setLockStatus);
    handleRef.current = handle;
    return () => {
      handle.dispose();
      if (handleRef.current === handle) handleRef.current = null;
    };
  }, [enabled, scope]);

  const takeOver = useCallback(() => {
    handleRef.current?.takeOver();
  }, []);

  return {
    status: enabled ? lockStatus : 'active',
    enabled,
    takeOver,
  };
}
