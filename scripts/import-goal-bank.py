#!/usr/bin/env python3
"""
Imports an SLP goal bank CSV as built-in goal templates. The CSV itself is not kept in the repository.

For each goal it decides the data collection type (which data entry screen the goal uses) and the
session target, from the goal's skill area and how its text says success is measured. It writes:

  src/lib/goal-constants/goal-bank.json   templates bundled with the app
  public/goal-bank/details.json           purpose, activity ideas and tags, loaded on demand
  docs/goal-bank-review.csv               every goal with its type, target and the reason, for review
  src/lib/goal-constants/goal-bank-ids.json   persistent goal name -> bankId mapping

A goal's bankId comes from the mapping, keyed by the goal's name, never from its CSV row: reordering,
inserting or deleting rows cannot renumber other goals, and a removed goal's ID is never reused. When
the mapping file is absent it is bootstrapped from the current templates file, adopting the IDs in use.
All outputs are staged in memory and swapped in with os.replace, the mapping last.

Run from the repository root:  python3 scripts/import-goal-bank.py path/to/SLP_Goal_Bank.csv
To apply changes to tidy_text without the CSV:  python3 scripts/import-goal-bank.py --tidy
"""
import csv
import json
import os
import re
import sys
from collections import Counter

TEMPLATES_OUT = 'src/lib/goal-constants/goal-bank.json'
# Every type change between imports, so devices that stored the old version can be updated
# (see applyDefaultTemplateUpdates). Cumulative: entries are only ever added.
TYPE_UPDATES_OUT = 'src/lib/goal-constants/goal-bank-type-updates.json'
# Wording changes between imports (see tidy_text), so devices that stored a template's earlier wording can be
# updated: earlier goal texts by hash (keyed by bankId), and earlier names. Cumulative, like the type updates.
TEXT_UPDATES_OUT = 'src/lib/goal-constants/goal-bank-text-updates.json'
RENAMES_OUT = 'src/lib/goal-constants/goal-bank-renames.json'
# Persistent goal name -> bankId mapping. A goal keeps its bankId for as long as its name is unchanged,
# whatever happens to the CSV's row order; IDs are never reused for a different goal.
BANK_IDS_OUT = 'src/lib/goal-constants/goal-bank-ids.json'
MEASURED_BY = 'as measured by SLP or teacher observation and data collection'
DETAILS_OUT = 'public/goal-bank/details.json'
REVIEW_OUT = 'docs/goal-bank-review.csv'
MAX_NAME = 90

TYPE_LABELS = {
    'ARTICULATION': 'Articulation', 'PHONOLOGICAL_PROCESSES': 'Phonological Processes',
    'FLUENCY_SYLLABLE_STUTTER': 'Fluency Syllable Stutter', 'LANGUAGE_COMPREHENSION': 'Language Comprehension',
    'LANGUAGE_EXPRESSION': 'Language Expression', 'AAC': 'AAC', 'DISCRETE_TRIALS': 'Discrete Trials',
    'FEEDING_SWALLOWING': 'Feeding Swallowing', 'QUALITATIVE_OBSERVATION': 'Qualitative Observation',
    'COGNITIVE': 'Cognitive', 'COMMUNICATION_FUNCTIONS': 'Communication Functions', 'STORY_ELEMENTS': 'Story Elements',
    'BEHAVIOR_FREQUENCY': 'Behavior Frequency', 'BEHAVIOR_DURATION': 'Behavior Duration', 'BEHAVIOR_ABC': 'Behavior ABC',
    'COMMUNICATION_COUNT': 'Communication Count', 'COMMUNICATION_DURATION': 'Communication Duration',
    'COMMUNICATION_OPPORTUNITIES': 'Communication Opportunities', 'INTELLIGIBILITY': 'Intelligibility',
    'LANGUAGE_SAMPLE': 'Language Sample', 'RESPONSE_TIME': 'Response Time',
}

RECEPTIVE_AREAS = {'Receptive Language', 'Auditory Discrimination', 'Reading Comprehension & Symbols', 'Nonverbal, Figurative & Inference', 'Figurative Language'}
EXPRESSIVE_AREAS = {'Expressive Language', 'Written Expression', 'Written Language', 'Language'}
AAC_AREAS = {'AAC Access & Navigation', 'DAGG-3 Operational', 'DAGG-3 Linguistic', 'SETT Tools'}
# Communication shown in naturally occurring opportunities: each opportunity is marked as a trial.
OPPORTUNITY_AREAS = {
    'Social Skills & Pragmatics', 'Functional Communication', 'Functional Life Skills', 'Group & Social Norms',
    'Classroom, Community & Vocational', 'Self-Advocacy, Persuasion & Problem Solving', 'Conversation: Turns & Topic',
    'Behavior Replacement & Regulation', 'Health, Safety & Independence', 'Initiating & Questions',
    'Multi-Function Communication', 'Clarification & Repair', 'Aided Language & Multi-Modal Communication',
    'Perspective & Empathy', 'Audience & Register', 'Hearing', 'Illocutionary Communication', 'Prelocutionary Communication',
    'Unconventional Communication', 'Conventional Communication', 'Concrete Symbols', 'Abstract Symbols',
    'Emergent Linguistic Communication', 'DAGG-3 Social', 'DAGG-3 Strategic', 'SETT Student', 'SETT Environment', 'SETT Tasks',
}

