// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const chain = vi.hoisted(() => {
  const c: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const name of [
    'setAutoCollectConsole',
    'setAutoCollectExceptions',
    'setAutoCollectPerformance',
    'setAutoCollectRequests',
    'setAutoCollectDependencies',
    'setSendLiveMetrics',
    'start',
  ]) {
    c[name] = vi.fn();
  }
  return c;
});
const setup = vi.hoisted(() => vi.fn());

vi.mock('applicationinsights', () => ({ setup }));

const CONNECTION_STRING = 'InstrumentationKey=00000000-0000-0000-0000-000000000000';

async function loadModule() {
  vi.resetModules();
  return import('../appInsights.js');
}

describe('initAppInsights', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.APPLICATIONINSIGHTS_CONNECTION_STRING;
    const self: Record<string, unknown> = {};
    for (const [name, fn] of Object.entries(chain)) {
      fn.mockReturnValue(self);
      self[name] = fn;
    }
    setup.mockReturnValue(self);
  });

  it('is a no-op when no connection string is configured', async () => {
    const { initAppInsights } = await loadModule();
    initAppInsights();
    expect(setup).not.toHaveBeenCalled();
  });

  it('configures the chain with the expected arguments and starts once', async () => {
    process.env.APPLICATIONINSIGHTS_CONNECTION_STRING = CONNECTION_STRING;
    const { initAppInsights } = await loadModule();
    initAppInsights();

    expect(setup).toHaveBeenCalledWith(CONNECTION_STRING);
    expect(chain.setAutoCollectConsole).toHaveBeenCalledWith(true, true);
    expect(chain.setAutoCollectExceptions).toHaveBeenCalledWith(true);
    expect(chain.setAutoCollectPerformance).toHaveBeenCalledWith(false, false);
    // Incoming request spans leak raw query strings (GHSA-3v2p-hm54-8qcq);
    // they must stay off until instrumentation-http >=0.222.0 is available.
    expect(chain.setAutoCollectRequests).toHaveBeenCalledWith(false);
    expect(chain.setAutoCollectDependencies).toHaveBeenCalledWith(false);
    expect(chain.setSendLiveMetrics).toHaveBeenCalledWith(false);
    expect(chain.start).toHaveBeenCalledTimes(1);
  });

  it('swallows setup errors so startup can continue', async () => {
    process.env.APPLICATIONINSIGHTS_CONNECTION_STRING = CONNECTION_STRING;
    setup.mockImplementation(() => {
      throw new Error('boom');
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { initAppInsights } = await loadModule();

    expect(() => initAppInsights()).not.toThrow();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('is idempotent across repeated calls', async () => {
    process.env.APPLICATIONINSIGHTS_CONNECTION_STRING = CONNECTION_STRING;
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { initAppInsights } = await loadModule();

    initAppInsights();
    initAppInsights();

    expect(setup).toHaveBeenCalledTimes(1);
    expect(chain.start).toHaveBeenCalledTimes(1);
    logSpy.mockRestore();
  });
});
