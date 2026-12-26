#!/usr/bin/env bash
# First-time bootstrap: build and push all three service images as the ":bootstrap" tag.
# CDK's ECS services need an image to exist before the pipelines take over.
# Tags are immutable, so re-running requires deleting the old :bootstrap image first.
set -euo pipefail

: "${AWS_REGION:?set AWS_REGION}"

# The Docker build context is the repo root, wherever this script is called from.
cd "$(dirname "${BASH_SOURCE[0]}")/.."

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
REGISTRY="${ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"

aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$REGISTRY"

for service in auth orders notifications; do
  image="${REGISTRY}/microservices/${service}:bootstrap"
  echo "Building ${image}"
  docker build --platform linux/amd64 -f services/Dockerfile --build-arg SERVICE="$service" -t "$image" .
  docker push "$image"
done
