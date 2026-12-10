// One process's attempt to commit a PTC WebUI overlay row.
//
// The resolver's convergence argument is a real SQLite compare-and-swap, so the
// test that proves it has to run two OS processes, not two objects in one
// process. This child takes the exact row it observed and the row it wants to
// write; exit 0 means it won the swap, 1 means another process got there first.
import Database from "better-sqlite3";

const [databasePath, key, expectedValueJson, nextValueJson] = process.argv.slice(2);
if (!databasePath || !key || expectedValueJson === undefined || nextValueJson === undefined) {
  process.exit(2);
}
const database = new Database(databasePath, { timeout: 5_000 });
try {
  const result = database
    .prepare("UPDATE local_runtime_preferences SET value_json = ? WHERE key = ? AND value_json = ?")
    .run(nextValueJson, key, expectedValueJson);
  process.exit(result.changes === 1 ? 0 : 1);
} catch {
  process.exit(2);
} finally {
  database.close();
}
