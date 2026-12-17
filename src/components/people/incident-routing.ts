// Topic hints for human review. Never used as a finding, assignment or payroll input.
export const cutoff = "2026-12-15T19:24:19.165553Z";
// Last observed legacy source in Arusha before structured reports. No rolling import.
export const archiveEnd = (aru: boolean) => aru ? "2026-12-16T19:20:48.766366Z" : cutoff;

type Mention = {dealer_name?: string | null; inspector_name?: string | null; employees?: string | null};
const normalizePerson = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
export function staffMentions(row: Mention, staff: {id: string; label: string}[]) {
  return [["Dealer", row.dealer_name], ["Inspector", row.inspector_name], ["Staff", row.employees]]
    .flatMap(([duty,value]) => {
      if (!value?.trim()) return [];
      const name = value.trim();
      const target = normalizePerson(name);
      const exact = target.includes(" ") && !/[,;&/]/.test(target)
        ? staff.filter(s => normalizePerson(s.label.split(" · ")[0]) === target) : [];
      return [{duty, name, match:exact.length === 1 ? exact[0] : undefined}];
    });
}
export const rules = [
  [
    "T01",
    "Clear hands",
    "clear(ing|ed)? (of )?(the |his |her )?hands|wash(ing|ed)? (his |her |the )?hands|hands clear",
  ],
  [
    "T02",
    "Table visibility",
    "hid(den|ing)? (the )?(chips|cards)|cover(ed|ing)? (the )?(chips|cards|payout)",
  ],
  [
    "T03",
    "Dealing sequence",
    "wrong (card|hand|call|sequence)|extra card|deal(t|ing)? (a |an )?(extra|wrong)|misdeal|missed (a )?card|card (exposed|face up)|burn card",
  ],
  ["T04", "Betting closed", "late bet|after (the )?(no more bets|betting|ball|spin)|no more bets|past post"],
  [
    "T05",
    "Payout stopped",
    "(before|prior to) (the )?(payment|payout|paying)|stopped (the )?(payout|payment)|prevented (a |an )?(wrong|over|under)",
  ],
  [
    "T06",
    "Table payment difference",
    "over[ -]?(paid|payment|paying)|under[ -]?(paid|payment|paying)|paid (more|less|extra)|short paid|paid twice|paid (a |the )?(losing|wrong) (bet|player|amount|number)",
  ],
  [
    "T07",
    "Independent check",
    "inspector (did not|didn.t|failed to|was not) (verify|check|confirm|double|counter)|self.check",
  ],
  [
    "T08",
    "Live table handover",
    "(relief|reliev|chang(e|ing) (the )?dealer).{0,26}(during|while|live game|unfinished)",
  ],
  [
    "T09",
    "Table chip movement",
    "(unrecorded|without (a )?(slip|record|approval)).{0,25}(fill|credit|chip)|chip transfer|table fill",
  ],
  [
    "T10",
    "Table limits",
    "above (the )?(table )?(limit|maximum)|below (the )?minimum|exceed(ed|ing)? (the )?table limit",
  ],
  ["T11", "Unclaimed chips", "(unclaimed|dropped|lost|found) (a |the )?chip|chip(s)? (on|from) the floor"],
  ["C01", "Banknote count", "(banknote|bank note|notes).{0,25}(face up|separat|group|count)"],
  ["C02", "Cash-out confirmation", "cash.?out.{0,25}(confirm|announc)"],
  [
    "C03",
    "Cash exchange",
    "wrong exchange|incorrect exchange|exchange rate|cashier.{0,18}(overpaid|underpaid)",
  ],
  ["C04", "Drawer handover", "shared (drawer|till)|cashier.{0,18}handover"],
  ["C05", "Payment approval", "(payout|payment).{0,20}without (the )?(manager|approval|authori)"],
  [
    "C06",
    "Reconciliation variance",
    "(cash|till|drawer|float|cage).{0,18}(shortage|overage|surplus|deficit)",
  ],
  ["C07", "Unconfirmed funds", "unconfirmed (funds|payment)|unauthori[sz]ed credit"],
  ["S01", "Guest play", "(played|playing|betting) (on behalf of|for) (a |the )?(customer|guest|player)"],
  ["S02", "Machine access", "(opened|reset).{0,16}(slot|machine).{0,20}without"],
  ["S03", "Jackpot verification", "jackpot.{0,32}(unverified|without|twice|duplicate)"],
  ["K01", "Admission check", "(admit|entry|enter).{0,25}(without id|age check|minor|underage)"],
  ["K02", "Admission restrictions", "self.exclu|banned (player|guest|customer)"],
  ["K03", "Reporting process", "tipping off|suspicious transaction"],
  ["K04", "Information handling", "(shared|disclosed|sent).{0,18}(footage|personal information|cctv video)"],
  ["B01", "Drink approval", "(drink|beer|beverage).{0,30}without (an |a |the )?(order|approval|permission)"],
  ["B02", "Bar recording", "unrecorded (void|waste|return)|unmeasured (drink|serving)"],
  ["B03", "Stock variance", "(bar|stock).{0,20}(shortage|variance|discrepancy)"],
  ["B04", "Bar procurement", "bartender.{0,28}(purchase|procurement|receipt)"],
  [
    "A01",
    "Arrival or departure time",
    "(came|arrived|reported|returned|reporting|coming) (to work )?late|late (arrival|for work|on duty)|left (work )?early",
  ],
  [
    "A02",
    "Post coverage",
    "absent from|left (his |her |the )?(post|premises|station|casino) without|absconded",
  ],
  [
    "A03",
    "Attention at work",
    "(using|used|use of|playing with|checking) (his |her |a |the )?(mobile |cell )?phone|sleeping|asleep",
  ],
  ["A04", "Fitness review", "alcohol test|breathaly[sz]er"],
  ["A05", "Work instruction", "refused to follow (a |the )?instruction|abusive language"],
  ["A06", "Integrity review", "suspected collusion|evidence destruction"],
  ["H01", "Cleaning safety", "wet floor|cleaning.{0,25}(hazard|during game)"],
  ["H02", "Found property", "lost and found|found property"],
  ["I01", "System access", "shared (password|credentials)|unauthori[sz]ed (login|system access)"],
  [
    "I02",
    "Recording continuity",
    "(missing|lost) footage|time drift|camera (offline|fault)|recording (failure|error)",
  ],
  ["I03", "System recovery", "backup (failure|failed)|restore failed"],
  [
    "M01",
    "Report follow-up",
    "unsigned report|missing explanation|failed to (record|file) (an |the )?incident",
  ],
  ["M02", "Independent approval", "self.approv|suppress(ed|ing)? (a |the )?report"],
] as const;
const tests = rules.map(([code, label, pattern]) => ({ code, label, pattern: new RegExp(pattern) }));
const caution = new RegExp(
  "(not |no |without |avoided |prevented |stopped |almost |before |would have |could have |attempted |was about to |didn.t |did not |wasn.t )",
);
export function topic(r: {
  department: string | null;
  incident: string | null;
  comments: string | null;
  incident_date: string;
}) {
  const facts = [r.incident, r.comments]
    .filter((x) => x != null)
    .join(" ")
    .toLowerCase()
    .replace(/\s+/g, " ");
  const game = ["pit", "game", "live game", "table games"].includes(r.department?.toLowerCase().trim() || "");
  const matched = tests.filter((t) => (!t.code.startsWith("T") || game) && t.pattern.test(facts));
  if (r.incident_date < "2026-04-01") return "Check date";
  if (matched.length !== 1 || caution.test(facts)) return "Manual review";
  return matched[0].code + " · " + matched[0].label;
}