FUNCTION_WORDS = ['reject', 'request', 'be social', 'share information', 'comment', 'protest', 'greet']


def fnv1a(text):
    """32-bit FNV-1a over the text's code points, as hex (the same as textHash in goal-constants/index.ts)."""
    h = 0x811c9dc5
    for ch in text:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xffffffff
    return format(h, '08x')


def tidy_text(text, name=False):
    """The goal bank's wording made consistent: "the student" (not "STUDENT"), "they/their" (not "HIS/HER"),
    "___" for every blank (so it can be filled in Edit Goal), one "as measured by" ending, and typos fixed."""
    s = re.sub(r'\s+', ' ', text).strip()
    s = re.sub(r'\bi\.g\.', 'e.g.', s)
    s = re.sub(r'\b(use|uses)(\d)', r'\1 \2', s)
    s = re.sub(r'\s+([,.;:])(?=\s|$)', r'\1', s)
    # Pronouns: "HIS/HER" was written as a placeholder for the student's pronoun.
    plural = {'is': 'are', 'has': 'have', 'was': 'were', 'does': 'do'}
    s = re.sub(r'\b(?:HE/SHE|he or she) (\w+)',
               lambda m: 'they ' + plural.get(m.group(1), re.sub(r'(?<!s)s$', '', m.group(1)) if m.group(1).endswith('s') and not m.group(1).endswith('ss') else m.group(1)), s)
    for old, new in [('HIS/HER', 'their'), ('HE/SHE', 'they'), ('HIM/HER', 'them'), ('HIMSELF/HERSELF', 'themselves')]:
        s = re.sub(rf'\b{re.escape(old)}\b', new, s, flags=re.I)
    # Blanks: "[X]" and an empty sound "/ /" are blanks too.
    s = re.sub(r'\[(?:x|item)\]', '___', s, flags=re.I)
    # "using [preferred communication method]" and "using preferred communication method" alike.
    s = re.sub(r'\busing \[?preferred communication method\]?', 'using their preferred communication method', s)
    s = s.replace('/ /', '/___/')
    # Blanks left as "x" or a long line ("no more than x number of redirections with x% accuracy", "for X minutes",
    # "__________ (AAC device)") are "___" like every other blank, so Edit Goal can fill them in. Names too: a name
    # is cut from its goal text, and fillNameBlanks fills a name's blanks from the goal's.
    s = re.sub(r'(?:\b[xX]|___) number of\b', '___', s)
    s = re.sub(r'\b[xX]%', '___%', s)
    s = re.sub(r'\bfor X minutes\b', 'for ___ minutes', s)
    s = re.sub(r'_{4,}\s*(?=\()', '___ ', s)
    s = re.sub(r'_{4,}', '___', s)
    # Differences rather than deficits.
    s = s.replace('compensate for visual deficits', 'compensate for visual processing differences')
    s = s.replace('executive function deficits', 'executive function differences')
    if name:
        return s
    s = re.sub(r'(?<=[.!?] )STUDENT\b|^STUDENT\b', 'The student', s)
    s = re.sub(r'\bSTUDENT\b', 'the student', s)
    s = re.sub(r'(?<![Tt]he )(?<!’s )(?<!\'s )\bstudent will\b', 'the student will', s)
    # A label in brackets before the goal ("(Compensatory Goal) The student will …") is left out.
    s = re.sub(r'^By \[date\], \([^)]*\) The student\b', 'By [date], the student', s)
    s = re.sub(r',?\s*as measured by (?:_{3,}|teacher or speech therapist data(?: collection)?|teacher or SLP observation)(?=\.?$)', ', ' + MEASURED_BY, s)
    s = re.sub(r'(?<=[a-z)”])\s+as measured by\b', ', as measured by', s)
    # Straight double quotes as typographic ones, as in most of the bank.
    s = re.sub(r'"([^"]*)"', '“\\1”', s)
    if not re.search(r'[.!?]$', s):
        s += '.'
    return s


