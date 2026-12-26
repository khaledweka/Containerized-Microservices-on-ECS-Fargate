import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { NodeSDK } from '@opentelemetry/sdk-node';

let activeSdk: NodeSDK | undefined;

/**
 * Must be imported before any other module so auto-instrumentation can patch
 * http, fetch, pg and ioredis. Spans go to the ADOT collector sidecar on localhost,
 * which forwards them to AWS X-Ray.
 */
export function startTracing(serviceName: string): NodeSDK {
  const sdk = new NodeSDK({
    serviceName,
    traceExporter: new OTLPTraceExporter({
      url: process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? 'http://localhost:4318/v1/traces',
    }),
    instrumentations: [
      new HttpInstrumentation(),
      new ExpressInstrumentation(),
      // Node's built-in fetch, used for service-to-service calls.
      new UndiciInstrumentation(),
      new PgInstrumentation(),
      new IORedisInstrumentation(),
    ],
  });
  sdk.start();
  activeSdk = sdk;
  return sdk;
}

/** Sends buffered spans. Call on shutdown, or the last few seconds of traces are lost. */
export async function stopTracing(): Promise<void> {
  await activeSdk?.shutdown();
}
