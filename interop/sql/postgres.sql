-- SPDX-License-Identifier: Apache-2.0
-- Use psql -X -qAt -v ON_ERROR_STOP=1 -f interop/sql/postgres.sql
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
\ir warehouse.sql
COMMIT;
