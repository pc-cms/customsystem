/**
 * Canonical wallet taxonomy (Office > Wallets, Finance Hub compatible).
 * Groups drive the default UI ordering; canonical codes are the stable keys
 * Finance Hub maps against. Never rename a canonical code.
 */

export const WALLET_GROUPS = [
  "cash",
  "banks",
  "mobile_money",
  "digital_wallets",
  "selcom",
  "operational_safes",
  "legacy_other",
] as const;

export type WalletGroup = (typeof WALLET_GROUPS)[number];

export const WALLET_GROUP_LABELS: Record<WalletGroup, string> = {
  cash: "CASH",
  banks: "BANKS",
  mobile_money: "MOBILE MONEY",
  digital_wallets: "DIGITAL WALLETS",
  selcom: "SELCOM",
  operational_safes: "OPERATIONAL SAFES",
  legacy_other: "LEGACY / OTHER",
};

export const WALLET_GROUP_ORDER: Record<string, number> = WALLET_GROUPS.reduce(
  (acc, g, i) => ({ ...acc, [g]: i }),
  {} as Record<string, number>,
);

/** Default wallet kind offered when a group is picked in the create/edit dialog. */
export const WALLET_GROUP_KINDS: Record<WalletGroup, string[]> = {
  cash: ["cash"],
  banks: ["bank"],
  mobile_money: ["mobile_money"],
  digital_wallets: ["digital_wallet"],
  selcom: ["selcom"],
  operational_safes: ["safe", "cage"],
  legacy_other: ["cash", "bank", "mobile_money", "safe", "cage", "external", "digital_wallet", "selcom"],
};

/** Fallback classification for legacy rows that have no wallet_group yet. */
export const groupOfWallet = (w: { wallet_group?: string | null; kind?: string | null }): WalletGroup => {
  const g = w.wallet_group as WalletGroup | undefined;
  if (g && WALLET_GROUPS.includes(g)) return g;
  switch (w.kind) {
    case "cash":
      return "cash";
    case "bank":
      return "banks";
    case "mobile_money":
      return "mobile_money";
    case "digital_wallet":
      return "digital_wallets";
    case "selcom":
      return "selcom";
    case "safe":
    case "cage":
      return "operational_safes";
    default:
      return "legacy_other";
  }
};

export const walletGroupLabel = (g: string): string =>
  WALLET_GROUP_LABELS[g as WalletGroup] || "LEGACY / OTHER";

/**
 * Permanent canonical wallets that exist on EVERY casino location and must
 * never be classified as legacy, archived, or merged into another wallet.
 * "Legacy / Other" is only for genuinely unclassified historical wallets.
 */
export const PERMANENT_CANONICAL_WALLETS: { name: string; code: string; group: WalletGroup }[] = [
  { name: "Main Phone", code: "MM_MAIN_PHONE_TZS", group: "mobile_money" },
  { name: "Safe Live", code: "SAFE_LIVE_TZS", group: "operational_safes" },
  { name: "Safe Slots", code: "SAFE_SLOTS_TZS", group: "operational_safes" },
];

export const isPermanentCanonicalWallet = (w: { name?: string | null; canonical_code?: string | null }): boolean =>
  PERMANENT_CANONICAL_WALLETS.some(p => p.code === w.canonical_code || p.name === w.name);

/** Currencies largest to smallest — the app-wide order. */
const WALLET_CURRENCY_ORDER: Record<string, number> = { TZS: 0, USD: 1, EUR: 2, GBP: 3, KES: 4 };

type SortableWallet = {
  wallet_group?: string | null;
  kind?: string | null;
  sort_order?: number | null;
  currency?: string | null;
  name?: string | null;
};

/**
 * One wallet order for every casino and every list:
 * group → sort_order → currency (TZS, USD, EUR, GBP, KES) → name.
 */
export const compareWallets = (a: SortableWallet, b: SortableWallet): number => {
  const g = (WALLET_GROUP_ORDER[groupOfWallet(a)] ?? 99) - (WALLET_GROUP_ORDER[groupOfWallet(b)] ?? 99);
  if (g !== 0) return g;
  const s = Number(a.sort_order || 0) - Number(b.sort_order || 0);
  if (s !== 0) return s;
  const cur = (w: SortableWallet) => WALLET_CURRENCY_ORDER[String(w.currency || "TZS").toUpperCase()] ?? 99;
  const c = cur(a) - cur(b);
  if (c !== 0) return c;
  return String(a.name || "").localeCompare(String(b.name || ""));
};
