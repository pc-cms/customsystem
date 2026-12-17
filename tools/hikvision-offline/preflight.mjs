// Offline synthetic preflight only. No network, database or terminal writes.
export const TARGET = Object.freeze({ casino_code: "ARU", model: "DS-K1T342MFWX-E1", firmware: "V4.48.40 build 260629" });
export function staffMasterIdentity(assignment, storedEmployeeId) {
  if (!assignment || typeof assignment.id !== "string" ||
      (storedEmployeeId !== null && typeof storedEmployeeId !== "string")) throw new Error("invalid_staff_master_identity");
  const {id,casino_id,payroll_status,deleted_at,moved_out_at,termination_date} = assignment;
  return {assignment_id:id,employee_id:storedEmployeeId,casino_id,payroll_status,
    deleted_at,moved_out_at,termination_date};
}
const text = x => typeof x === "string" && x.length > 0;
const key = (...parts) => JSON.stringify(parts);
const copy = x => JSON.parse(JSON.stringify(x));
const required = (ok, reason) => { if (!ok) throw new Error(reason); };

// employees.id is an assignment ID; assignment_moves.person is its lineage root.
// Resolve each supplied assignment from its immediate incoming move, as 0079 does.
export function personId(assignmentId, moves) {
  required(text(assignmentId), "invalid_assignment_id");
  const seen = new Set();
  let current = assignmentId, root;
  while (true) {
    required(!seen.has(current), "lineage_cycle");
    seen.add(current);
    const incoming = moves.filter(m => m.next_id === current);
    required(incoming.length <= 1, "ambiguous_lineage");
    if (!incoming.length) {
      required(root === undefined || root === current, "incomplete_or_conflicting_lineage");
      return current;
    }
    const m = incoming[0];
    required(text(m.person) && text(m.prior) && m.prior !== m.next_id, "invalid_lineage");
    required(root === undefined || root === m.person, "conflicting_lineage_root");
    root = m.person;
    current = m.prior;
  }
}

function profileReady(p) {
  if (!p || p.verified !== true || !text(p.evidence) ||
      p.model !== TARGET.model || p.firmware !== TARGET.firmware) return false;
  return Number.isSafeInteger(p.idMaxLength) && p.idMaxLength > 0 &&
    Array.isArray(p.allowedCharacters) && p.allowedCharacters.length > 0 &&
    p.allowedCharacters.every(c => typeof c === "string" && c.length === 1) &&
    typeof p.leadingZeroAllowed === "boolean";
}
function compatible(id, p) {
  return text(id) && id.length <= p.idMaxLength &&
    (p.leadingZeroAllowed || id[0] !== "0") &&
    [...id].every(c => p.allowedCharacters.includes(c));
}

// One public Employee ID. Legacy hr_numbers.employee_no is the storage source.
// Internal assignment/person keys never become public or terminal Employee IDs.
// No name matching, ID normalization, UUID fallback, aliases, generated IDs or upserts.
// roster: ARU assignments projected to assignment_id + one exact employee_id string.
// mappings: previously verified technical links for this casino/terminal only.
// Employee ID is the sole business identifier on both sides; no terminal alias exists.
// inventory: terminal Employee IDs only; explicitly complete pagination is required.
export function preflight({ scope, asOf, roster, moves = [], mappings, inventory, profile }) {
  required(scope?.casino_code === "ARU" && text(scope.casino_id) && text(scope.terminal_id), "invalid_scope");
  required(/^20\d\d-\d\d-\d\d$/.test(asOf), "invalid_as_of");
  required(Array.isArray(roster) && Array.isArray(mappings) && Array.isArray(inventory?.ids), "invalid_input");
  required(inventory.complete === true, "incomplete_terminal_inventory");
  required(new Set(roster.map(e => e.assignment_id)).size === roster.length, "duplicate_assignment");
  for (const e of roster) {
    required(text(e.assignment_id) && e.casino_id === scope.casino_id &&
      ["active", "inactive"].includes(e.payroll_status) &&
      ["deleted_at", "moved_out_at", "termination_date", "employee_id"].every(k => Object.hasOwn(e, k)), "incomplete_or_foreign_roster");
    required(e.employee_id === null || text(e.employee_id), "employee_id_must_be_text");
  }
  for (const m of mappings) required(m.casino_id === scope.casino_id &&
    m.terminal_id === scope.terminal_id && [m.person_id,m.assignment_id,m.employee_id].every(text) &&
    m.reviewed === true && !Object.hasOwn(m,"terminal_employee_id") && !Object.hasOwn(m,"employee_no"), "invalid_mapping");
  inventory.ids.forEach(id => required(text(id), "terminal_id_must_be_text"));

  const active = roster.filter(e => e.payroll_status === "active" && e.deleted_at === null &&
    e.moved_out_at === null && (e.termination_date === null || e.termination_date > asOf));
  const people = active.map(e => ({ e, person: personId(e.assignment_id, moves) }));
  const counts = new Map();
  for (const id of inventory.ids) counts.set(id, (counts.get(id) || 0) + 1);
  const verified = profileReady(profile);
  const rows = people.map(({e,person}) => {
    const base = {assignment_id:e.assignment_id,person_id:person,employee_id:e.employee_id};
    const done = status => ({...base,status});
    if (people.filter(p => p.person === person).length !== 1) return done("duplicate_active_person");
    if (!e.employee_id) return done("missing_employee_id");
    if (active.filter(p => p.employee_id === e.employee_id).length !== 1) return done("duplicate_employee_id");
    const linked = mappings.filter(m => m.person_id === person);
    if (linked.length > 1) return done("mapping_conflict");
    if (!verified) return done("profile_unverified");
    if (linked.length) {
      const m = linked[0];
      if (m.employee_id !== e.employee_id) return done("employee_id_changed");
      if (m.assignment_id !== e.assignment_id) return done("mapping_assignment_or_number_changed");
      if (mappings.some(x => x !== m && x.employee_id === m.employee_id)) return done("mapping_conflict");
      if (!compatible(m.employee_id,profile)) return done("mapped_id_incompatible");
      if ((counts.get(m.employee_id)||0) > 1) return done("duplicate_terminal_id");
      // A reviewed mapping identifies an existing person; it never authorizes overwriting.
      return {...base,status:counts.has(m.employee_id) ? "keep_existing" : "missing_mapped_terminal_record"};
    }
    if (!compatible(e.employee_id,profile)) return done("unsupported_employee_id");
    if (counts.has(e.employee_id)) return done("unmapped_existing_terminal_id");
    if (mappings.some(m => m.employee_id === e.employee_id)) return done("mapping_conflict");
    // Same Employee ID goes to the terminal; a technical link can be recorded automatically
    // after a verified create. This is a plan, never an executable import instruction.
    return {...base,status:"candidate_create_only"};
  });
  const summary = {active_assignments:active.length,excluded_assignments:roster.length-active.length,
    terminal_records:inventory.ids.length,duplicate_terminal_ids:[...counts.values()].filter(n=>n>1).length,
    profile_verified:verified,statuses:{}};
  for(const row of rows) summary.statuses[row.status]=(summary.statuses[row.status]||0)+1;
  return {mode:"offline_preflight",production_writes:false,import_authorized:false,summary,rows};
}

