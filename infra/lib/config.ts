/**
 * Single source of truth for names, ports and tunables used across stacks.
 * Anything that appears in more than one stack lives here.
 */
export const PROJECT = 'microservices';
export const NAMESPACE_NAME = 'svc.local';
export const CONTAINER_NAME = 'app';
export const CONTAINER_PORT = 3000;
export const PROD_LISTENER_PORT = 80;
export const TEST_LISTENER_PORT = 8080;
export const HEALTH_CHECK_PATH = '/health/ready';
export const REDIS_PORT = 6379;
export const POSTGRES_PORT = 5432;
export const BOOTSTRAP_IMAGE_TAG = 'bootstrap';

/** Pinned collector image. ADOT forwards OTLP spans from the app to AWS X-Ray. */
export const ADOT_IMAGE = 'public.ecr.aws/aws-observability/aws-otel-collector:v0.43.0';

export type ServiceName = 'auth' | 'orders' | 'notifications';

export interface ServiceDefinition {
  name: ServiceName;
  pathPattern: string;
  priority: number;
  cpu: number;
  memoryMiB: number;
}

/** ALB routes only public paths. notifications is reached internally via Cloud Map. */
export const SERVICES: readonly ServiceDefinition[] = [
  { name: 'auth', pathPattern: '/api/auth/*', priority: 10, cpu: 256, memoryMiB: 512 },
  { name: 'orders', pathPattern: '/api/orders/*', priority: 20, cpu: 256, memoryMiB: 512 },
  {
    name: 'notifications',
    pathPattern: '/api/notifications/*',
    priority: 30,
    cpu: 256,
    memoryMiB: 512,
  },
];

/** Services that own a Postgres schema. Notifications stores its feed in Redis only. */
export const DATABASE_SERVICES: readonly ServiceName[] = ['auth', 'orders'];

export const serviceDnsName = (name: ServiceName): string => `${name}.${NAMESPACE_NAME}`;

export const serviceBaseUrl = (name: ServiceName): string =>
  `http://${serviceDnsName(name)}:${CONTAINER_PORT}`;
