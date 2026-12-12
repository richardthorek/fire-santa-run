/**
 * Application Insights bootstrap (StationKit suite consumption summary,
 * 2026-09).
 *
 * Fire Santa Run runs on Azure Container Apps + Hono, not Azure Functions
 * (unlike sibling repo Fire Break Calculator) or classic App Service (despite
 * telemetry.ts's older comment, which predates the Container Apps move).
 * Container Apps' managed-environment log destination forwards container
 * stdout to the `ContainerAppConsoleLogs_CL` table in the Log Analytics
 * workspace (see infra/modules/monitoring.bicep) — a different table to
 * Application Insights' `traces`, which is what the cross-app `METRIC `
 * contract (see telemetryMetrics.ts) is queried against. So plain
 * `console.log` alone does not reach Application Insights here; the
 * `applicationinsights` Node SDK must be initialized explicitly in-process.
 *
 * `infra/modules/containerapps.bicep` already wires the connection string
 * from monitoring.bicep into the container as `APPLICATIONINSIGHTS_CONNECTION_STRING`
 * — it was simply never read by anything. This is a safe no-op when that
 * env var is unset (local dev, or a deployment without monitoring wired up):
 * it just doesn't start, and `emitMetric`'s `console.log` still runs (visible
 * in `docker logs` / Container Apps console logs, just not in App Insights).
 */

import * as appInsights from 'applicationinsights';

let started = false;

export function initAppInsights(): void {
  const connectionString = process.env.APPLICATIONINSIGHTS_CONNECTION_STRING;
  if (!connectionString || started) return;

  try {
    appInsights
      .setup(connectionString)
      // Pipes console.log/console.error (including our `METRIC ...` lines)
      // into Application Insights as traces, matching the sibling apps'
      // ingestion path.
      .setAutoCollectConsole(true, true)
      .setAutoCollectExceptions(true)
      // v3 requires both arguments (enable, collectExtendedMetrics).
      .setAutoCollectPerformance(false, false)
      // Incoming-request collection is OFF on purpose (security audit
      // 2026-12, GHSA-3v2p-hm54-8qcq): @opentelemetry/instrumentation-http
      // <0.222.0 writes the raw inbound query string into server spans
      // (`url.query`) with no redaction, so any credential ever passed in a
      // query string would be exported to App Insights in plaintext. The
      // newest applicationinsights / @azure/monitor-opentelemetry still pin
      // ^0.221.0, so there is no semver-compatible fix yet. With dependencies
      // also disabled, the shim turns the http instrumentation off entirely.
      // Re-enable once applicationinsights ships instrumentation-http >=0.222.0.
      .setAutoCollectRequests(false)
      .setAutoCollectDependencies(false)
      .setSendLiveMetrics(false)
      .start();
    started = true;
    console.log('Application Insights telemetry initialized');
  } catch (error) {
    // Telemetry setup must never prevent the server from starting.
    console.error('Failed to initialize Application Insights (continuing without it):', error);
  }
}
