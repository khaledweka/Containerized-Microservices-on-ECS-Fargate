import { CfnOutput, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import { MicroService } from '../constructs/microservice';
import {
  CONTAINER_PORT,
  DATABASE_SERVICES,
  POSTGRES_PORT,
  PROJECT,
  REDIS_PORT,
  SERVICES,
  serviceBaseUrl,
  type ServiceName,
} from '../config';
import type { DataStack } from './data-stack';
import type { PlatformStack } from './platform-stack';

export interface ServicesStackProps extends StackProps {
  vpc: ec2.IVpc;
  platform: PlatformStack;
  data: DataStack;
}

/**
 * The three services. Network rules follow the call graph:
 * - orders -> auth (validate session), orders -> notifications (order.created)
 * - notifications -> auth (validate session)
 * - only the services that need a store can reach it.
 */
export class ServicesStack extends Stack {
  public readonly services: Record<ServiceName, MicroService>;

  constructor(scope: Construct, id: string, props: ServicesStackProps) {
    super(scope, id, props);

    const { platform, data } = props;

    const sessionSecret = new secretsmanager.Secret(this, 'SessionSecret', {
      secretName: `${PROJECT}/auth/session-secret`,
      generateSecretString: { excludePunctuation: true, passwordLength: 48 },
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const sharedDataEnv = {
      NODE_ENV: 'production',
      LOG_LEVEL: 'info',
      DB_HOST: data.databaseEndpoint,
      DB_PORT: String(POSTGRES_PORT),
      DB_NAME: 'app',
    };
    const redisEnv = {
      REDIS_HOST: data.redisEndpoint,
      REDIS_PORT: String(REDIS_PORT),
      REDIS_TLS: 'true',
    };
    const redisSecrets = {
      REDIS_AUTH_TOKEN: ecs.Secret.fromSecretsManager(data.redisAuthSecret),
    };
    const alb = {
      securityGroup: platform.albSecurityGroup,
      prodListener: platform.prodListener,
      testListener: platform.testListener,
    };
    const build = (
      name: ServiceName,
      environment: Record<string, string>,
      secrets: Record<string, ecs.Secret>,
    ) => {
      const definition = SERVICES.find((service) => service.name === name)!;
      const dbSecret = data.serviceDbSecrets[name];
      return new MicroService(this, {
        definition,
        cluster: platform.cluster,
        namespace: platform.namespace,
        vpc: props.vpc,
        repository: platform.repositories[name],
        alb,
        environment: {
          SERVICE_NAME: name,
          AUTH_BASE_URL: serviceBaseUrl('auth'),
          ...(dbSecret ? { ...sharedDataEnv, DB_USER: `${name}_app` } : {}),
          ...environment,
        },
        secrets: {
          ...(dbSecret ? { DB_PASSWORD: ecs.Secret.fromSecretsManager(dbSecret, 'password') } : {}),
          ...secrets,
        },
      });
    };

    const auth = build(
      'auth',
      { ...redisEnv, COOKIE_SECURE: String(platform.httpsEnabled) },
      {
        ...redisSecrets,
        SESSION_SECRET: ecs.Secret.fromSecretsManager(sessionSecret),
      },
    );
    const orders = build('orders', { NOTIFICATIONS_BASE_URL: serviceBaseUrl('notifications') }, {});
    const notifications = build('notifications', { ...redisEnv }, { ...redisSecrets });

    this.services = { auth, orders, notifications };

    // Read by scripts/migrate.sh to run migrations with the service's own network identity.
    for (const name of DATABASE_SERVICES) {
      new CfnOutput(this, `${name}SecurityGroupId`, {
        value: this.services[name].securityGroup.securityGroupId,
      });
    }

    // Ingress: each store only accepts its own clients; each service only accepts its callers.
    // Rules are declared here, not on the data stack's groups, so the data stack never depends on this one.
    const allow = (
      id: string,
      target: ec2.ISecurityGroup,
      source: ec2.ISecurityGroup,
      port: number,
    ) =>
      new ec2.CfnSecurityGroupIngress(this, id, {
        groupId: target.securityGroupId,
        ipProtocol: 'tcp',
        fromPort: port,
        toPort: port,
        sourceSecurityGroupId: source.securityGroupId,
        description: id,
      });

    allow('DbFromAuth', data.databaseSecurityGroup, auth.securityGroup, POSTGRES_PORT);
    allow('DbFromOrders', data.databaseSecurityGroup, orders.securityGroup, POSTGRES_PORT);
    allow('RedisFromAuth', data.redisSecurityGroup, auth.securityGroup, REDIS_PORT);
    allow(
      'RedisFromNotifications',
      data.redisSecurityGroup,
      notifications.securityGroup,
      REDIS_PORT,
    );

    allow('AuthFromOrders', auth.securityGroup, orders.securityGroup, CONTAINER_PORT);
    allow('AuthFromNotifications', auth.securityGroup, notifications.securityGroup, CONTAINER_PORT);
    allow(
      'NotificationsFromOrders',
      notifications.securityGroup,
      orders.securityGroup,
      CONTAINER_PORT,
    );
  }
}
