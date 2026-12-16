import type { ReactNode } from 'react';

type Block =
  | { kind: 'code'; code: string; lang: string }
  | { kind: 'ol'; items: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'heading'; text: string }
  | { kind: 'p'; text: string };

/** Splits plain/markdown remediation text into structured blocks (paragraphs, lists, fenced code). */
function parseRemediation(text: string): Block[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ kind: 'code', code: codeLines.join('\n'), lang });
      continue;
    }

    // Numbered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
        items.push((lines[i] ?? '').trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push({ kind: 'ol', items });
      continue;
    }

    // Bulleted list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test((lines[i] ?? '').trim())) {
        items.push((lines[i] ?? '').trim().replace(/^[-*]\s+/, ''));
        i++;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }

    // Short label line like "References:"
    if (/^[A-Za-z][A-Za-z0-9\s/&-]{1,36}:$/.test(trimmed)) {
      blocks.push({ kind: 'heading', text: trimmed.slice(0, -1) });
      i++;
      continue;
    }

    // Plain paragraph (collect contiguous non-special lines)
    const para: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const next = (lines[i] ?? '').trim();
      if (!next || next.startsWith('```') || /^\d+\.\s+/.test(next) || /^[-*]\s+/.test(next) || /^[A-Za-z][A-Za-z0-9\s/&-]{1,36}:$/.test(next)) {
        break;
      }
      para.push(next);
      i++;
    }
    blocks.push({ kind: 'p', text: para.join(' ') });
  }

  return blocks;
}

/** Renders accepted remediation text cleanly with formatted lists, code blocks, and references. */
export function RemediationText({ text, compact = false }: { text: string; compact?: boolean }): ReactNode {
  const blocks = parseRemediation(text);
  if (blocks.length === 0) return null;

  return (
    <div className={compact ? 'space-y-2 text-sm text-ink-800' : 'space-y-3 text-sm leading-relaxed text-ink-800'}>
      {blocks.map((b, idx) => {
        if (b.kind === 'code') {
          return (
            <pre
              key={idx}
              className="overflow-auto whitespace-pre-wrap break-words border border-ink-200 bg-ink-900 px-3 py-2 font-mono text-xs text-ink-100 print:border-ink-300 print:bg-ink-50 print:text-black"
            >
              {b.code}
            </pre>
          );
        }
        if (b.kind === 'ol') {
          return (
            <ol key={idx} className="list-decimal space-y-1 pl-5 text-ink-800">
              {b.items.map((item, n) => (
                <li key={n}>{item}</li>
              ))}
            </ol>
          );
        }
        if (b.kind === 'ul') {
          return (
            <ul key={idx} className="list-disc space-y-1 pl-5 text-xs text-ink-700">
              {b.items.map((item, n) => (
                <li key={n} className="break-all">
                  {item}
                </li>
              ))}
            </ul>
          );
        }
        if (b.kind === 'heading') {
          return (
            <p key={idx} className="text-xs font-bold uppercase tracking-wide text-ink-600">
              {b.text}
            </p>
          );
        }
        return (
          <p key={idx} className="text-ink-800">
            {b.text}
          </p>
        );
      })}
    </div>
  );
}
