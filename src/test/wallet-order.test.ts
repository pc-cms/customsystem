import { describe, it, expect } from "vitest";
import { compareWallets } from "@/lib/wallet-groups";

const w = (name: string, kind: string, currency = "TZS", sort_order = 0) => ({ name, kind, currency, sort_order });

describe("wallet list order", () => {
  it("is Cash, Banks, Mobile Money, Digital, Selcom, Safes — the same for any input order", () => {
    const list = [
      w("Safe Live", "safe", "TZS", 10), w("WeChat", "digital_wallet", "TZS", 106), w("Selcom TZS", "selcom", "TZS", 30),
      w("M-Pesa", "mobile_money", "TZS", 100), w("CRDB TZS", "bank"), w("Cash KES", "cash", "KES"), w("Cash TZS", "cash"),
    ];
    const names = (l: typeof list) => [...l].sort(compareWallets).map((x) => x.name);
    const expected = ["Cash TZS", "Cash KES", "CRDB TZS", "M-Pesa", "WeChat", "Selcom TZS", "Safe Live"];
    expect(names(list)).toEqual(expected);
    expect(names([...list].reverse())).toEqual(expected);
  });
  it("orders cash wallets TZS, USD, EUR, GBP, KES", () => {
    const cash = ["GBP", "KES", "EUR", "TZS", "USD"].map((c) => w(`Cash ${c}`, "cash", c));
    expect(cash.sort(compareWallets).map((x) => x.currency)).toEqual(["TZS", "USD", "EUR", "GBP", "KES"]);
  });
});
