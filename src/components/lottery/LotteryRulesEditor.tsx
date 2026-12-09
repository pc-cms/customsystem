/**
 * LotteryRulesEditor — the collapsible Rules panel of Live Lottery and Slot
 * Lottery. It shows the amounts in effect and any saved change that starts on
 * a later business day. Editing alone never recalculates a report: saved
 * amounts apply from the next business day. Slot Lottery may additionally
 * recalculate the recorded days of a week that is not closed — that choice is
 * made by the page (onSave), never here.
 */
import { Save, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FormGrid } from "@/components/ui/form-grid";
import { formatNumberSpaces } from "@/lib/currency";
import { fmtDateOnly, fmtDateTime } from "@/lib/format-date";
import { parseRuleAmount } from "@/lib/lottery-tickets";
import { describeRule, type KindRules, type LotteryKind, type LotteryRule } from "@/lib/lottery-ledger";
import { useLotteryRuleDraft } from "@/hooks/use-lottery-rule-draft";
import { LotteryNotice, LotteryRuleField, LotteryRulesPanel, type RuleState } from "@/components/lottery/LotteryParts";

export interface LotteryRuleFieldDef<K extends string> {
  key: K;
  id: string;
  label: string;
  span?: 4 | 6 | 12;
}

/** Reject onSave with this message when the user backed out: nothing was saved and no error is shown. */
export const LOTTERY_SAVE_CANCELLED = "lottery_save_cancelled";

type Text<K extends string> = Record<K, string>;

const sameText = <K extends string>(a: Text<K>, b: Text<K>) =>
  (Object.keys(a) as K[]).every((k) =>
    a[k] === b[k] || (parseRuleAmount(a[k]) != null && parseRuleAmount(a[k]) === parseRuleAmount(b[k])));

export function LotteryRulesEditor<K extends string>({
  kind, kindRules, canWrite, cutover, nextEffective, fields, valuesOf, validate, saving, saveDisabled = false, onSave, savedMessage,
  recordedDaysNote = "Days already recorded keep the amounts they were recorded with.",
}: {
  kind: LotteryKind;
  kindRules: KindRules;
  canWrite: boolean;
  cutover: string;
  nextEffective: string;
  fields: LotteryRuleFieldDef<K>[];
  valuesOf: (rule: LotteryRule) => Record<K, number>;
  validate: (draft: Record<K, number | null>) => Partial<Record<K, string>>;
  saving: boolean;
  saveDisabled?: boolean;
  /** May resolve with its own success message (shown instead of savedMessage). */
  onSave: (values: Record<K, number>) => Promise<unknown>;
  savedMessage: string;
  /** What happens to days that are already recorded. */
  recordedDaysNote?: string;
}) {
  // The newest saved amounts are what an editor continues from.
  const latest = kindRules.scheduled ?? kindRules.current;
  if (!latest) {
    return <LotteryNotice title="Lottery amounts are not set up">No amounts are recorded for this casino yet.</LotteryNotice>;
  }
  return (
    <Editor
      kind={kind} kindRules={kindRules} latest={latest} canWrite={canWrite} cutover={cutover} nextEffective={nextEffective}
      fields={fields} valuesOf={valuesOf} validate={validate} saving={saving} saveDisabled={saveDisabled}
      onSave={onSave} savedMessage={savedMessage} recordedDaysNote={recordedDaysNote}
    />
  );
}

function Editor<K extends string>({
  kind, kindRules, latest, canWrite, cutover, nextEffective, fields, valuesOf, validate, saving, saveDisabled, onSave, savedMessage, recordedDaysNote,
}: {
  kind: LotteryKind; kindRules: KindRules; latest: LotteryRule; canWrite: boolean; cutover: string; nextEffective: string;
  fields: LotteryRuleFieldDef<K>[];
  valuesOf: (rule: LotteryRule) => Record<K, number>;
  validate: (draft: Record<K, number | null>) => Partial<Record<K, string>>;
  saving: boolean; saveDisabled: boolean;
  onSave: (values: Record<K, number>) => Promise<unknown>;
  savedMessage: string;
  recordedDaysNote: string;
}) {
  const savedValues = valuesOf(latest);
  const savedText = Object.fromEntries(fields.map((f) => [f.key, formatNumberSpaces(savedValues[f.key])])) as Text<K>;
  const { draft: text, setDraft: setText, resetDraft } = useLotteryRuleDraft(savedText, latest.id, sameText);

  const draft = Object.fromEntries(fields.map((f) => [f.key, parseRuleAmount(text[f.key])])) as Record<K, number | null>;
  const errors = validate(draft);
  const valid = Object.keys(errors).length === 0;
  const dirty = fields.some((f) => draft[f.key] !== savedValues[f.key]);
  const state: RuleState = !valid ? "invalid" : dirty ? "draft" : latest.savedAt ? "saved" : "default";

  const save = async () => {
    if (!valid || !dirty || !canWrite || saving || saveDisabled) return;
    try {
      const result = await onSave(draft as Record<K, number>);
      toast.success(typeof result === "string" && result ? result : savedMessage);
    } catch (e) {
      if ((e as Error)?.message === LOTTERY_SAVE_CANCELLED) return;
      toast.error((e as Error)?.message ?? "Could not save the amounts");
    }
  };

  return (
    <LotteryRulesPanel
      state={state}
      savedAt={latest.savedAt ? fmtDateTime(latest.savedAt) : undefined}
      summary={(
        <div className="space-y-0.5" data-testid="lottery-rule-summary">
          <div>
            {kindRules.current
              ? <>In effect since {fmtDateOnly(kindRules.current.effectiveBusinessDate)}: {describeRule(kind, kindRules.current)}</>
              : <>Daily records start on {fmtDateOnly(cutover)}.</>}
          </div>
          {kindRules.scheduled && (
            <div className="text-muted-foreground">
              From {fmtDateOnly(kindRules.scheduled.effectiveBusinessDate)}: {describeRule(kind, kindRules.scheduled)}
            </div>
          )}
        </div>
      )}
    >
      <FormGrid>
        {fields.map((f) => (
          <LotteryRuleField
            key={f.key} id={f.id} label={f.label} span={f.span ?? 4}
            value={text[f.key]}
            onChange={(value) => setText((current) => ({ ...current, [f.key]: value }))}
            error={errors[f.key]}
            disabled={!canWrite || saving}
          />
        ))}
      </FormGrid>
      <div className="mt-2 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start">
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">
          {canWrite
            ? `Saved amounts apply from ${fmtDateOnly(nextEffective)}, the next business day. `
            : "Only a Manager or Super Admin can change these amounts. "}
          {recordedDaysNote}
        </p>
        {canWrite && (
          <div className="flex flex-wrap items-center justify-end gap-2 sm:shrink-0">
            <Button size="compact" onClick={save} disabled={!valid || !dirty || saving || saveDisabled}>
              <Save className="w-4 h-4" /> {saving ? "Saving…" : "Save rules"}
            </Button>
            <Button variant="ghost" size="compact" onClick={resetDraft} disabled={!dirty || saving}>
              <Undo2 className="w-4 h-4" /> Reset
            </Button>
          </div>
        )}
      </div>
    </LotteryRulesPanel>
  );
}
