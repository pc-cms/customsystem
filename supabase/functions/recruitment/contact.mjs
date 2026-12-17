const label = /\b(?:(?:mobile|phone|tel(?:ephone)?|cell|contact|simu|whats\s*app)(?:\s*(?:phone|mobile|number|no\.?))?)\s*[:=–-]?\s*(?=[+\d(])/giu;
const number = /^(?:\+|00)?\(?\d(?:[ ().-]*\d){6,14}(?!\d)/;

function normalizePhone(value) {
  const compact = value.replace(/[ ().-]/g, "");
  const phone = compact.startsWith("00") ? "+" + compact.slice(2) : compact;
  const digits = phone.replace(/^\+/, "");
  if (!/^\+?\d{7,15}$/.test(phone) || /^(\d)\1+$/.test(digits)) return;
  return phone;
}

export function contactNumbers(text) {
  const main = text.slice(0, 20000).split(
    /^\s*(?:references|referees|marejeo)\s*:?[ \t]*$|^-{2,}\s*(?:forwarded|original) message\b|^on [^\r\n]* wrote:\s*$/im,
  )[0];
  const labelled = new Set();
  const standalone = new Set();
  for (const line of main.split(/\r?\n/)) {
    if (line.trimStart().startsWith(">")) continue;
    const value = line.replace(/[\u00a0\u202f]/g, " ");
    const matches = [...value.matchAll(label)];
    for (const [index, match] of matches.entries()) {
      const tail = value.slice(match.index + match[0].length, matches[index + 1]?.index);
      for (const part of tail.split(/[/,;|]/)) {
        const candidate = part.trim().match(number)?.[0];
        if (!candidate || /^\d{4}-\d{2}-\d{2}$/.test(candidate)) continue;
        const phone = normalizePhone(candidate);
        if (phone) labelled.add(phone);
      }
    }
    const only = value.trim();
    if (/^(?:\+|00|0[67])\d[\d ().-]+$/.test(only)) {
      const phone = normalizePhone(only);
      if (phone) standalone.add(phone);
    }
  }
  return labelled.size ? labelled : standalone;
}
