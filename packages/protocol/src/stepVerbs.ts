/**
 * Puts a step an agent described ("Build, install and run the app") in another tense, for the label of a running step
 * ("Building, installing and running the app") and the catch-up ("Built, installed and ran the app"). Only verbs it
 * knows change, and all of them or none: the sentence as the agent wrote it is better than a wrong ending.
 * Plain TypeScript, so the app, the phone and the engine can all use it.
 */

/** Verbs agents start a step with. A sentence that starts with anything else is left alone. */
const VERBS = new Set(
  `abort activate add adjust aggregate align allow amend analyse analyze annotate append apply approve archive ask assemble assert assess assign attach audit
  back backfill backport benchmark bisect block boot bring build bump bundle cache calculate call cancel capture change check choose clarify clean clear click clone close
  collect combine commit compare compile complete compose compress compute condense configure confirm connect consolidate convert copy correct count cover create cut
  debug decode decrease dedupe define delete deploy describe design detect determine diagnose diff disable discard discover display document download draft drain draw drive drop dump duplicate
  edit embed emit enable encode encrypt end enforce ensure enter enumerate escape establish estimate evaluate examine execute exercise expand experiment explain explore export expose extend extract
  fetch figure fill filter finalise finalize find finish fix flag flatten flush follow force forget fork format forward free
  gather generate get give go grab grant grep group handle hide highlight identify ignore implement import improve increase index initialise initialize inject inline insert inspect install integrate
  introduce investigate invoke isolate iterate join keep kill land launch lay learn let link lint list load locate lock log look loop lower
  make manage map mark match measure merge migrate minify mirror mock modify monitor mount move narrow navigate normalise normalize note notarise notarize notify
  open optimise optimize order organise organize outline overwrite package parse patch pause perform persist pick pin ping pipe place plan point poll populate post prepare press preview print probe process
  produce profile promote propose protect prototype prove provide provision prune publish pull purge push put query queue quit
  raise rank reach read rebase rebuild receive record recover redact redirect redo reduce refactor refine refresh regenerate register reinstall release reload remove rename render reopen reorder reorganise reorganize
  repair repeat replace replay report reproduce request require rerun research reset resize resolve restart restore restructure resume retake retest retrieve retry return reuse revert review revise rewrite roll rotate round route run
  sample save scaffold scan schedule scroll search see seed select send separate serve set ship show shorten shrink shut sign simplify simulate skip sort spawn specify spin split squash stage start stash stop store stream strip
  stub submit subscribe summarise summarize surface swap switch sync take tag tail talk teach tear tell test tidy tighten time toggle trace track train transcode transfer transform translate trigger trim try tune turn tweak typecheck
  unblock uncompress understand undo uninstall unify unlink unlock unmount unpack unpin unset untar unzip update upgrade upload use validate verify view visit vet wait walk warm warn watch wire wrap write zip`
    .split(/\s+/),
);

/** What may come before a hyphen in a verb: Re-run, Dry-run, Type-check. Not "Pre-commit" or "Post-build". */
const PREFIX = /^(re|dry|double|cross|force|hard|soft|smoke|spot|auto|type|live|cherry)$/;

const isVerb = (word: string): boolean => {
  const lower = word.toLowerCase();
  if (VERBS.has(lower)) return true;
  const hyphen = /^([a-z]+)-([a-z]+)$/.exec(lower);
  if (hyphen) return PREFIX.test(hyphen[1]!) && VERBS.has(hyphen[2]!);
  return lower.startsWith('re') && VERBS.has(lower.slice(2));
};

/** Names that start with a word that is also a verb: "Test results", "Clean install". */
const NAME = /^(clean (re)?(install|build|start|run|checkout|copy)|(build|test|lint|format|commit|release|review|deploy) (and \w+ )?(check|run|results?|output|status|logs?|suite|summary|message|report|failures?|errors?|plan|notes))\b/i;

/** Small words of Dutch, German, French, Spanish and Italian: "Open het bestand" starts with an English verb too. */
const OTHER_LANGUAGE = /^(de|het|een|en|van|voor|met|naar|uit|alle|opnieuw|der|die|das|den|dem|und|mit|auf|le|la|les|des|du|une|et|el|los|las|una|il|gli)$/i;

/** After one of these joins, a verb may be the next one of the list: "Build the app and run the tests". */
const JOIN = /^(and|or|then|&|&&|\+)$/i;

/** What follows a word that is certainly a verb: "run the tests", not "run scripts" (which run and which are run?). */
const OBJECT = /^(the|an?|it|its|them|all|every|each|any|this|that|these|those|my|your|our|their|both|whether|if|what|why|how|where|which)$/i;