def has(text, *patterns):
    return any(re.search(p, text) for p in patterns)


def classify_behavior(area, text):
    """Goals measured by a count, minutes or opportunities: returns (goal type, direction, reason) or None.

    Communication skills use the communication measure types (the same tools as the behavior types, without the
    behavior wording); only a count of a problem behavior to reduce stays a behavior goal.
    """
    t = text.lower()
    if area == 'Behavior Replacement & Regulation':
        return 'COMMUNICATION_OPPORTUNITIES', None, 'Replacement communication skill used or not in each opportunity; target is % of opportunities'
    if has(t, r'(parallel play|joint attention|sustain engagement|cooperative play|attend to structured)[^.]*?for (\[x\]|x|___|\d+)( number of)? minutes'):
        return 'COMMUNICATION_DURATION', 'increase', 'Measured as time engaged (duration); target is minutes'
    if has(t, r'decreasing the use of [^.]*? to (\[x\]|x|___|\d+) occurrences'):
        return 'BEHAVIOR_FREQUENCY', 'decrease', 'Counts occurrences to reduce (frequency); target is the most allowed per session'
    if has(t, r'no more than (___|\[x\]|x|\d+) (number of )?redirections'):
        return 'COMMUNICATION_COUNT', 'decrease', 'Counts redirections to reduce; target is the most allowed per session'
    if has(t, r'request (\[x\]|x|___|\d+) preferred items or actions per session', r'make (\d+) appropriate communicative utterances'):
        return 'COMMUNICATION_COUNT', 'increase', 'Counts times per session; target is the number per session'
    # One function used a number of times per period (several functions are Communication Functions).
    if has(t, r'at least (\d+|___) times per') and sum(w in t for w in FUNCTION_WORDS) < 2:
        return 'COMMUNICATION_COUNT', 'increase', 'Counts times per instructional period; target is the number per period'
    # Seconds to respond to a cue, with no trials or accuracy criterion.
    if has(t, r'within (\d+|___) seconds') and not has(t, r'out of', r'opportunities', r'trials', r'accuracy', r'%'):
        return 'RESPONSE_TIME', 'decrease', 'Measured as seconds from the cue to the response; target is the most seconds'
    return None


def classify(area, text):
    """Returns (goal type, reason)."""
    t = text.lower()
    accuracy = has(t, r'\d+\s*% accuracy', r'___\s*% accuracy', r'accuracy')

    # Rules that depend on what the goal measures, regardless of skill area.
    listed = [w for w in FUNCTION_WORDS if w in t]
    if 'aided language input' in t and len(listed) >= 2:
        return 'COMMUNICATION_FUNCTIONS', 'Counts use of several communicative functions per instructional period'
    if has(t, r'tell (their|a) story', r'retell the event or story') and has(t, r'details|sequenc|order'):
        return 'STORY_ELEMENTS', 'Story told with its parts in order; scored by story part'
    if has(t, r'\bmlu\b', r'mean length of utterance'):
        return 'LANGUAGE_SAMPLE', 'Mean length of utterance from a language sample; target is words per utterance'
    if area == 'Partner Strategies' or 'fidelity checklist' in t:
        return 'QUALITATIVE_OBSERVATION', 'Partner fidelity is rated, not counted'

    if area == 'Dysphagia & Swallowing':
        return 'FEEDING_SWALLOWING', 'Feeding/swallowing goal: trials accepted vs refused'
    if area == 'Intelligibility':
        return 'INTELLIGIBILITY', 'How much of the speech a listener understands: words or utterances understood'
    if area == 'Articulation':
        return 'ARTICULATION', 'Speech sound accuracy: correct, approximate and incorrect productions'
    # Speech worked on to be understood: a sound's accuracy is articulation; otherwise it is how much is understood.
    if area in ('Speech & Voice', 'Fluency') and 'intelligib' in t:
        if accuracy:
            return 'ARTICULATION', 'Speech sound accuracy toward intelligibility: correct, approximate and incorrect productions'
        return 'INTELLIGIBILITY', 'How much of the speech a listener understands: words or utterances understood'
    if area == 'Phonology':
        return 'PHONOLOGICAL_PROCESSES', 'Target phonological process: correct vs incorrect productions'
    if area == 'Phonological Awareness':
        return 'LANGUAGE_COMPREHENSION', 'Sound identification tasks scored correct/incorrect'
    if area == 'Fluency':
        if has(t, r'minimize disfluencies', r'reduce repetitions', r'reduce (each of )?their secondary'):
            return 'FLUENCY_SYLLABLE_STUTTER', 'Measures disfluencies in speech'
        if has(t, r'identify', r'name and describe'):
            return 'LANGUAGE_COMPREHENSION', 'Identifying or naming fluency features, scored correct/incorrect'
        if 'aac' in t:
            return 'AAC', 'AAC phrase building, scored correct/incorrect'
        if has(t, r'technique', r'method'):
            return 'LANGUAGE_EXPRESSION', 'Correct use of a fluency technique'
        return 'QUALITATIVE_OBSERVATION', 'Prosody, rate or voice quality is rated'
    if area == 'Speech & Voice':
        if has(t, r'imitate', r'oral-motor', r'articulat'):
            return 'ARTICULATION', 'Speech/oral-motor productions scored correct/incorrect'
        if has(t, r'breakdown', r'repeat or rephrase'):
            return 'DISCRETE_TRIALS', 'Each communication breakdown is an opportunity'
        return 'QUALITATIVE_OBSERVATION', 'Voice quality, volume or rate is rated'
    if area == 'Cognition, Memory & Problem Solving':
        if accuracy and has(t, r'\d+\s*%'):
            return 'LANGUAGE_COMPREHENSION', 'Cognitive-linguistic task with an accuracy criterion'
        return 'COGNITIVE', 'Cognitive skill rated 1-5 with notes'
    if area in RECEPTIVE_AREAS:
        return 'LANGUAGE_COMPREHENSION', 'Receptive/comprehension responses scored correct/incorrect'
    if area in EXPRESSIVE_AREAS:
        if 'aac' in t and not accuracy:
            return 'AAC', 'Expressive goal using AAC, scored correct/incorrect'
        return 'LANGUAGE_EXPRESSION', 'Expressive responses scored correct/incorrect'
    if area in AAC_AREAS:
        return 'AAC', 'AAC use, scored correct/approximate/incorrect'
    if area in OPPORTUNITY_AREAS:
        if accuracy and has(t, r'given (\d+|a list|\w+ (words|pictures|symbols|sentences|examples))'):
            return 'LANGUAGE_COMPREHENSION' if has(t, r'identify|match|recogni|understand|interpret') else 'LANGUAGE_EXPRESSION', \
                'Structured task scored correct/incorrect'
        return 'DISCRETE_TRIALS', 'Each opportunity is marked correct, approximate or incorrect'
    return 'DISCRETE_TRIALS', 'Default: each opportunity is marked'


