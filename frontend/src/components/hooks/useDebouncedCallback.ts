import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';

/**
 * Delays a callback until `delay` ms pass without another call, then calls it
 * once with the latest arguments.
 *
 * - `call` starts the wait again.
 * - `flush` makes a waiting call at once, and `cancel` drops it.
 * - A call still waiting when the component unmounts is dropped. The change
 *   that unmounted the component may also have changed the state the callback
 *   reads, and the callback from the last render has not seen it.
 *
 * The callback from the latest render is the one called, so it sees current
 * state, not the state when the wait began.
 * @param callback Function to delay.
 * @param delay Milliseconds without a call before the callback runs.
 * @returns Functions to call, flush and cancel the delayed callback. The
 * object keeps its identity while `delay` is unchanged, so it can be an effect
 * dependency.
 */
export function useDebouncedCallback<Args extends unknown[]>(
  callback: (...args: Args) => void,
  delay: number
) {
  const savedCallback = useRef(callback);
  const pendingArgs = useRef<Args | null>(null);
  const timeoutRef = useRef<number | null>(null);

  // A layout effect updates the ref during the commit, before a timer can fire
  useLayoutEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  const cancel = useCallback(() => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    pendingArgs.current = null;
  }, []);

  const flush = useCallback(() => {
    const args = pendingArgs.current;
    cancel();
    if (args !== null) {
      savedCallback.current(...args);
    }
  }, [cancel]);

  const call = useCallback(
    (...args: Args) => {
      cancel();
      pendingArgs.current = args;
      timeoutRef.current = window.setTimeout(flush, delay);
    },
    [cancel, delay, flush]
  );

  useEffect(() => cancel, [cancel]);

  return useMemo(() => ({ call, flush, cancel }), [call, flush, cancel]);
}
