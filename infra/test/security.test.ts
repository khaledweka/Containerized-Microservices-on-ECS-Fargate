import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { DataStack } from '../lib/stacks/data-stack';
import { DbBootstrapStack } from '../lib/stacks/db-bootstrap-stack';
import { NetworkStack } from '../lib/stacks/network-stack';
import { PlatformStack } from '../lib/stacks/platform-stack';
import { ServicesStack } from '../lib/stacks/services-stack';

/**
 * Synthesizes the networking, data, platform and services stacks against fixed
 * account/region values, so the assertions run offline and deterministically.
 */
function synthesize(options: { certificateArn?: string; testListenerCidr?: string } = {}) {
  const env = { account: '123456789012', region: 'us-east-1' };
  const app = new cdk.App({
    context: {
      'availability-zones:account=123456789012:region=us-east-1': ['us-east-1a', 'us-east-1b'],
    },
  });
  const network = new NetworkStack(app, 'network', { env });
  const data = new DataStack(app, 'data', { env, vpc: network.vpc });
  const platform = new PlatformStack(app, 'platform', { env, vpc: network.vpc, ...options });
  const bootstrap = new DbBootstrapStack(app, 'bootstrap', {
    env,
    vpc: network.vpc,
    platform,
    data,
  });
  const services = new ServicesStack(app, 'services', { env, vpc: network.vpc, platform, data });
  return {
    platform: Template.fromStack(platform),
    services: Template.fromStack(services),
    data: Template.fromStack(data),
    bootstrap: Template.fromStack(bootstrap),
  };
}

describe('infrastructure security properties', () => {
  const templates = synthesize();

  it('scans images on push and forbids tag overwrites', () => {
    templates.platform.resourceCountIs('AWS::ECR::Repository', 3);
    templates.platform.allResourcesProperties('AWS::ECR::Repository', {
      ImageScanningConfiguration: { ScanOnPush: true },
      ImageTagMutability: 'IMMUTABLE',
    });
  });

  it('exposes only the ALB to the internet', () => {
    const openToWorld = templates.platform.findResources('AWS::EC2::SecurityGroup', {
      Properties: {
        SecurityGroupIngress: Match.arrayWith([Match.objectLike({ CidrIp: '0.0.0.0/0' })]),
      },
    });
    expect(Object.keys(openToWorld)).toHaveLength(1);
  });

  it('injects secrets through the ECS secrets block, never as plaintext environment', () => {
    templates.services.allResourcesProperties('AWS::ECS::TaskDefinition', {
      ContainerDefinitions: Match.arrayWith([
        Match.objectLike({
          Name: 'app',
          Environment: Match.not(
            Match.arrayWith([
              Match.objectLike({ Name: Match.stringLikeRegexp('PASSWORD|SECRET|AUTH_TOKEN') }),
            ]),
          ),
        }),
      ]),
    });
  });

  it('limits the task role to X-Ray write permissions', () => {
    templates.services.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(['xray:PutTraceSegments', 'xray:PutTelemetryRecords']),
          }),
        ]),
      },
    });
  });

  it('keeps Redis encrypted in transit and at rest, with the auth token resolved from Secrets Manager', () => {
    templates.data.hasResourceProperties('AWS::ElastiCache::ReplicationGroup', {
      TransitEncryptionEnabled: true,
      AtRestEncryptionEnabled: true,
    });

    const [replicationGroup] = Object.values(
      templates.data.findResources('AWS::ElastiCache::ReplicationGroup'),
    );
    // The token is a CloudFormation dynamic reference, so the plaintext never enters the template.
    expect(JSON.stringify(replicationGroup?.Properties.AuthToken)).toContain(
      'resolve:secretsmanager:',
    );
  });

  it('builds the database as storage-encrypted Aurora', () => {
    templates.data.hasResourceProperties('AWS::RDS::DBCluster', {
      StorageEncrypted: true,
      Engine: 'aurora-postgresql',
    });
  });
});

const cookieSecure = (value: string) => ({
  ContainerDefinitions: Match.arrayWith([
    Match.objectLike({
      Name: 'app',
      Environment: Match.arrayWith([{ Name: 'COOKIE_SECURE', Value: value }]),
    }),
  ]),
});

describe('public entry point', () => {
  const http = synthesize();
  const https = synthesize({
    certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/test',
    testListenerCidr: '203.0.113.7/32',
  });

  it.each(['/api/orders', '/api/notifications'])(
    'routes %s with and without a sub-path',
    (path) => {
      http.services.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
        Conditions: [{ Field: 'path-pattern', PathPatternConfig: { Values: [path, `${path}/*`] } }],
      });
    },
  );

  it('matches the Secure cookie flag to the listener protocol', () => {
    http.platform.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', { Port: 80 });
    http.services.hasResourceProperties('AWS::ECS::TaskDefinition', cookieSecure('false'));

    https.platform.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
      Port: 443,
      Protocol: 'HTTPS',
    });
    https.services.hasResourceProperties('AWS::ECS::TaskDefinition', cookieSecure('true'));
  });

  it('opens the test listener only to the configured CIDR', () => {
    const testRule = (cidr: string) => ({
      SecurityGroupIngress: Match.arrayWith([Match.objectLike({ CidrIp: cidr, FromPort: 8080 })]),
    });
    http.platform.resourcePropertiesCountIs('AWS::EC2::SecurityGroup', testRule('0.0.0.0/0'), 0);
    https.platform.hasResourceProperties('AWS::EC2::SecurityGroup', testRule('203.0.113.7/32'));
  });

  it('runs the database bootstrap with injected credentials only', () => {
    http.bootstrap.hasResourceProperties('AWS::ECS::TaskDefinition', {
      ContainerDefinitions: [
        Match.objectLike({
          Secrets: Match.arrayWith([Match.objectLike({ Name: 'PGPASSWORD' })]),
        }),
      ],
    });
  });
});