def target_for(goal_type, text):
    t = text.lower()
    if goal_type in ('BEHAVIOR_DURATION', 'COMMUNICATION_DURATION'):
        m = re.search(r'for (\d+) (?:consecutive )?minutes', t)
        return int(m.group(1)) if m else 5
    if goal_type in ('BEHAVIOR_FREQUENCY', 'COMMUNICATION_COUNT'):
        m = re.search(r'(?:make|request|to|no more than|at least) (\d+) ', t)
        if m:
            return int(m.group(1))
        return 3 if 'redirection' in t else 2 if 'occurrences' in t else 5
    if goal_type in ('BEHAVIOR_LATENCY', 'RESPONSE_TIME'):
        m = re.search(r'within (\d+) seconds', t)
        return int(m.group(1)) if m else 5
    if goal_type == 'LANGUAGE_SAMPLE':
        m = re.search(r'(?:to|of)(?: at least)? (\d+(?:\.\d+)?) (?:words|morphemes)', t)
        return float(m.group(1)) if m and '.' in m.group(1) else int(m.group(1)) if m else 3
    if goal_type == 'COMMUNICATION_FUNCTIONS':
        m = re.search(r'at least (\d+) times', t)
        return int(m.group(1)) if m else 3
    if goal_type in ('QUALITATIVE_OBSERVATION', 'COGNITIVE'):
        return 4
    m = re.search(r'(\d{2,3})\s*%', t)
    if m:
        return min(100, int(m.group(1)))
    m = re.search(r'(\d+)\s+(?:out\s+)?of\s+(\d+)', t) or re.search(r'\b(\d+)/(\d+)\b', t)
    if m and int(m.group(2)) > 0:
        return min(100, round(int(m.group(1)) / int(m.group(2)) * 100))
    return 80


# Goal types measured from scored opportunities or a 1-5 rating: a goal of these types that states no criterion gets
# one from its target, so the goal text says how success is measured.
TRIAL_CRITERION_TYPES = {'DISCRETE_TRIALS', 'COMMUNICATION_OPPORTUNITIES', 'LANGUAGE_COMPREHENSION', 'LANGUAGE_EXPRESSION',
                         'AAC', 'ARTICULATION', 'PHONOLOGICAL_PROCESSES', 'FEEDING_SWALLOWING'}