// Isolated in-memory demonstration. No promotion API or real CMS adapter exists here.
// Accepts synthetic markers only, a reviewed synthetic map and a verified profile.
// Replays compare all semantic fields before returning duplicate.
export function syntheticSession({scope,profile,mappings}) {
  required(scope?.casino_code === "ARU" && scope.synthetic === true &&
    text(scope.casino_id) && text(scope.terminal_id) && profileReady(profile), "synthetic_scope_required");
  required(mappings.length > 0 && mappings.every(m => m.synthetic === true && m.reviewed === true && !Object.hasOwn(m,"terminal_employee_id") && !Object.hasOwn(m,"employee_no") &&
    m.casino_id === scope.casino_id && m.terminal_id === scope.terminal_id &&
    [m.assignment_id,m.person_id,m.employee_id].every(text)), "synthetic_mapping_required");
  required(new Set(mappings.map(m=>m.employee_id)).size===mappings.length &&
    new Set(mappings.map(m=>m.person_id)).size===mappings.length, "mapping_conflict");
  const events = new Map(), states = new Map(), facts = [];
  return Object.freeze({
    accept(event) {
      const fields = ["synthetic","source_event_id","employee_id","occurred_at","action"];
      if (!event || Object.keys(event).length !== fields.length ||
          fields.some(k=>!Object.hasOwn(event,k)) || event.synthetic !== true ||
          !fields.slice(1).every(k=>text(event[k]))) return "invalid";
      if (!compatible(event.employee_id,profile)) return "invalid_id";
      const m = mappings.find(m=>m.employee_id===event.employee_id);
      if(!m) return "review_mapping";
      if(!/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\+03:00$/.test(event.occurred_at) ||
        !Number.isFinite(Date.parse(event.occurred_at)) ||
        new Date(Date.parse(event.occurred_at)+10800000).toISOString().slice(0,19)+"+03:00"!==event.occurred_at) return "review_time";
      const stateKey=key(scope.casino_id,scope.terminal_id,m.person_id,m.assignment_id);
      const eventKey=key(scope.casino_id,scope.terminal_id,event.source_event_id);
      const canonical=JSON.stringify(fields.map(k=>event[k]));
      if(events.has(eventKey)) return events.get(eventKey)===canonical ? "duplicate" : "conflict";
      const before=states.get(stateKey)||{state:"none",time:-Infinity};
      const transitions={none:{start:"inside"},inside:{temporary_exit:"away",end:"ended"},away:{return:"inside"},ended:{start:"inside"}};
      const next=transitions[before.state][event.action];
      if(!next || Date.parse(event.occurred_at)<=before.time) return "review_order";
      events.set(eventKey,canonical);
      states.set(stateKey,{state:next,time:Date.parse(event.occurred_at)});
      facts.push({...copy(event),person_id:m.person_id,assignment_id:m.assignment_id,employee_id:m.employee_id,excluded_from_payroll:true});
      return "accepted";
    },
    snapshot() { return {mode:"synthetic_only",production_writes:false,excluded_from_payroll:true,facts:copy(facts)}; }
  });
}
