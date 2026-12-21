/**
 * Word filter for what players write for others to read: chat messages are
 * censored (each offending word becomes asterisks), usernames and bios that
 * contain such a word are refused.
 *
 * Built on `obscenity`'s English word list, which sees through the usual
 * disguises ("fuuuck", "sh1t", "fück") while leaving innocent words alone
 * ("Scunthorpe", "assassin", "analys"). On top of it:
 *  - a few entries are dropped because they are everyday Swedish words: "sex"
 *    (six: "sex i rad"), "slut" (end: "spelet är slut") and "prick" (dot);
 *  - a short Swedish list, and "kill yourself" / "kys" in both languages;
 *  - exceptions for innocent words that would otherwise match.
 *
 * The matcher lowercases and folds lookalike letters (ö → o, å → a) and runs of
 * repeated letters (tt → t) before matching, so Swedish patterns are written in
 * that folded form: `fita` matches "fitta", `rovhal` matches "rövhål". `|` marks
 * a word boundary, `[x]` an optional part.
 */
import { DataSet, RegExpMatcher, englishDataset, englishRecommendedTransformers, pattern } from 'obscenity';

/** English entries that are ordinary Swedish words. */
const DROPPED = new Set(['sex', 'slut', 'prick']);

const dataset = new DataSet<{ originalWord: string }>()
  .addAll(englishDataset)
  .removePhrasesIf((phrase) => DROPPED.has(phrase.metadata?.originalWord ?? ''))
  .addPhrase((p) =>
    p
      .setMetadata({ originalWord: 'kill yourself' })
      .addPattern(pattern`kill your[ ]self`)
      .addPattern(pattern`kill ur[ ]self`)
      .addPattern(pattern`|kys|`)
      .addPattern(pattern`ta livet av dig`),
  )
  .addPhrase((p) =>
    p
      .setMetadata({ originalWord: 'fitta' })
      .addPattern(pattern`|fita`)
      .addPattern(pattern`fita|`)
      .addPattern(pattern`|fitor`)
      .addPattern(pattern`|fith`)
      .addPattern(pattern`|fitk`)
      .addWhitelistedTerm('fittab'),
  )
  .addPhrase((p) => p.setMetadata({ originalWord: 'kuk' }).addPattern(pattern`|kuk`))
  .addPhrase((p) => p.setMetadata({ originalWord: 'knulla' }).addPattern(pattern`knul`))
  .addPhrase((p) =>
    p
      .setMetadata({ originalWord: 'hora' })
      .addPattern(pattern`|hora|`)
      .addPattern(pattern`|horan|`)
      .addPattern(pattern`|horor`)
      .addPattern(pattern`|horunge`)
      .addWhitelistedTerm('horror'),
  )
  .addPhrase((p) => p.setMetadata({ originalWord: 'rövhål' }).addPattern(pattern`rovhal`))
  .addPhrase((p) => p.setMetadata({ originalWord: 'neger' }).addPattern(pattern`|neger|`).addPattern(pattern`|negrer`))
  .addPhrase((p) => p.setMetadata({ originalWord: 'blatte' }).addPattern(pattern`|blate`))
  .addPhrase((p) => p.setMetadata({ originalWord: 'slyna' }).addPattern(pattern`|slyna`))
  .addPhrase((p) => p.setMetadata({ originalWord: 'luder' }).addPattern(pattern`|luder`))
  .addPhrase((p) => p.setMetadata({ originalWord: 'runka' }).addPattern(pattern`|runk`))
  .addPhrase((p) => p.setMetadata({ originalWord: 'mongo' }).addPattern(pattern`|mongo|`))
  // Innocent words the English list would catch: Swedish "facket" (the union),
  // "fackla" (torch), "dyker" (dives), "fagott" (bassoon), "ta en tit" (have a look).
  .addPhrase((p) =>
    p
      .setMetadata({ originalWord: '(exceptions)' })
      .addWhitelistedTerm('cockpit')
      .addWhitelistedTerm('facke')
      .addWhitelistedTerm('fackl')
      .addWhitelistedTerm('dyker')
      .addWhitelistedTerm('fagott')
      .addWhitelistedTerm('en tit'),
  );

const matcher = new RegExpMatcher({ ...dataset.build(), ...englishRecommendedTransformers });

const WORD_CHAR = /[\p{L}\p{N}]/u;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** Whether the text contains a word players may not use. */
export function hasBadWords(text: string): boolean {
  return matcher.hasMatch(text);
}

/**
 * The text with every word that contains a match replaced by asterisks, one
 * per letter ("knulla" → "******", not "****la"). Spaces inside a matched
 * phrase are kept. Text without matches comes back unchanged.
 */
export function censorBadWords(text: string): string {
  const matches = matcher.getAllMatches(text);
  if (matches.length === 0) return text;
  const hidden = new Array<boolean>(text.length).fill(false);
  for (const m of matches) {
    let start = m.startIndex;
    let end = m.endIndex; // inclusive
    while (start > 0 && WORD_CHAR.test(text[start - 1])) start--;
    while (end < text.length - 1 && WORD_CHAR.test(text[end + 1])) end++;
    for (let i = start; i <= end; i++) hidden[i] = true;
  }
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (!hidden[i] || /\s/.test(ch)) out += ch;
    // A character outside the basic plane is two code units: one asterisk.
    else if (!(isLowSurrogate(text.charCodeAt(i)) && i > 0 && hidden[i - 1])) out += '*';
  }
  return out;
}

/**
 * Whether a username (letters, digits, "_" and "-") contains a word players
 * may not use. Separators count as spaces and digits at either end are set
 * apart ("Big_Ass", "ass99"), so whole-word entries are found too. Digits
 * inside a name stay put: they may be leetspeak ("b1tch"), and splitting there
 * would cut short words like "fu" out of harmless names.
 */
export function isBadUsername(username: string): boolean {
  const spaced = username
    .replace(/[_-]+/g, ' ')
    .replace(/^(\p{N}+)(?=\p{L})/u, '$1 ')
    .replace(/(\p{L})(\p{N}+)$/u, '$1 $2');
  return matcher.hasMatch(username) || matcher.hasMatch(spaced);
}
