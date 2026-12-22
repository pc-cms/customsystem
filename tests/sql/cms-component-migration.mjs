import assert from "node:assert/strict";

// Component fixtures intentionally omit other domains' catalogs. The release-train test
// applies the complete, unmodified migration files including the shared recovery envelope.
export function componentMigration(sql, firstBusinessStatement) {
  const start = sql.indexOf(firstBusinessStatement);
  const end = sql.indexOf("INSERT INTO cms_release_recovery_0124.steps", start);
  assert.ok(start >= 0 && end > start, "expected checked-in business and recovery boundaries");
  return sql.slice(start, end).replace(/--> statement-breakpoint\s*$/, "").trimEnd() + "\n";
}
