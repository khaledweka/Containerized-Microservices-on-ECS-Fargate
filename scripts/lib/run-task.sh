# Sourced by bootstrap-db.sh and migrate.sh. Runs a one-off Fargate task and fails if it fails.
: "${AWS_REGION:?set AWS_REGION}"
export AWS_REGION

stack_output() { # <stack> <output key>
  local value
  value="$(aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text)"
  if [[ -z "$value" || "$value" == "None" ]]; then
    echo "Output $2 not found on stack $1. Is it deployed?" >&2
    return 1
  fi
  echo "$value"
}

run_task() { # <task definition> <security group> <container> [overrides json]
  local cluster subnets arn exit_code
  local overrides="${4:-}"
  if [[ -z "$overrides" ]]; then
    overrides='{}'
  fi
  cluster="$(stack_output microservices-db-bootstrap ClusterName)"
  subnets="$(stack_output microservices-db-bootstrap SubnetIds)"
  arn="$(aws ecs run-task --region "$AWS_REGION" --cluster "$cluster" --launch-type FARGATE \
    --task-definition "$1" --overrides "$overrides" \
    --network-configuration "awsvpcConfiguration={subnets=[$subnets],securityGroups=[$2],assignPublicIp=DISABLED}" \
    --query 'tasks[0].taskArn' --output text)"
  if [[ -z "$arn" || "$arn" == "None" ]]; then
    echo "ECS did not start the task" >&2
    return 1
  fi
  echo "Started $arn, waiting for it to finish..."
  aws ecs wait tasks-stopped --region "$AWS_REGION" --cluster "$cluster" --tasks "$arn"
  exit_code="$(aws ecs describe-tasks --region "$AWS_REGION" --cluster "$cluster" --tasks "$arn" \
    --query "tasks[0].containers[?name=='$3'].exitCode | [0]" --output text)"
  if [[ "$exit_code" != "0" ]]; then
    echo "Task failed (exit code: $exit_code). Reason and logs:" >&2
    aws ecs describe-tasks --region "$AWS_REGION" --cluster "$cluster" --tasks "$arn" \
      --query 'tasks[0].stoppedReason' --output text >&2
    echo "See the CloudWatch log group of task definition $1" >&2
    return 1
  fi
  echo "Task succeeded"
}