RATING_CRITERION_TYPES = {'QUALITATIVE_OBSERVATION', 'COGNITIVE'}
STATED_CRITERION = (r'\d+\s*%', r'___\s*%', r'\b(\d+|___) (out )?of (\d+|___)\b', r'\b\d+/\d+\b', r'at least', r'no more than', r'rating',
                    r'within (\d+|___)', r'\bmlu\b', r'(\d+|___) times', r'accuracy', r'\d+ (trials|turns|exchanges)', r'\b(\d+|___) (\w+ )?opportunities')


def fraction_of(percent):
    """80 -> (4, 5): the same as percentAsFraction in goal-blanks.ts, for whole percentages."""
    from math import gcd
    for den in (5, 10, 4, 3, 20):
        num = percent * den / 100
        if num == int(num) and num > 0:
            return int(num), den
    g = gcd(percent, 100)
    return percent // g, 100 // g


def with_criterion(goal_type, target, text):
    """The goal text with a success criterion from the target, when it states none."""
    if has(text.lower(), *STATED_CRITERION):
        return text
    if goal_type in TRIAL_CRITERION_TYPES:
        num, den = fraction_of(target)
        phrase = f' in {num} out of {den} opportunities'
    elif goal_type in RATING_CRITERION_TYPES:
        phrase = f', with a rating of at least {target} out of 5'
    elif goal_type == 'INTELLIGIBILITY':
        phrase = f', with at least {target}% of their utterances understood'
    else:
        return text
    return re.sub(r',? as measured by', phrase + ', as measured by', text, count=1) if ' as measured by' in text \
        else text.rstrip('.') + phrase + '.'


def comm_by_uses(goal_type, text):
    """A Communication Functions goal worded "at least 3 times" is measured by total uses, not by different functions."""
    return goal_type == 'COMMUNICATION_FUNCTIONS' and bool(re.search(r'at least (\d+|___) times', text.lower()))


def target_label(goal_type, target, direction, by_uses=False):
    sign = '≤' if direction == 'decrease' else '≥'
    if goal_type in ('BEHAVIOR_FREQUENCY', 'COMMUNICATION_COUNT'):
        return f'{sign} {target} per session'
    if goal_type in ('BEHAVIOR_DURATION', 'COMMUNICATION_DURATION'):
        return f'{sign} {target} min'
    if goal_type in ('BEHAVIOR_LATENCY', 'RESPONSE_TIME'):
        return f'{sign} {target} s'
    if goal_type == 'LANGUAGE_SAMPLE':
        return f'MLU ≥ {target} words'
    if goal_type == 'COMMUNICATION_OPPORTUNITIES':
        return f'{target}% of opportunities'
    if goal_type == 'BEHAVIOR_ABC':
        return f'≥ {target}% replacement skill' if direction == 'increase' else f'≤ {target} incidents'
    if goal_type == 'COMMUNICATION_FUNCTIONS':
        return f'{target} uses (all functions)' if by_uses else f'{target} functions'
    if goal_type in ('QUALITATIVE_OBSERVATION', 'COGNITIVE'):
        return f'{target} (1-5 rating)'
    return f'{target}%'


def make_name(text):
    """A short name from the goal text: what the student will do, without the criteria."""
    m = re.search(r'\b(?:will|shall)\s+(.*)', text, re.I)
    s = m.group(1) if m else text
    s = re.split(r',\s*as measured| as measured| with (?:\d+|___|_+)\s*%| (?:in|across|within) (?:at least )?(?:\d+|___|_+)\b|\s+with\s+\d+\s+(?:out\s+)?of\s+\d+|\s+wit \d', s, maxsplit=1)[0]
    s = re.sub(r'\s+', ' ', s).strip(' ,.;')
    s = re.sub(r'^(independently|appropriately|accurately)\s+', '', s, flags=re.I)
    if len(s) > MAX_NAME:
        s = s[:MAX_NAME].rsplit(' ', 1)[0].rstrip(' ,;(') + '…'
    return s[:1].upper() + s[1:]


def norm(word):
    return re.sub(r'[^\w/-]', '', word.lower())


SMALL_WORDS = {'a', 'an', 'the', 'and', 'or', 'of', 'that', 'to', 'in', 'with', 'for', 'on'}


