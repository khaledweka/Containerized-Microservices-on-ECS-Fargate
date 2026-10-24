import { Duration } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import type * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as cloudmap from 'aws-cdk-lib/aws-servicediscovery';
import { Construct } from 'constructs';
import {
  ADOT_IMAGE,
  BOOTSTRAP_IMAGE_TAG,
  CONTAINER_NAME,
  CONTAINER_PORT,
  HEALTH_CHECK_PATH,
  type ServiceDefinition,
} from '../config';

/** Pinned collector config: receive OTLP from the app on localhost, export traces to X-Ray. */
const ADOT_CONFIG = [
  'receivers:',
  '  otlp:',
  '    protocols:',
  '      http:',
  '        endpoint: 127.0.0.1:4318',
  'exporters:',
  '  awsxray: {}',
  'service:',
  '  pipelines:',
  '    traces:',
  '      receivers: [otlp]',
  '      exporters: [awsxray]',
].join('\n');

export interface AlbAttachment {
  securityGroup: ec2.ISecurityGroup;
  prodListener: elbv2.IApplicationListener;
  testListener: elbv2.IApplicationListener;
}

export interface MicroServiceProps {
  definition: ServiceDefinition;
  cluster: ecs.ICluster;
  namespace: cloudmap.IPrivateDnsNamespace;
  vpc: ec2.IVpc;
  repository: ecr.IRepository;
  alb: AlbAttachment;
  /** Plain-text, non-sensitive settings. Secrets go in `secrets` only. */
  environment: Record<string, string>;
  /** Injected by ECS at task start. Values never reach the image, template or task env. */
  secrets: Record<string, ecs.Secret>;
  desiredCount?: number;
}

/**
 * One ECS Fargate service wired for CodeDeploy blue/green.
 * - App container plus ADOT sidecar for tracing.
 * - Execution role pulls images, writes logs and reads only the secrets listed above.
 * - Task role has X-Ray write permissions and nothing else.
 * - Blue and green target groups, with path rules on both the prod and test listeners.
 * - Cloud Map A record, so peers reach it at <name>.svc.local.
 */
export class MicroService extends Construct {
  public readonly service: ecs.FargateService;
  public readonly securityGroup: ec2.SecurityGroup;
  public readonly blueTargetGroup: elbv2.ApplicationTargetGroup;
  public readonly greenTargetGroup: elbv2.ApplicationTargetGroup;
  public readonly taskDefinition: ecs.FargateTaskDefinition;

