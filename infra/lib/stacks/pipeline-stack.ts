import { Stack, type StackProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { SERVICES, type ServiceName } from '../config';
import { ServicePipeline, type GitHubSource } from '../constructs/service-pipeline';
import type { MicroService } from '../constructs/microservice';
import type { PlatformStack } from './platform-stack';

export interface PipelineStackProps extends StackProps {
  platform: PlatformStack;
  services: Record<ServiceName, MicroService>;
  github: GitHubSource;
}

/** One independent pipeline per service, so a change to orders never redeploys auth. */
export class PipelineStack extends Stack {
  public readonly pipelines: Record<ServiceName, ServicePipeline>;

  constructor(scope: Construct, id: string, props: PipelineStackProps) {
    super(scope, id, props);

    this.pipelines = Object.fromEntries(
      SERVICES.map((definition) => {
        const service = props.services[definition.name];
        return [
          definition.name,
          new ServicePipeline(this, {
            definition,
            service: service.service,
            taskFamily: service.taskDefinition.family,
            repository: props.platform.repositories[definition.name],
            blueTargetGroup: service.blueTargetGroup,
            greenTargetGroup: service.greenTargetGroup,
            prodListener: props.platform.prodListener,
            testListener: props.platform.testListener,
            github: props.github,
          }),
        ];
      }),
    ) as Record<ServiceName, ServicePipeline>;
  }
}
