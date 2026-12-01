import { bankParts } from '../writing-bank.mjs';

const MAX_TARGETS = 8;
const MAX_PHRASE = 48;

export function grammarTargets(rule = '', examples = []) {
  const targets = [];
  for (const ex of Array.isArray(examples) ? examples.slice(0, MAX_TARGETS) : []) {
    const phrase = typeof ex?.highlight === 'string' ? ex.highlight.trim() : '';
    const english = typeof ex?.english === 'string' ? ex.english : '';
    if (phrase.length && phrase.length <= MAX_PHRASE && highlightedParts(english, [phrase]).some(part => part.matched)) targets.push(phrase);
  }
  const leading = typeof rule === 'string' ? rule.split(' + ', 1)[0].trim() : '';
  if (/^[A-Za-z]+(?:[ '-][A-Za-z]+){0,2}$/.test(leading) && leading.length <= MAX_PHRASE) targets.push(leading);
  return [...new Set(targets)].sort((a, b) => b.length - a.length).slice(0, MAX_TARGETS);
}

export function highlightedParts(text = '', targets = []) {
  return bankParts(typeof text === 'string' ? text : '', (Array.isArray(targets) ? targets : []).slice(0, MAX_TARGETS).filter(t => typeof t === 'string' && t.length <= MAX_PHRASE).map(word => ({ word })));
}