  constructor(scope: Construct, props: MicroServiceProps) {
    const { definition } = props;
    super(scope, definition.name);

    this.securityGroup = new ec2.SecurityGroup(this, 'Sg', {
      vpc: props.vpc,
      description: `${definition.name} tasks`,
      allowAllOutbound: true,
    });
    this.securityGroup.addIngressRule(
      ec2.Peer.securityGroupId(props.alb.securityGroup.securityGroupId),
      ec2.Port.tcp(CONTAINER_PORT),
      'ALB to tasks',
    );

    const taskRole = new iam.Role(this, 'TaskRole', {
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
      description: `${definition.name} runtime identity: X-Ray write only`,
    });
    taskRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'xray:PutTraceSegments',
          'xray:PutTelemetryRecords',
          'xray:GetSamplingRules',
          'xray:GetSamplingTargets',
        ],
        resources: ['*'],
      }),
    );

    this.taskDefinition = new ecs.FargateTaskDefinition(this, 'Task', {
      family: `microservices-${definition.name}`,
      cpu: definition.cpu,
      memoryLimitMiB: definition.memoryMiB,
      taskRole,
    });

    const app = this.taskDefinition.addContainer(CONTAINER_NAME, {
      image: ecs.ContainerImage.fromEcrRepository(props.repository, BOOTSTRAP_IMAGE_TAG),
      containerName: CONTAINER_NAME,
      environment: props.environment,
      secrets: props.secrets,
      logging: ecs.LogDriver.awsLogs({
        streamPrefix: definition.name,
        logRetention: logs.RetentionDays.ONE_MONTH,
      }),
      readonlyRootFilesystem: true,
      user: 'node',
      stopTimeout: Duration.seconds(30),
      healthCheck: {
        command: [
          'CMD-SHELL',
          `wget -qO- http://127.0.0.1:${CONTAINER_PORT}/health/live || exit 1`,
        ],
        interval: Duration.seconds(30),
        timeout: Duration.seconds(5),
        retries: 3,
        startPeriod: Duration.seconds(15),
      },
    });
    app.addPortMappings({ containerPort: CONTAINER_PORT });

    // readonlyRootFilesystem still needs a writable /tmp for Node and the OTel exporter.
    this.taskDefinition.addVolume({ name: 'tmp' });
    app.addMountPoints({ containerPath: '/tmp', sourceVolume: 'tmp', readOnly: false });

    this.taskDefinition.addContainer('adot', {
      image: ecs.ContainerImage.fromRegistry(ADOT_IMAGE),
      containerName: 'adot',
      essential: true,
      environment: { AOT_CONFIG_CONTENT: ADOT_CONFIG },
      logging: ecs.LogDriver.awsLogs({
        streamPrefix: `${definition.name}-adot`,
        logRetention: logs.RetentionDays.ONE_MONTH,
      }),
    });

    this.service = new ecs.FargateService(this, 'Service', {
      cluster: props.cluster,
      taskDefinition: this.taskDefinition,
      desiredCount: props.desiredCount ?? 2,
      // Never drop below full capacity during a rollout: CodeDeploy adds green tasks alongside blue.
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      securityGroups: [this.securityGroup],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      assignPublicIp: false,
      healthCheckGracePeriod: Duration.seconds(30),
      // CodeDeploy owns rollouts; CloudFormation must not swap tasks on template changes.
      deploymentController: { type: ecs.DeploymentControllerType.CODE_DEPLOY },
      capacityProviderStrategies: [
        { capacityProvider: 'FARGATE', base: 1, weight: 1 },
        { capacityProvider: 'FARGATE_SPOT', weight: 1 },
      ],
      cloudMapOptions: {
        cloudMapNamespace: props.namespace,
        name: definition.name,
        dnsRecordType: cloudmap.DnsRecordType.A,
        dnsTtl: Duration.seconds(10),
      },
    });

    const targetGroupProps = {
      vpc: props.vpc,
      port: CONTAINER_PORT,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      deregistrationDelay: Duration.seconds(30),
      healthCheck: {
        path: HEALTH_CHECK_PATH,
        interval: Duration.seconds(15),
        healthyThresholdCount: 2,
        unhealthyThresholdCount: 3,
      },
    };
    this.blueTargetGroup = new elbv2.ApplicationTargetGroup(this, 'BlueTg', targetGroupProps);
    this.greenTargetGroup = new elbv2.ApplicationTargetGroup(this, 'GreenTg', targetGroupProps);
    this.service.attachToApplicationTargetGroup(this.blueTargetGroup);

    const pathCondition = elbv2.ListenerCondition.pathPatterns([definition.pathPattern]);
    new elbv2.ApplicationListenerRule(this, 'ProdRule', {
      listener: props.alb.prodListener,
      priority: definition.priority,
      conditions: [pathCondition],
      action: elbv2.ListenerAction.forward([this.blueTargetGroup]),
    });
    new elbv2.ApplicationListenerRule(this, 'TestRule', {
      listener: props.alb.testListener,
      priority: definition.priority,
      conditions: [pathCondition],
      action: elbv2.ListenerAction.forward([this.greenTargetGroup]),
    });

    const scaling = this.service.autoScaleTaskCount({ minCapacity: 2, maxCapacity: 6 });
    scaling.scaleOnCpuUtilization('Cpu', {
      targetUtilizationPercent: 60,
      scaleInCooldown: Duration.seconds(120),
      scaleOutCooldown: Duration.seconds(60),
    });
  }
}
