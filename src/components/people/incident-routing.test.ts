import { expect, it } from "vitest";
import { rules, topic } from "./incident-routing";
const report = { incident_date: "2026-05-01", incident: "Procedure", department: "game", comments: null };
it("offers 42 different review categories and never forces a code from a generic or ambiguous description", () => {
  expect(new Set(rules.map((r) => r[0])).size).toBe(42);
  expect(topic(report)).toBe("Manual review");
  expect(topic({ ...report, comments: "Overpayment" })).toMatch(/^T06/);
  expect(topic({ ...report, comments: "Overpayment and late bet" })).toBe("Manual review");
  expect(topic({ ...report, comments: "Prevented overpayment" })).toBe("Manual review");
  expect(topic({ ...report, department: "Floor", comments: "Overpayment" })).toBe("Manual review");
  expect(topic({ ...report, incident_date: "0001-10-28" })).toBe("Check date");
});