/** After one of these, a verb belongs to another part of the sentence: "Check that users can sign in and edit the page". */
const CLAUSE = /^(that|which|who|whether|if|when|while|where|how|why|what|can|could|will|would|should|must|may|might|not|don['’]t|doesn['’]t|does|do|so|until|because|unless|before|after)$/i;
/** Verbs with another verb after their object: "Let the user open the menu and close the panel". */
const TAKES_VERB = /^(let|make|see|watch|ensure)$/i;

interface Word {
  /** Brackets and quotes before the word. */
  lead: string;
  /** The word, or several with a slash between them ("Build/install"). */
  core: string;
  /** Punctuation after it. */
  trail: string;
}

const split = (word: string): Word => {
  const [, lead = '', core = '', trail = ''] = /^(["'“‘(\[]*)(.*?)([,;:.!?…"'”’)\]]*)$/s.exec(word) ?? [];
  return { lead, core, trail };
};

/**
 * `sentence` with its verbs changed by `inflect`, or as it is when it doesn't start with a verb or when it is not
 * certain which other words are verbs of the same list.
 */
export function inflectSentence(sentence: string, inflect: (verb: string) => string): string {
  const text = sentence.trim();
  // Every other part is the space between two words, kept as it is.
  const parts = text.split(/(\s+)/);
  const words = parts.filter((_, i) => i % 2 === 0).map(split);
  const verbs = (index: number) => words[index] !== undefined && words[index].core.split('/').every(isVerb);
  const first = words[0]!;
  if (!verbs(0) || NAME.test(text) || words.some((w) => OTHER_LANGUAGE.test(w.core))) return text;
  // A first word in quotes or brackets of its own is a name: "[Build] step two".
  if (/["'”’)\]]/.test(first.trail) && words.length > 1) return text;
  const next = words[1]?.core;
  // In lower case it may be a command: "find . -name x", "make build".
  if (/^[a-z]/.test(first.core) && next !== undefined && !first.trail && !OBJECT.test(next) && !JOIN.test(next)) return text;

  const change = new Set([0]);
  /** Still in the verbs the sentence starts with: "Build, install and run". */
  let opening = true;
  let clause = TAKES_VERB.test(first.core);
  for (let i = 1; i < words.length; i++) {
    const { lead, core } = words[i]!;
    const before = words[i - 1]!;
    if (JOIN.test(core)) continue;
    const joined = JOIN.test(before.core) || /[,;.]$/.test(before.trail);
    if (opening && joined) {
      if (verbs(i) && !lead) {
        change.add(i);
        continue;
      }
      // "Build, app and docs": the comma does not join verbs, so neither may the rest.
      if (!/[;.]$/.test(before.trail)) return text;
    }
    opening = false;
    const following = words[i + 1]?.core ?? '';
    if (joined && verbs(i)) {
      if (clause || lead || !OBJECT.test(following)) return text;
      change.add(i);
    }
    // Quoted text and code are not the agent's own sentence.
    if (CLAUSE.test(core) || /["“‘(\[`]/.test(lead + core) || (/^to$/i.test(core) && !OBJECT.test(following))) clause = true;
  }
  return parts
    .map((part, i) => {
      if (i % 2 || !change.has(i / 2)) return part;
      const { lead, core, trail } = words[i / 2]!;
      return lead + core.split('/').map(inflect).join('/') + trail;
    })
    .join('');
}

/** Longer verbs that double their last letter, which the one-syllable rule below doesn't catch. */
const DOUBLING = new Set(['commit', 'submit', 'admit', 'begin', 'forget', 'quit', 'equip', 'refer', 'prefer', 'transfer', 'occur', 'control', 'compel', 'format', 'debug', 'embed', 'emit', 'unpin', 'unset', 'untar', 'unzip']);
/** One syllable ending in one vowel and one consonant doubles it: run, let, stop, plan (not fix, show, say). */
const SHORT_CVC = /^[^aeiou]*[aeiou][^aeiouwxy]$/;
const doubles = (word: string) => DOUBLING.has(word) || SHORT_CVC.test(word);

/** Whether a verb (in lower case) doubles its last letter before -ing and -ed: stop, commit, rerun → re + run (but read is not re + ad, and render not re + nder). */
export const doublesLast = (verb: string): boolean => doubles(verb) || (verb.startsWith('re') && verb.length >= 5 && verb !== 'render' && doubles(verb.slice(2)));
