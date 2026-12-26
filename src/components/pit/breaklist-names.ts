type Person = { id: string; name: string; surname?: string };

// Resolve collisions only among people on this breaklist, independently of sort order.
export function breaklistNames(people: readonly Person[]) {
  const groups = new Map<string, { id: string; first: string; last: string }[]>();
  for (const { id, name, surname } of people) {
    const [first, ...rest] = name.trim().normalize().split(/\s+/);
    const key = first.toLowerCase();
    const group = groups.get(key) ?? [];
    group.push({ id, first, last: surname?.trim().normalize() || rest.at(-1) || "" });
    groups.set(key, group);
  }
  const labels = new Map<string, string>();
  for (const group of groups.values()) {
    for (const person of group) {
      const { id, first, last } = person;
      const letters = Array.from(last);
      let suffix = "";
      if (group.length > 1) {
        for (const letter of letters) {
          suffix += letter;
          if (!group.some(p => p.id !== id && p.last.toLowerCase().startsWith(suffix.toLowerCase()))) break;
        }
      }
      const twins = group.filter(p => p.last.toLowerCase() === last.toLowerCase());
      const number = twins.length > 1 ? " #" + (twins.map(p => p.id).sort().indexOf(id) + 1) : "";
      labels.set(id, (first || "—") + (suffix ? " " + suffix : "") + number);
    }
  }
  return labels;
}
