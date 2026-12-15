import { it, expect } from "vitest";
import { business, summary, candidates, canAct, type Report, type Person } from "./cctv-model";
const row = {
  id: "source",
  employee: "id1",
  kind: "Incident",
  name: "Sample",
  state: "To review",
  canReview: true,
  type: "Payout",
  place: "T1",
  shift: "N",
  area: "game",
  department: "Pit",
} as Report;
it("uses the 11:00 EAT business boundary across year-end", () => {
  expect(business("2027-01-01T10:59")).toBe("2026-12-31");
  expect(business("2027-01-01T11:00")).toBe("2027-01-01");
});
it("counts unique reports independently from participants and preserves repeat identities", () => {
  const all = [row, { ...row, employee: "id2" }, { ...row, id: "second", state: "Case linked" }];
  for (const dimension of ["Table / area", "Shift", "Department", "Incident type"] as const)
    expect(summary(all, dimension)[0]).toMatchObject({ total: 2, pending: 1, linked: 1 });
  expect(summary(all, "Repeat by employee")).toHaveLength(1);
  expect(summary(all.slice(0, 2), "Repeat by employee")).toEqual([]);
});
it("keeps the correct department and puts the recorded arrival first", () => {
  const staff = [
    { id: "1", department: "Pit", name: "A", present: false, plans: [{}, {}] },
    { id: "2", department: "Pit", name: "B", present: true, plans: [] },
    { id: "3", department: "Floor", name: "C", plans: [] },
  ] as Person[];
  expect(candidates(staff, "game").map((p) => p.id)).toEqual(["2", "1"]);
  expect(candidates(staff, "floor").map((p) => p.id)).toEqual(["3"]);
});
it("does not offer new reviews for an assigned colleague, closed report or linked case", () => {
  expect(canAct(row)).toBe(true);
  expect(canAct({ ...row, canReview: false })).toBe(false);
  for (const state of ["No violation", "Coaching", "Case linked"])
    expect(canAct({ ...row, state })).toBe(false);
});
