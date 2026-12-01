import type { CodeOverview } from '@devatlas/shared';

export function describeDocumentation(raw: string, line: number): CodeOverview['documentation'] {
  const text = raw.trim().split(/\n\s*\n|\n\s*(?:@|Args:|Returns:|Raises:)/)[0]
    ?.replace(/\s+/g, ' ').trim();
  if (!text || /^@|copyright|all rights reserved|spdx-license|^license\b/i.test(text)) return;
  return { text: text.length > 320 ? `${text.slice(0, 319).trimEnd()}…` : text, line };
}

export function collectCodeFacts() {
  const facts: CodeOverview['facts'] = [];
  return {
    facts,
    add(kind: CodeOverview['facts'][number]['kind'], text: string | undefined, line: number) {
      if (!text || facts.length >= 24 || facts.some((fact) => fact.kind === kind && fact.text === text)) return;
      if (kind === 'call' && facts.some((fact) => fact.kind === 'await' && fact.line === line && fact.text === text)) return;
      if (facts.filter((fact) => fact.kind === kind).length >= 6) return;
      facts.push({ kind, text: text.length > 110 ? `${text.slice(0, 109)}…` : text, line });
    },
  };
}