def distinguishing_phrase(text, others):
    """The first phrase in `text` (up to 4 meaningful words) made of words that appear in none of `others`.
    Small words such as "an" or "the" may sit inside the phrase; an example in brackets ends it."""
    other_words = {norm(w) for o in others for w in o.split()}
    words = text.split()
    for i, w in enumerate(words):
        if not norm(w) or norm(w) in other_words:
            continue
        run, meaningful = [w], 1
        for nxt in words[i + 1:i + 8]:
            if nxt.startswith('(') or meaningful >= 4:
                break
            if norm(nxt) in SMALL_WORDS:
                run.append(nxt)
            elif norm(nxt) and norm(nxt) not in other_words:
                run.append(nxt)
                meaningful += 1
            else:
                break
        while run and norm(run[-1]) in SMALL_WORDS:
            run.pop()
        return ' '.join(run).strip(' ,.;:()"“”\'')
    return ''


def first_sentence(text):
    m = re.match(r'(.+?[.!?])(\s|$)', text.strip())
    return (m.group(1) if m else text).strip()


def load_json(path, default):
    try:
        return json.load(open(path))
    except FileNotFoundError:
        return default


def dump_json(path, data, **kwargs):
    """Writes JSON via os.replace, so a reader never sees a half-written file."""
    tmp = f'{path}.tmp'
    with open(tmp, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, ensure_ascii=False, **kwargs)
    os.replace(tmp, path)


def stage_json(staged, path, data, **kwargs):
    """Serializes one output into the in-memory staging dict as (path, bytes, encoding)."""
    staged.append((path, json.dumps(data, ensure_ascii=False, **kwargs).encode('utf-8'), 'utf-8'))


def stage_csv(staged, path, fieldnames, rows):
    """Serializes the review CSV into the staging dict (utf-8-sig, as the file has always been written)."""
    import io
    buf = io.StringIO(newline='')
    w = csv.DictWriter(buf, fieldnames=fieldnames)
    w.writeheader()
    w.writerows(rows)
    staged.append((path, buf.getvalue().encode('utf-8-sig'), 'utf-8-sig'))


def commit_staged(staged):
    """Swaps every staged output into place with os.replace (atomic per file). Outputs go in list order;
    callers stage the bankId mapping last, because it is the only file whose correctness depends on a
    templates file that matches it: a crash before it lands leaves the old self-consistent pair in place."""
    for path, data, _encoding in staged:
        tmp = f'{path}.tmp'
        with open(tmp, 'wb') as fh:
            fh.write(data)
        os.replace(tmp, path)


def load_bank_ids(previous_templates):
    """The persistent name -> bankId mapping. When the mapping file does not exist yet, it is bootstrapped
    from the templates file of the last import (each template already carries its name and bankId), so the
    IDs in use today are adopted unchanged. Names missing from the current CSV keep their entries."""
    mapping = load_json(BANK_IDS_OUT, None)
    if mapping is None:
        mapping = {t['name']: t['bankId'] for t in previous_templates}
    return mapping


def next_bank_number(mapping):
    """One past the highest bank number ever handed out (IDs are never reused)."""
    highest = 0
    for bank_id in mapping.values():
        m = re.fullmatch(r'bank-(\d+)', bank_id or '')
        if m:
            highest = max(highest, int(m.group(1)))
    return highest + 1


def assign_bank_ids(names, mapping, renames):
    """Gives each of this run's unique goal names its bankId, mutating the mapping. A name already mapped
    keeps its ID. A name that is the "to" side of a recorded rename takes the "from" name's ID when the
    old name is mapped and absent from this run (a known rename), and the mapping key moves to the new
    name. Anything else is a genuinely new goal and gets the next unused number. Returns (name -> bankId,
    suspected rename pairs): pairs of (vanished name, appeared name) sharing a skill-area suffix or a
    long common prefix, for a human to reconcile in the review output."""
    current = set(names)
    by_to = {}
    for r in renames:
        by_to.setdefault(r['to'], r['from'])
    assigned, appeared = {}, []
    next_num = next_bank_number(mapping)
    for name in names:
        if name in mapping:
            assigned[name] = mapping[name]
            continue
        old_name = by_to.get(name)
        if old_name and old_name in mapping and old_name not in current:
            mapping[name] = mapping.pop(old_name)
            assigned[name] = mapping[name]
            continue
        assigned[name] = f'bank-{next_num:04d}'
        mapping[name] = assigned[name]
        next_num += 1
        appeared.append(name)
    kept_ids = set(assigned.values())
    vanished = [n for n, bid in mapping.items() if n not in current and bid not in kept_ids]
    suspected = []
    for new_name in appeared:
        for old_name in vanished:
            suffix_new = new_name.rsplit(' (', 1)[-1] if ' (' in new_name else ''
            suffix_old = old_name.rsplit(' (', 1)[-1] if ' (' in old_name else ''
            common = 0
            for a, b in zip(new_name, old_name):
                if a != b:
                    break
                common += 1
            if (suffix_new and suffix_new == suffix_old) or common >= 40:
                suspected.append((old_name, new_name))
    return assigned, suspected


