-- Role setup, run by the one-off bootstrap task as the Aurora admin. Safe to re-run.
-- Each service owns its own schema and logs in with its own role, so auth cannot read orders.

SELECT 'CREATE ROLE auth_app LOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'auth_app') \gexec
SELECT 'CREATE ROLE orders_app LOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'orders_app') \gexec

ALTER ROLE auth_app PASSWORD :'auth_password';
ALTER ROLE orders_app PASSWORD :'orders_password';

-- The Aurora admin is not a superuser. Since PostgreSQL 16 it must be a member of a role
-- before it can create objects owned by that role.
GRANT auth_app, orders_app TO CURRENT_USER;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION auth_app;
CREATE SCHEMA IF NOT EXISTS orders AUTHORIZATION orders_app;

GRANT CONNECT ON DATABASE app TO auth_app, orders_app;
