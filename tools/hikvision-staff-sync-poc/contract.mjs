import { randomUUID } from "node:crypto";

// Synthetic contract model. Adapters are in memory and never contact a host.
const target = ({site,terminal,employeeId}) => JSON.stringify([site,terminal,employeeId]);
const operations = new Set(["ensure-person","pull-portrait","push-portrait"]);

export function queue(jobs, now) {
  const keys = new Set();
  const rows = jobs.map(job => {
    const key = JSON.stringify([target(job),job.operation,job.revision,job.portrait?.version]);
    if (!operations.has(job.operation) || typeof job.employeeId !== "string" || !job.employeeId ||
      keys.has(key) || !Number.isSafeInteger(job.revision)) throw Error("invalid or duplicate job");
    keys.add(key);
    return {id:randomUUID(),job:structuredClone(job)};
  });
  const scoped = (row, agent) => !agent.revoked && row.job.site === agent.site && row.job.terminal === agent.terminal;
  const agentMay = (row, agent) => scoped(row,agent) && agent.operations.includes(row.job.operation);
  return {
    claim(agent) {
      const row = rows.find(row => !row.outcome && (!row.lease || row.lease.until <= now()) && agentMay(row,agent));
      if (!row) return null;
      row.lease = {token:randomUUID(),agent:agent.id,until:now()+60_000};
      return {id:row.id,job:structuredClone(row.job),token:row.lease.token};
    },
    ack(agent, claim, outcome) {
      const row = rows.find(row => row.id === claim.id);
      if (!row || !agentMay(row,agent) || row.lease?.agent !== agent.id || row.lease?.token !== claim.token)
        throw Error("scope or lease");
      if (!["verified","review","blocked"].includes(outcome)) throw Error("invalid outcome");
      if (row.outcome) {
        if (row.outcome !== outcome) throw Error("ack differs");
        return row.outcome;
      }
      if (row.lease.until <= now()) throw Error("expired lease");
      row.outcome = outcome;
      return outcome;
    },
  };
}

export function portraitEligible(job, {terminal, links, approvePortrait}) {
  const portrait = job.portrait;
  return ["pull-portrait","push-portrait"].includes(job.operation) &&
    terminal.site === job.site && terminal.id === job.terminal &&
    links.get(target(job)) === job.person && terminal.capabilities.standalonePortrait === true &&
    !!portrait && Number.isSafeInteger(portrait.version) && portrait.version > 0 &&
    /^[a-f0-9]{64}$/.test(portrait.sha256) && approvePortrait(job) === true;
}

export function execute(claim, {terminal, links, journal, current, approvePortrait}) {
  const {job,id} = claim;
  const active = current(job);
  if (!active || active.revision !== job.revision || active.person !== job.person ||
    active.employeeId !== job.employeeId) return "review";
  if (terminal.site !== job.site || terminal.id !== job.terminal) return "blocked";
  const link = links.get(target(job));
  if (link && link !== job.person) return "review";
  // Neither direction has a production adapter; the eligibility rule is tested separately.
  if (job.operation !== "ensure-person") return "blocked";

  const {idPattern,maxIdLength,maxNameLength} = terminal.capabilities;
  if (!idPattern.test(job.employeeId) || job.employeeId.length > maxIdLength ||
    typeof job.name !== "string" || !job.name.trim() || [...job.name].length > maxNameLength)
    return "review";

  const observed = terminal.search(job.employeeId);
  const matches = record => record?.employeeId === job.employeeId && record.name === job.name;
  if (observed) {
    if (!matches(observed)) return "review";
    return link === job.person || journal.get(id) === "verified" ? "verified" : "review";
  }
  // Missing previously linked people and uncertain writes require a decision.
  if (link || journal.has(id)) return "review";
  journal.set(id,"creating");
  try {
    terminal.create({employeeId:job.employeeId,name:job.name,access:false,credentials:[]});
  } catch {
    return "review";
  }
  const created = terminal.search(job.employeeId);
  if (!matches(created) || created.access !== false || created.credentials?.length !== 0) return "review";
  journal.set(id,"verified");
  return "verified";
}
