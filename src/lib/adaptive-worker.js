export function createAdaptiveWorker({
  task,
  minDelay = 10000,
  maxDelay = 300000,
  onError = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let timer,
    running = false,
    stopped = true,
    wakePending = false,
    delay = minDelay;
  function schedule(milliseconds) {
    clearTimer(timer);
    if (!stopped) {
      timer = setTimer(run, milliseconds);
      timer?.unref?.();
    }
  }
  async function run() {
    if (stopped || running) return;
    running = true;
    try {
      const worked = await task();
      delay = worked ? minDelay : Math.min(maxDelay, delay * 2);
    } catch (error) {
      delay = Math.min(maxDelay, delay * 2);
      onError(error);
    } finally {
      running = false;
      if (wakePending) {
        wakePending = false;
        delay = minDelay;
        schedule(100);
      } else schedule(delay);
    }
  }
  return {
    start() {
      if (!stopped) return;
      stopped = false;
      schedule(0);
    },
    wake() {
      if (stopped) return;
      delay = minDelay;
      if (running) wakePending = true;
      else schedule(100);
    },
    stop() {
      stopped = true;
      wakePending = false;
      clearTimer(timer);
    },
  };
}
