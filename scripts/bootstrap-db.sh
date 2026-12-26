#!/usr/bin/env bash
# Create the per-service DB roles and schemas by running the one-off bootstrap task inside the VPC.
# Aurora is not reachable from outside. Needs the db-bootstrap stack. Safe to re-run.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/run-task.sh"

task_definition="$(stack_output microservices-db-bootstrap TaskDefinitionArn)"
security_group="$(stack_output microservices-db-bootstrap SecurityGroupId)"
run_task "$task_definition" "$security_group" bootstrap
