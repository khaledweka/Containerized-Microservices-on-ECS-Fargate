import { CfnOutput, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as cloudmap from 'aws-cdk-lib/aws-servicediscovery';
import type { Construct } from 'constructs';
import {
  HTTP_PORT,
  HTTPS_PORT,
  NAMESPACE_NAME,
  SERVICES,
  TEST_LISTENER_PORT,
  type ServiceName,
} from '../config';

export interface PlatformStackProps extends StackProps {
  vpc: ec2.IVpc;
  /** ACM certificate for the ALB. Without it the ALB serves plain HTTP (demo only). */
  certificateArn?: string | undefined;
  /** CIDR allowed to reach the CodeDeploy test listener. Closed to everyone when omitted. */
  testListenerCidr?: string | undefined;
}

/**
 * Shared platform: ECS cluster with Fargate capacity providers, one ECR repository
 * per service, the Cloud Map namespace for east-west DNS, and a public ALB with
 * a production listener (live traffic) and a test listener (CodeDeploy pre-shift checks).
 */
export class PlatformStack extends Stack {
  public readonly cluster: ecs.Cluster;
  public readonly namespace: cloudmap.IPrivateDnsNamespace;
  public readonly albSecurityGroup: ec2.SecurityGroup;
  public readonly alb: elbv2.ApplicationLoadBalancer;
  public readonly prodListener: elbv2.ApplicationListener;
  public readonly testListener: elbv2.ApplicationListener;
  public readonly httpsEnabled: boolean;
  public readonly repositories: Record<ServiceName, ecr.Repository>;

  constructor(scope: Construct, id: string, props: PlatformStackProps) {
    super(scope, id, props);

    this.httpsEnabled = props.certificateArn !== undefined;

    this.cluster = new ecs.Cluster(this, 'Cluster', {
      vpc: props.vpc,
      containerInsightsV2: ecs.ContainerInsights.ENHANCED,
    });
    this.cluster.enableFargateCapacityProviders();

    this.namespace = new cloudmap.PrivateDnsNamespace(this, 'ServiceNamespace', {
      name: NAMESPACE_NAME,
      vpc: props.vpc,
    });

    this.repositories = Object.fromEntries(
      SERVICES.map(({ name }) => [
        name,
        new ecr.Repository(this, `${name}Repo`, {
          repositoryName: `microservices/${name}`,
          imageScanOnPush: true,
          imageTagMutability: ecr.TagMutability.IMMUTABLE,
          encryption: ecr.RepositoryEncryption.KMS,
          lifecycleRules: [{ maxImageCount: 20, description: 'Keep the 20 most recent images' }],
          removalPolicy: RemovalPolicy.DESTROY,
          emptyOnDelete: true,
        }),
      ]),
    ) as Record<ServiceName, ecr.Repository>;

    this.albSecurityGroup = new ec2.SecurityGroup(this, 'AlbSg', {
      vpc: props.vpc,
      description: 'Public ALB',
      allowAllOutbound: false,
    });
    this.albSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(HTTP_PORT));
    if (this.httpsEnabled) {
      this.albSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(HTTPS_PORT));
    }
    if (props.testListenerCidr) {
      this.albSecurityGroup.addIngressRule(
        ec2.Peer.ipv4(props.testListenerCidr),
        ec2.Port.tcp(TEST_LISTENER_PORT),
      );
    }

    this.alb = new elbv2.ApplicationLoadBalancer(this, 'Alb', {
      vpc: props.vpc,
      internetFacing: true,
      securityGroup: this.albSecurityGroup,
      dropInvalidHeaderFields: true,
    });

    const unmatchedRoute = elbv2.ListenerAction.fixedResponse(404, {
      contentType: 'application/json',
      messageBody: '{"error":{"code":"NOT_FOUND","message":"No route"}}',
    });

    if (props.certificateArn) {
      this.prodListener = this.alb.addListener('ProdListener', {
        port: HTTPS_PORT,
        certificates: [
          acm.Certificate.fromCertificateArn(this, 'AlbCertificate', props.certificateArn),
        ],
        sslPolicy: elbv2.SslPolicy.RECOMMENDED_TLS,
        open: false,
        defaultAction: unmatchedRoute,
      });
      this.alb.addListener('HttpRedirect', {
        port: HTTP_PORT,
        open: false,
        defaultAction: elbv2.ListenerAction.redirect({
          protocol: 'HTTPS',
          port: String(HTTPS_PORT),
          permanent: true,
        }),
      });
    } else {
      this.prodListener = this.alb.addListener('ProdListener', {
        port: HTTP_PORT,
        open: false,
        defaultAction: unmatchedRoute,
      });
    }
    this.testListener = this.alb.addListener('TestListener', {
      port: TEST_LISTENER_PORT,
      protocol: elbv2.ApplicationProtocol.HTTP,
      open: false,
      defaultAction: unmatchedRoute,
    });

    new CfnOutput(this, 'AlbDnsName', { value: this.alb.loadBalancerDnsName });
  }
}
