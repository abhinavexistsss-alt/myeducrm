/** Reads a CSV file, or cells copied from a spreadsheet. */
export function table(t: string): string[][] {
  const by = t.split('\n')[0].includes('\t') ? '\t' : t.split('\n')[0].includes(';') && !t.split('\n')[0].includes(',') ? ';' : ',', rows: string[][] = [[]]; let cell = '', open = false
  for (let i = 0; i < t.length; i++) { const c = t[i]; if (open) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++ } else open = false } else cell += c } else if (c === '"' && !cell) open = true; else if (c === by) { rows.at(-1)!.push(cell); cell = '' } else if (c === '\n') { rows.at(-1)!.push(cell); cell = ''; rows.push([]) } else if (c !== '\r') cell += c }
  rows.at(-1)!.push(cell); return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean))
}
