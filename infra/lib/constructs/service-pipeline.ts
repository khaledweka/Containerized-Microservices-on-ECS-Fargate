import { Duration } from 'aws-cdk-lib';
import * as codebuild from 'aws-cdk-lib/aws-codebuild';
import * as codedeploy from 'aws-cdk-lib/aws-codedeploy';
import * as codepipeline from 'aws-cdk-lib/aws-codepipeline';
import * as cpactions from 'aws-cdk-lib/aws-codepipeline-actions';
import type * as ecr from 'aws-cdk-lib/aws-ecr';
import type * as ecs from 'aws-cdk-lib/aws-ecs';
import type * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import type { ServiceDefinition } from '../config';

export interface GitHubSource {
  connectionArn: string;
  owner: string;
  repo: string;
  branch: string;
}

export interface ServicePipelineProps {
  definition: ServiceDefinition;
  service: ecs.FargateService;
  taskFamily: string;
  repository: ecr.IRepository;
  blueTargetGroup: elbv2.ApplicationTargetGroup;
  greenTargetGroup: elbv2.ApplicationTargetGroup;
  prodListener: elbv2.IApplicationListener;
  testListener: elbv2.IApplicationListener;
  github: GitHubSource;
}

/**
 * CI/CD for one service:
 *   Source (GitHub via CodeConnections, path-filtered triggers)
 *   -> Build (lint, test, Docker build, Trivy gate, push, emit taskdef + appspec)
 *   -> Deploy (CodeDeploy ECS blue/green, canary, automatic rollback on failure)
 */
export class ServicePipeline extends Construct {
  public readonly pipeline: codepipeline.Pipeline;
  public readonly deploymentGroup: codedeploy.EcsDeploymentGroup;

  constructor(scope: Construct, props: ServicePipelineProps) {
    super(scope, `${props.definition.name}Pipeline`);
    const { definition, github } = props;

    const sourceOutput = new codepipeline.Artifact('Source');
    const buildOutput = new codepipeline.Artifact('BuildOutput');

    const project = new codebuild.PipelineProject(this, 'Build', {
      projectName: `microservices-${definition.name}-build`,
      environment: {
        buildImage: codebuild.LinuxBuildImage.STANDARD_7_0,
        // Required for `docker build` and the Trivy container scan.
        privileged: true,
      },
      buildSpec: codebuild.BuildSpec.fromSourceFilename('buildspec/buildspec.yml'),
      environmentVariables: {
        SERVICE_NAME: { value: definition.name },
        ECR_REPO_URI: { value: props.repository.repositoryUri },
        TASK_FAMILY: { value: props.taskFamily },
        CONTAINER_NAME: { value: 'app' },
      },
      timeout: Duration.minutes(20),
    });
    props.repository.grantPullPush(project);
    project.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ecs:DescribeTaskDefinition'],
        resources: ['*'],
      }),
    );

    this.deploymentGroup = new codedeploy.EcsDeploymentGroup(this, 'DeploymentGroup', {
      service: props.service,
      blueGreenDeploymentConfig: {
        blueTargetGroup: props.blueTargetGroup,
        greenTargetGroup: props.greenTargetGroup,
        listener: props.prodListener,
        testListener: props.testListener,
        terminationWaitTime: Duration.minutes(5),
      },
      deploymentConfig: codedeploy.EcsDeploymentConfig.CANARY_10PERCENT_5MINUTES,
      autoRollback: { failedDeployment: true },
    });

    const sourceAction = new cpactions.CodeStarConnectionsSourceAction({
      actionName: 'Source',
      connectionArn: github.connectionArn,
      owner: github.owner,
      repo: github.repo,
      branch: github.branch,
      output: sourceOutput,
      triggerOnPush: false,
    });

    this.pipeline = new codepipeline.Pipeline(this, 'Pipeline', {
      pipelineName: `microservices-${definition.name}`,
      pipelineType: codepipeline.PipelineType.V2,
      triggers: [
        {
          providerType: codepipeline.ProviderType.CODE_STAR_SOURCE_CONNECTION,
          gitConfiguration: {
            sourceAction,
            // Only changes to this service, shared code, or the build contract start its pipeline.
            pushFilter: [
              {
                branchesIncludes: [github.branch],
                filePathsIncludes: [
                  `services/${definition.name}/**`,
                  'services/common/**',
                  'services/Dockerfile',
                  'buildspec/**',
                ],
              },
            ],
          },
        },
      ],
      stages: [
        {
          stageName: 'Source',
          actions: [sourceAction],
        },
        {
          stageName: 'Build',
          actions: [
            new cpactions.CodeBuildAction({
              actionName: 'BuildAndScan',
              project,
              input: sourceOutput,
              outputs: [buildOutput],
            }),
          ],
        },
        {
          stageName: 'Deploy',
          actions: [
            new cpactions.CodeDeployEcsDeployAction({
              actionName: 'BlueGreenDeploy',
              deploymentGroup: this.deploymentGroup,
              appSpecTemplateInput: buildOutput,
              taskDefinitionTemplateInput: buildOutput,
              containerImageInputs: [
                { input: buildOutput, taskDefinitionPlaceholder: 'IMAGE1_NAME' },
              ],
            }),
          ],
        },
      ],
    });
  }
}
