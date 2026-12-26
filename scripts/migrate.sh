#!/usr/bin/env bash
# Run schema migrations as one-off ECS tasks, using each service's latest task definition.
# Usage: migrate.sh [service...]   (default: auth orders)
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/run-task.sh"

if [[ $# -eq 0 ]]; then
  set -- auth orders
fi
for service in "$@"; do
  echo "Migrating ${service}"
  security_group="$(stack_output microservices-services "${service}SecurityGroupId")"
  run_task "microservices-${service}" "$security_group" app \
    '{"containerOverrides":[{"name":"app","command":["node","dist/migrate.js"]}]}'
done
