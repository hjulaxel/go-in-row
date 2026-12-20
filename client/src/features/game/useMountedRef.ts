/**
 * A ref that is true while the component is mounted — guards state updates
 * after an awaited socket ack. Re-arms on remount, so it also survives React
 * StrictMode's simulated unmount/remount in development.
 */
import { useEffect, useRef, type MutableRefObject } from 'react';

export function useMountedRef(): MutableRefObject<boolean> {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