def record_wording_changes(previous, templates, staged=None, type_updates=None):
    """Records each template whose goal text or name changed since the previous version (matched by bankId):
    its earlier text's hash, and its earlier name. Devices update stored copies that still have the old wording.
    With `staged`, the two cumulative files join the caller's atomic commit instead of being written
    directly (the bankId mapping is written by the caller, never here, and always last)."""
    text_updates = load_json(TEXT_UPDATES_OUT, {})
    renames = load_json(RENAMES_OUT, [])
    before = {t['bankId']: t for t in previous}
    for t in templates:
        old = before.get(t['bankId'])
        if not old:
            continue
        if old['generatedSmartGoal'] != t['generatedSmartGoal']:
            hashes = text_updates.setdefault(t['bankId'], [])
            if fnv1a(old['generatedSmartGoal']) not in hashes:
                hashes.append(fnv1a(old['generatedSmartGoal']))
        if old['name'] != t['name']:
            # An earlier rename of this template now leads to the newest name.
            for r in renames:
                if r['to'] == old['name']:
                    r['to'] = t['name']
            renames.append({'from': old['name'], 'to': t['name']})
    # Type updates name templates by their current name (renames are applied first on a device), so a renamed
    # template's entry follows it; otherwise it would never match again.
    # With `type_updates` given, the caller's list is renamed in place and the caller writes it.
    own_type_updates = type_updates is None
    if own_type_updates:
        type_updates = load_json(TYPE_UPDATES_OUT, [])
    renamed = {before[t['bankId']]['name']: t['name'] for t in templates if t['bankId'] in before and before[t['bankId']]['name'] != t['name']}
    for u in type_updates:
        u['name'] = renamed.get(u['name'], u['name'])
    if staged is not None:
        stage_json(staged, TEXT_UPDATES_OUT, text_updates, separators=(',', ':'), sort_keys=True)
        stage_json(staged, RENAMES_OUT, renames, indent=1)
        if own_type_updates:
            stage_json(staged, TYPE_UPDATES_OUT, type_updates, indent=1)
    else:
        dump_json(TEXT_UPDATES_OUT, text_updates, separators=(',', ':'), sort_keys=True)
        dump_json(RENAMES_OUT, renames, indent=1)
        dump_json(TYPE_UPDATES_OUT, type_updates, indent=1)
    return len(text_updates), len(renames), renames


def tidy_existing():
    """Applies tidy_text to the templates already imported (no CSV needed), and to the review file."""
    previous = json.load(open(TEMPLATES_OUT))
    templates = [{**t, 'name': tidy_text(t['name'], name=True), 'generatedSmartGoal': tidy_text(t['generatedSmartGoal'])} for t in previous]
    names = Counter(t['name'] for t in templates)
    clashes = [n for n, c in names.items() if c > 1]
    if clashes:
        sys.exit(f'Tidied names would clash: {clashes}')
    rows = list(csv.DictReader(open(REVIEW_OUT, newline='', encoding='utf-8-sig')))
    for row, t in zip(rows, templates):
        row['Template name'], row['Goal text'] = t['name'], t['generatedSmartGoal']
    staged = []
    stage_json(staged, TEMPLATES_OUT, templates, indent=0)
    stage_csv(staged, REVIEW_OUT, list(rows[0].keys()), rows)
    commit_staged(staged)
    changed_text = sum(a['generatedSmartGoal'] != b['generatedSmartGoal'] for a, b in zip(previous, templates))
    changed_names = sum(a['name'] != b['name'] for a, b in zip(previous, templates))
    record_wording_changes(previous, templates)
    print(f'{changed_text} goal texts and {changed_names} names tidied')


