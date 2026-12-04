import {exampleQuestions, formatDetails, groupSources, nextStep, relativeTime, setupSteps} from '../src/ui/helpers';

describe('setup steps', () => {
  it('walks through the steps in order', () => {
    expect(nextStep(setupSteps({chatInstalled: false, embedInstalled: false, docCount: 0}))?.id).toBe('chat');
    expect(nextStep(setupSteps({chatInstalled: true, embedInstalled: false, docCount: 0}))?.id).toBe('embed');
    expect(nextStep(setupSteps({chatInstalled: true, embedInstalled: true, docCount: 0}))?.id).toBe('doc');
    expect(nextStep(setupSteps({chatInstalled: true, embedInstalled: true, docCount: 2}))).toBeNull();
  });
});

describe('groupSources', () => {
  const src = [
    {file: 'a.pdf', page: 2, heading: null, text: 'one'},
    {file: 'b.md', page: null, heading: 'H', text: 'two'},
    {file: 'a.pdf', page: 2, heading: null, text: 'three'},
  ];
  it('merges same file+page and keeps all citation numbers', () => {
    const g = groupSources(src, []);
    expect(g).toHaveLength(2);
    expect(g.find(x => x.label === 'a.pdf · p.2')?.numbers).toEqual([1, 3]);
    expect(g.find(x => x.label === 'b.md')?.passages[0].text).toBe('two');
  });
  it('puts cited sources first', () => {
    expect(groupSources(src, [2])[0].label).toBe('b.md');
  });
  it('handles no sources', () => {
    expect(groupSources([], [])).toEqual([]);
  });
});

describe('relativeTime', () => {
  const now = Date.UTC(2026, 11, 3, 12, 0, 0);
  it('formats ranges', () => {
    expect(relativeTime(now - 10_000, now)).toBe('just now');
    expect(relativeTime(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(relativeTime(now - 3 * 3600_000, now)).toBe('3 h ago');
    expect(relativeTime(now - 36 * 3600_000, now)).toBe('yesterday');
    expect(relativeTime(now - 5 * 86400_000, now)).toBe('5 days ago');
    expect(relativeTime(now - 90 * 86400_000, now)).toBe('2026-09-04');
  });
});

describe('misc', () => {
  it('example questions use file names', () => {
    expect(exampleQuestions(['x.pdf'])[0]).toBe('Summarize x.pdf');
    expect(exampleQuestions([])).toHaveLength(1);
  });
  it('formats details', () => {
    const t = formatDetails({mode: 'hybrid', retrievalMs: 65, ttftMs: 100, tokens: 25, tokensPerSec: 18.34, totalMs: 900, rewritten: 'q'});
    expect(t).toContain('Search query: "q"');
    expect(t).toContain('18.3/s');
  });
});

import {snippet} from '../src/ui/helpers';
describe('snippet', () => {
  const long = 'Intro text. '.repeat(30) + 'The blue cabinet holds the goggles. ' + 'Outro text. '.repeat(30);
  it('returns short text whole, without heading marks', () => {
    expect(snippet('## Eye protection\nWear goggles.', 'goggles')).toBe('Eye protection Wear goggles.');
  });
  it('centres on the first matching word', () => {
    const s = snippet(long, 'where is the cabinet');
    expect(s).toContain('blue cabinet');
    expect(s.startsWith('… ')).toBe(true);
    expect(s.endsWith(' …')).toBe(true);
    expect(s.length).toBeLessThan(240);
  });
  it('falls back to the start when nothing matches', () => {
    const s = snippet(long, 'zzzz');
    expect(s.startsWith('Intro')).toBe(true);
  });
});

import {stripHeading} from '../src/ui/helpers';
describe('stripHeading', () => {
  it('removes the heading line shown above the result', () => {
    expect(stripHeading('## Eye protection\nSafety goggles must be worn.', 'Eye protection')).toBe('Safety goggles must be worn.');
  });
  it('handles special characters in headings', () => {
    expect(stripHeading('# 1.2 (Costs) $5\nText', '1.2 (Costs) $5')).toBe('Text');
  });
  it('leaves text alone when the heading is not at the start', () => {
    expect(stripHeading('Something else', 'Waste')).toBe('Something else');
    expect(stripHeading('x', null)).toBe('x');
  });
  it('returns empty text when the passage is only the heading', () => {
    expect(stripHeading('# Lab Safety Guide', 'Lab Safety Guide')).toBe('');
  });
});
