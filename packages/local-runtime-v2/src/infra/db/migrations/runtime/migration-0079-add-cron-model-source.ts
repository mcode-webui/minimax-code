import type { MigrationDatabase, MigrationEntry } from '../../migrate.js';

/**
 * Scheduled-task model source is stored next to the existing model string so an account
 * fixed at creation survives restarts. Legacy rows remain NULL: on a multi-account host an
 * official legacy task must be confirmed by an edit before it may run.
 */
export const migration: MigrationEntry = {
  version: 79,
  name: 'add_cron_model_source',
  up: addCronModelSource,
};

function addCronModelSource(database: MigrationDatabase): void {
  const columns = new Set(
    database
      .prepare('PRAGMA table_info(local_runtime_v2_cron_definitions)')
      .all()
      .map((row) => (row as { readonly name?: unknown }).name)
      .filter((name): name is string => typeof name === 'string'),
  );
  if (columns.size === 0 || columns.has('model_source')) return;
  database.exec('ALTER TABLE local_runtime_v2_cron_definitions ADD COLUMN model_source TEXT;');
}
