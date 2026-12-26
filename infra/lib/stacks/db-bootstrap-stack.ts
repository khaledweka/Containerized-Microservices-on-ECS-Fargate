import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CfnOutput, Stack, type StackProps } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as logs from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';
import { POSTGRES_PORT, PSQL_IMAGE } from '../config';
import type { DataStack } from './data-stack';
import type { PlatformStack } from './platform-stack';

export interface DbBootstrapStackProps extends StackProps {
  vpc: ec2.IVpc;
  platform: PlatformStack;
  data: DataStack;
}

const BOOTSTRAP_SQL = path.join(__dirname, '../../../scripts/bootstrap-db.sql');

/**
 * One-off Fargate task that creates the per-service database roles and schemas.
 * Aurora sits in isolated subnets, so this has to run inside the VPC. It is the only
 * task that can read the admin password. Start it with scripts/bootstrap-db.sh.
 */
export class DbBootstrapStack extends Stack {
  constructor(scope: Construct, id: string, props: DbBootstrapStackProps) {
    super(scope, id, props);
    const { data, platform } = props;

    const securityGroup = new ec2.SecurityGroup(this, 'Sg', {
      vpc: props.vpc,
      description: 'One-off database bootstrap task',
    });
    new ec2.CfnSecurityGroupIngress(this, 'DbFromBootstrap', {
      groupId: data.databaseSecurityGroup.securityGroupId,
      ipProtocol: 'tcp',
      fromPort: POSTGRES_PORT,
      toPort: POSTGRES_PORT,
      sourceSecurityGroupId: securityGroup.securityGroupId,
      description: 'DbFromBootstrap',
    });

    const task = new ecs.FargateTaskDefinition(this, 'Task', { cpu: 256, memoryLimitMiB: 512 });
    task.addContainer('bootstrap', {
      containerName: 'bootstrap',
      image: ecs.ContainerImage.fromRegistry(PSQL_IMAGE),
      command: [
        'sh',
        '-c',
        'printf "%s" "$BOOTSTRAP_SQL" | psql -v ON_ERROR_STOP=1 -v auth_password="$AUTH_PASSWORD" -v orders_password="$ORDERS_PASSWORD" -f -',
      ],
      environment: {
        PGHOST: data.databaseEndpoint,
        PGPORT: String(POSTGRES_PORT),
        PGDATABASE: 'app',
        PGSSLMODE: 'require',
        BOOTSTRAP_SQL: readFileSync(BOOTSTRAP_SQL, 'utf8'),
      },
      secrets: {
        PGUSER: ecs.Secret.fromSecretsManager(data.adminSecret, 'username'),
        PGPASSWORD: ecs.Secret.fromSecretsManager(data.adminSecret, 'password'),
        AUTH_PASSWORD: ecs.Secret.fromSecretsManager(data.serviceDbSecrets.auth!, 'password'),
        ORDERS_PASSWORD: ecs.Secret.fromSecretsManager(data.serviceDbSecrets.orders!, 'password'),
      },
      logging: ecs.LogDriver.awsLogs({
        streamPrefix: 'db-bootstrap',
        logRetention: logs.RetentionDays.ONE_WEEK,
      }),
    });

    // Read by scripts/lib/run-task.sh.
    new CfnOutput(this, 'ClusterName', { value: platform.cluster.clusterName });
    new CfnOutput(this, 'SubnetIds', {
      value: props.vpc.privateSubnets.map((subnet) => subnet.subnetId).join(','),
    });
    new CfnOutput(this, 'SecurityGroupId', { value: securityGroup.securityGroupId });
    new CfnOutput(this, 'TaskDefinitionArn', { value: task.taskDefinitionArn });
  }
}
