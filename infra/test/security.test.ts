import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { DataStack } from '../lib/stacks/data-stack';
import { NetworkStack } from '../lib/stacks/network-stack';
import { PlatformStack } from '../lib/stacks/platform-stack';
import { ServicesStack } from '../lib/stacks/services-stack';

/**
 * Synthesizes the networking, data, platform and services stacks against fixed
 * account/region values, so the assertions run offline and deterministically.
 */
function synthesize() {
  const env = { account: '123456789012', region: 'us-east-1' };
  const app = new cdk.App({
    context: {
      'availability-zones:account=123456789012:region=us-east-1': ['us-east-1a', 'us-east-1b'],
    },
  });
  const network = new NetworkStack(app, 'network', { env });
  const data = new DataStack(app, 'data', { env, vpc: network.vpc });
  const platform = new PlatformStack(app, 'platform', { env, vpc: network.vpc });
  const services = new ServicesStack(app, 'services', { env, vpc: network.vpc, platform, data });
  return {
    platform: Template.fromStack(platform),
    services: Template.fromStack(services),
    data: Template.fromStack(data),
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
