import { describe, expect, it } from "vitest";
import { getRolesForTable, getBreaklistTableName } from "@/lib/currency";

describe("Break List table assignments", () => {
  it.each([1, 2, 3])("offers CP%s dealer and inspector positions", (number) => {
    const name = `Club Poker ${number}`;
    const roles = getRolesForTable(name, "Club Poker");
    expect(roles).toEqual(["CP", "Pi"]);
    expect(roles.map(role => `${getBreaklistTableName(name)}${role === "Pi" ? "i" : ""}`))
      .toEqual([`CP${number}`, `CP${number}i`]);
  });

  it("keeps legacy Club assignments unchanged", () => {
    expect(getRolesForTable("Club", "Club Poker")).toEqual(["CP"]);
    expect(getBreaklistTableName("Club")).toBe("Club");
  });

  it("offers dealer and inspector assignments for N01 Niu Niu", () => {
    expect(getRolesForTable("N01", "Niu Niu")).toEqual(["P", "Pi"]);
  });

  it.each(["Baccarat", "Poker", "Omaha", "PLO"])(
    "offers assignments for configured %s tables",
    (game) => {
      expect(getRolesForTable("T01", game)).toEqual(["P", "Pi"]);
    },
  );
});