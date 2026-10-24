-- One-time role setup. Run via scripts/bootstrap-db.sh as the Aurora admin.
-- Each service owns its own schema and logs in with its own role, so auth cannot read orders.

\set ON_ERROR_STOP on

CREATE ROLE auth_app LOGIN;
ALTER ROLE auth_app PASSWORD :'auth_password';
CREATE SCHEMA auth AUTHORIZATION auth_app;

CREATE ROLE orders_app LOGIN;
ALTER ROLE orders_app PASSWORD :'orders_password';
CREATE SCHEMA orders AUTHORIZATION orders_app;

GRANT CONNECT ON DATABASE app TO auth_app, orders_app;
