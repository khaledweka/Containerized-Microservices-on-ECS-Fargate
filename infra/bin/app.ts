#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { NetworkStack } from '../lib/stacks/network-stack';
import { DataStack } from '../lib/stacks/data-stack';
import { PlatformStack } from '../lib/stacks/platform-stack';
import { ServicesStack } from '../lib/stacks/services-stack';
import { PipelineStack } from '../lib/stacks/pipeline-stack';
import { PROJECT } from '../lib/config';

const app = new cdk.App();

/**
 * GitHub connection and repo are deploy-time settings, not code. Pass them with:
 *   cdk deploy --all -c connectionArn=arn:aws:codeconnections:... -c githubOwner=you -c githubRepo=repo
 */
function requireContext(key: string): string {
  const value = app.node.tryGetContext(key);
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Missing CDK context value "${key}". Pass it with -c ${key}=<value>.`);
  }
  return value;
}

const env: cdk.Environment = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION,
};

const network = new NetworkStack(app, `${PROJECT}-network`, { env });
const data = new DataStack(app, `${PROJECT}-data`, { env, vpc: network.vpc });
const platform = new PlatformStack(app, `${PROJECT}-platform`, { env, vpc: network.vpc });
const services = new ServicesStack(app, `${PROJECT}-services`, {
  env,
  vpc: network.vpc,
  platform,
  data,
});
new PipelineStack(app, `${PROJECT}-pipeline`, {
  env,
  platform,
  services: services.services,
  github: {
    connectionArn: requireContext('connectionArn'),
    owner: requireContext('githubOwner'),
    repo: requireContext('githubRepo'),
    branch: (app.node.tryGetContext('githubBranch') as string | undefined) ?? 'main',
  },
});

cdk.Tags.of(app).add('Project', PROJECT);
cdk.Tags.of(app).add('ManagedBy', 'cdk');
