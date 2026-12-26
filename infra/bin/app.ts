#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { NetworkStack } from '../lib/stacks/network-stack';
import { DataStack } from '../lib/stacks/data-stack';
import { DbBootstrapStack } from '../lib/stacks/db-bootstrap-stack';
import { PlatformStack } from '../lib/stacks/platform-stack';
import { ServicesStack } from '../lib/stacks/services-stack';
import { PipelineStack } from '../lib/stacks/pipeline-stack';
import { PROJECT } from '../lib/config';

const app = new cdk.App();

/** Deploy-time settings come from CDK context (`-c key=value`), not code. */
function optionalContext(key: string): string | undefined {
  const value: unknown = app.node.tryGetContext(key);
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function requireContext(key: string): string {
  const value = optionalContext(key);
  if (value === undefined) {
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
const platform = new PlatformStack(app, `${PROJECT}-platform`, {
  env,
  vpc: network.vpc,
  certificateArn: optionalContext('certificateArn'),
  testListenerCidr: optionalContext('testListenerCidr'),
});
new DbBootstrapStack(app, `${PROJECT}-db-bootstrap`, { env, vpc: network.vpc, platform, data });
const services = new ServicesStack(app, `${PROJECT}-services`, {
  env,
  vpc: network.vpc,
  platform,
  data,
});

// The pipelines need a GitHub connection, which does not exist yet on the first deploys.
if (optionalContext('connectionArn')) {
  new PipelineStack(app, `${PROJECT}-pipeline`, {
    env,
    platform,
    services: services.services,
    github: {
      connectionArn: requireContext('connectionArn'),
      owner: requireContext('githubOwner'),
      repo: requireContext('githubRepo'),
      branch: optionalContext('githubBranch') ?? 'master',
    },
  });
}

cdk.Tags.of(app).add('Project', PROJECT);
cdk.Tags.of(app).add('ManagedBy', 'cdk');