def main():
    if len(sys.argv) == 2 and sys.argv[1] == '--tidy':
        return tidy_existing()
    if len(sys.argv) != 2:
        sys.exit('Usage: python3 scripts/import-goal-bank.py path/to/SLP_Goal_Bank.csv   (or --tidy)')
    rows = list(csv.DictReader(open(sys.argv[1], newline='', encoding='utf-8-sig')))
    previous = load_json(TEMPLATES_OUT, [])
    previous_types = {t['name']: t['type'] for t in previous}
    try:
        type_updates = json.load(open(TYPE_UPDATES_OUT))
    except FileNotFoundError:
        type_updates = []
    existing = set(re.findall(r"name: '((?:[^'\\]|\\.)*)'", ''.join(
        open(f'src/lib/goal-constants/{f}.ts').read() for f in
        ['articulation', 'fluency', 'language', 'observation', 'phonological', 'trials', 'feeding', 'aac', 'cognitive', 'communication', 'story-elements', 'intelligibility'])))
    groups = {}
    for r in rows:
        r['Goal text'] = tidy_text(r['Goal text'])
        groups.setdefault(tidy_text(make_name(r['Goal text']), name=True), []).append(r['Goal text'])
    used = set(existing)
    templates, details, review = [], {}, []
    pending = []
    for r in rows:
        text = re.sub(r'\s+', ' ', r['Goal text']).strip()
        behavior = classify_behavior(r['Skill area'], text)
        if behavior:
            goal_type, direction, reason = behavior
        else:
            (goal_type, reason), direction = classify(r['Skill area'], text), None
        name = tidy_text(make_name(text), name=True)
        siblings = [g for g in groups[name] if g != r['Goal text']]
        if siblings:
            # Goals that would share a name: add what sets this one apart.
            phrase = distinguishing_phrase(r['Goal text'], siblings)
            name = f'{name} ({phrase})' if phrase else name
        if name in used:
            name = f"{name} ({r['Skill area']})"
        n, base = 2, name
        while name in used:
            name, n = f'{base} #{n}', n + 1
        used.add(name)
        pending.append((r, name, goal_type, direction, reason, text))

    # Bank identity comes from the persistent name -> bankId mapping, never from row position: a goal
    # keeps its bankId across reordered, inserted or deleted CSV rows, and a deleted goal's ID is never
    # reused. Known renames (goal-bank-renames.json) carry the ID to the new name.
    mapping = load_bank_ids(previous)
    names = [name for _r, name, *_rest in pending]
    assigned, suspected = assign_bank_ids(names, mapping, load_json(RENAMES_OUT, []))
    for r, name, goal_type, direction, reason, text in pending:
        bank_id = assigned[name]
        target = target_for(goal_type, text)
        purpose_text = text
        text = with_criterion(goal_type, target, text)
        old_type = previous_types.get(name)
        if old_type and old_type != goal_type and {'name': name, 'fromType': old_type} not in type_updates:
            type_updates.append({'name': name, 'fromType': old_type})
        templates.append({
            'name': name, 'type': goal_type, 'isDefault': True, 'sessionTargetValue': target,
            **({'targetDirection': direction} if direction else {}),
            **({'commMeasure': 'uses'} if comm_by_uses(goal_type, text) else {}),
            'smartGoalPrompt': first_sentence(r['Purpose']) if r['Purpose'].strip() else purpose_text,
            'generatedSmartGoal': text, 'category': r['Skill area'], 'source': r['Set'], 'bankId': bank_id,
        })
        tags = {k: r[k] for k in ['Communication function', 'Modality', 'Context', 'Partner', 'Independence', 'Supports', 'Complexity'] if r[k].strip()}
        details[bank_id] = {'purpose': r['Purpose'].strip(), 'activityIdeas': [a.strip() for a in (r['Activity idea 1'], r['Activity idea 2']) if a.strip()], 'tags': tags}
        review.append({'Set': r['Set'], 'Skill area': r['Skill area'], 'Template name': name, 'Data type': TYPE_LABELS[goal_type],
                       'Target': target_label(goal_type, target, direction, comm_by_uses(goal_type, text)),
                       'Why': reason, 'Goal text': text})
    for old_name, new_name in suspected:
        review.append({'Set': '', 'Skill area': '', 'Template name': f'SUSPECTED RENAME: {old_name} -> {new_name} (reconcile in {BANK_IDS_OUT})',
                       'Data type': '', 'Target': '', 'Why': 'A name vanished and a similar name appeared in the same import; if they are the same goal, move the old name\'s bankId to the new name in the mapping file.', 'Goal text': ''})
    # Every output is built in memory first, then swapped in with os.replace (atomic per file). The
    # wording-change files go through the same staging; the bankId mapping is staged last, because a
    # crash before it lands leaves the previous, self-consistent mapping in place for the old templates.
    staged = []
    stage_json(staged, TEMPLATES_OUT, templates, indent=0)
    record_wording_changes(previous, templates, staged, type_updates)
    stage_json(staged, TYPE_UPDATES_OUT, type_updates, indent=1)
    stage_json(staged, DETAILS_OUT, details, separators=(',', ':'))
    stage_csv(staged, REVIEW_OUT, list(review[0].keys()), review)
    stage_json(staged, BANK_IDS_OUT, mapping, indent=1, sort_keys=True)
    commit_staged(staged)
    print(f'{len(templates)} templates, {len(type_updates)} recorded type changes')
    for k, v in Counter(t['type'] for t in templates).most_common():
        print(f'  {v:4}  {TYPE_LABELS[k]}')


if __name__ == '__main__':
    main()
