// Loaded first by server.ts so OpenTelemetry patches modules before they are required.
import { startTracing } from '@app/common/dist/tracing';

startTracing(process.env.SERVICE_NAME ?? 'notifications');
