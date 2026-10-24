#!/usr/bin/env bash
# One-time: create least-privilege DB roles for auth and orders, using passwords from Secrets Manager.
# Requires psql, jq, and the AWS CLI. DB_HOST is the Aurora writer endpoint (see the data stack outputs).
set -euo pipefail

: "${AWS_REGION:?set AWS_REGION}"
: "${DB_HOST:?set DB_HOST to the Aurora writer endpoint}"

read_secret_field() {
  aws secretsmanager get-secret-value --region "$AWS_REGION" --secret-id "$1" \
    --query SecretString --output text | jq -r ".$2"
}

ADMIN_PASSWORD="$(read_secret_field microservices/aurora/admin password)"
AUTH_PASSWORD="$(read_secret_field microservices/db/auth password)"
ORDERS_PASSWORD="$(read_secret_field microservices/db/orders password)"

PGPASSWORD="$ADMIN_PASSWORD" psql "host=${DB_HOST} dbname=app user=app_admin sslmode=require" \
  -v ON_ERROR_STOP=1 \
  -v auth_password="$AUTH_PASSWORD" \
  -v orders_password="$ORDERS_PASSWORD" \
  -f "$(dirname "$0")/bootstrap-db.sql"
