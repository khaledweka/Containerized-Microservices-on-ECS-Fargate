import { Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as elasticache from 'aws-cdk-lib/aws-elasticache';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import { DATABASE_SERVICES, PROJECT, REDIS_PORT, type ServiceName } from '../config';

export interface DataStackProps extends StackProps {
  vpc: ec2.IVpc;
}

/**
 * Aurora Serverless v2 (PostgreSQL) and a Redis replication group.
 * Every credential lives in Secrets Manager; none appear in the template or task env.
 */
export class DataStack extends Stack {
  public readonly databaseSecurityGroup: ec2.SecurityGroup;
  public readonly redisSecurityGroup: ec2.SecurityGroup;
  public readonly databaseEndpoint: string;
  public readonly redisEndpoint: string;
  /** Per-service DB users with least privilege. Created by scripts/bootstrap-db.sql. */
  public readonly serviceDbSecrets: Partial<Record<ServiceName, secretsmanager.ISecret>>;
  /** Aurora master credentials. Only the one-off bootstrap task may read them. */
  public readonly adminSecret: secretsmanager.ISecret;
  public readonly redisAuthSecret: secretsmanager.ISecret;

  constructor(scope: Construct, id: string, props: DataStackProps) {
    super(scope, id, props);

    this.databaseSecurityGroup = new ec2.SecurityGroup(this, 'DatabaseSg', {
      vpc: props.vpc,
      description: 'Aurora: ingress only from service security groups',
      allowAllOutbound: false,
    });
    this.redisSecurityGroup = new ec2.SecurityGroup(this, 'RedisSg', {
      vpc: props.vpc,
      description: 'Redis: ingress only from service security groups',
      allowAllOutbound: false,
    });

    const aurora = new rds.DatabaseCluster(this, 'Aurora', {
      engine: rds.DatabaseClusterEngine.auroraPostgres({
        version: rds.AuroraPostgresEngineVersion.VER_16_4,
      }),
      credentials: rds.Credentials.fromGeneratedSecret('app_admin', {
        secretName: `${PROJECT}/aurora/admin`,
      }),
      defaultDatabaseName: 'app',
      writer: rds.ClusterInstance.serverlessV2('writer'),
      serverlessV2MinCapacity: 0.5,
      serverlessV2MaxCapacity: 4,
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [this.databaseSecurityGroup],
      storageEncrypted: true,
      backup: { retention: Duration.days(7) },
      removalPolicy: RemovalPolicy.DESTROY,
    });
    this.adminSecret = aurora.secret!;
    this.databaseEndpoint = aurora.clusterEndpoint.hostname;

    this.serviceDbSecrets = Object.fromEntries(
      DATABASE_SERVICES.map((name) => [
        name,
        new secretsmanager.Secret(this, `${name}DbSecret`, {
          secretName: `${PROJECT}/db/${name}`,
          generateSecretString: {
            secretStringTemplate: JSON.stringify({ username: `${name}_app` }),
            generateStringKey: 'password',
            excludePunctuation: true,
            passwordLength: 32,
          },
        }),
      ]),
    );

    this.redisAuthSecret = new secretsmanager.Secret(this, 'RedisAuthToken', {
      secretName: `${PROJECT}/redis/auth-token`,
      generateSecretString: { excludePunctuation: true, passwordLength: 64 },
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const subnetGroup = new elasticache.CfnSubnetGroup(this, 'RedisSubnets', {
      description: 'Isolated subnets for Redis',
      subnetIds: props.vpc.isolatedSubnets.map((subnet) => subnet.subnetId),
    });

    const redis = new elasticache.CfnReplicationGroup(this, 'Redis', {
      replicationGroupDescription: `${PROJECT} sessions and notification feeds`,
      engine: 'redis',
      engineVersion: '7.1',
      cacheNodeType: 'cache.t4g.micro',
      numCacheClusters: 2,
      automaticFailoverEnabled: true,
      multiAzEnabled: true,
      port: REDIS_PORT,
      transitEncryptionEnabled: true,
      atRestEncryptionEnabled: true,
      // Resolved by CloudFormation at deploy time, so the token never lands in the template.
      authToken: this.redisAuthSecret.secretValue.unsafeUnwrap(),
      cacheSubnetGroupName: subnetGroup.ref,
      securityGroupIds: [this.redisSecurityGroup.securityGroupId],
    });
    this.redisEndpoint = redis.attrPrimaryEndPointAddress;
  }
}
