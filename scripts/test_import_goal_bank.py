#!/usr/bin/env python3
"""
Self-test for the fixed import-goal-bank.py bankId stability.

Builds a tiny fake repository in a temp directory (the script resolves every output path relative to
the current directory and reads the goal-type names from src/lib/goal-constants/*.ts), then runs the
real script three times:

  run 1: three goals A, B, C           -> bank-0001, bank-0002, bank-0003 (bootstrap: no mapping yet,
                                          previous templates empty, so IDs are handed out in order)
  run 2: B deleted, D appended         -> A and C keep bank-0001 / bank-0003, D gets bank-0004
                                          (the deleted goal's bank-0002 is NOT reused), and the mapping
                                          still holds B's entry
  run 3: rows reordered (D, C, A)      -> every goal keeps its run-2 bankId

Run:  python3 test_import_goal_bank.py
"""
import csv
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, 'import-goal-bank.py')

HEADER = ['Set', 'Skill area', 'Goal text', 'Purpose', 'Activity idea 1', 'Activity idea 2',
          'Communication function', 'Modality', 'Context', 'Partner', 'Independence', 'Supports',
          'Complexity']

TS_FILES = ['articulation', 'fluency', 'language', 'observation', 'phonological', 'trials',
            'feeding', 'aac', 'cognitive', 'communication', 'story-elements', 'intelligibility']

GOALS = {
    'A': ('Expressive Language', 'The student will name common objects with 80% accuracy.'),
    'B': ('Receptive Language', 'The student will follow one-step directions with 80% accuracy.'),
    'C': ('Articulation', 'The student will produce the /s/ sound in words with 80% accuracy.'),
    'D': ('Expressive Language', 'The student will use two-word phrases with 80% accuracy.'),
}


def write_csv(path, keys):
    with open(path, 'w', newline='', encoding='utf-8-sig') as fh:
        w = csv.DictWriter(fh, fieldnames=HEADER)
        w.writeheader()
        for k in keys:
            area, text = GOALS[k]
            row = {h: '' for h in HEADER}
            row.update({'Set': 'SelfTest', 'Skill area': area, 'Goal text': text, 'Purpose': text})
            w.writerow(row)


def run_import(root, keys):
    csv_path = os.path.join(root, 'bank.csv')
    write_csv(csv_path, keys)
    out = subprocess.run([sys.executable, SCRIPT, csv_path], cwd=root,
                         capture_output=True, text=True)
    assert out.returncode == 0, f'import failed:\n{out.stdout}\n{out.stderr}'
    templates = json.load(open(os.path.join(root, 'src/lib/goal-constants/goal-bank.json')))
    mapping = json.load(open(os.path.join(root, 'src/lib/goal-constants/goal-bank-ids.json')))
    details = json.load(open(os.path.join(root, 'public/goal-bank/details.json')))
    return {t['name']: t['bankId'] for t in templates}, mapping, details


def main():
    with tempfile.TemporaryDirectory() as root:
        for d in ['src/lib/goal-constants', 'public/goal-bank', 'docs']:
            os.makedirs(os.path.join(root, d))
        for f in TS_FILES:  # the script scans these for hand-written template names
            open(os.path.join(root, 'src/lib/goal-constants', f'{f}.ts'), 'w').write('export const x = [];\n')

        ids1, map1, _ = run_import(root, ['A', 'B', 'C'])
        names = sorted(ids1, key=ids1.get)
        print('run 1 (A, B, C):', {k: ids1[n] for k, n in zip('ABC', names)})
        assert [ids1[n] for n in names] == ['bank-0001', 'bank-0002', 'bank-0003'], ids1
        name_a, name_b, name_c = names

        ids2, map2, det2 = run_import(root, ['A', 'C', 'D'])
        print('run 2 (B deleted, D appended):', ids2)
        assert ids2[name_a] == 'bank-0001', 'A lost its bankId'
        assert ids2[name_c] == 'bank-0003', 'C was renumbered after the row above it was deleted'
        new_names = [n for n in ids2 if n not in ids1]
        assert len(new_names) == 1 and ids2[new_names[0]] == 'bank-0004', \
            f'new goal should get the next unused ID bank-0004, got {ids2}'
        assert map2[name_b] == 'bank-0002', 'deleted goal lost its mapping entry (its ID could be reused)'
        assert set(det2) == set(ids2.values()), 'details.json keys do not match the templates bankIds'

        ids3, _, _ = run_import(root, ['D', 'C', 'A'])
        print('run 3 (reordered D, C, A):', ids3)
        assert ids3 == ids2, f'reordering rows changed bankIds: {ids2} -> {ids3}'

    print('PASS: bankIds are stable across deletion, insertion and reordering; deleted IDs are not reused.')


def check_intelligibility_types():
    """Goals about being understood get the Intelligibility type; a sound's accuracy stays Articulation."""
    import importlib.util
    spec = importlib.util.spec_from_file_location('import_goal_bank', SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    cases = [
        ('Intelligibility', 'the student will use clear slow speech so that the listener can understand with 80% accuracy', 'INTELLIGIBILITY'),
        ('Speech & Voice', 'the student will maintain clear intelligibility during peer presentations', 'INTELLIGIBILITY'),
        ('Fluency', 'the student will use pacing strategies to maintain an intelligible speaking rate in conversation', 'INTELLIGIBILITY'),
        ('Speech & Voice', 'the student will produce final consonants with 80% accuracy to improve intelligibility', 'ARTICULATION'),
        ('Articulation', 'the student will produce /s/ with 80% accuracy', 'ARTICULATION'),
    ]
    for area, text, expected in cases:
        got = mod.classify(area, text)[0]
        assert got == expected, f'{area}: {text!r} -> {got}, expected {expected}'
    assert mod.target_for('INTELLIGIBILITY', 'maintain clear intelligibility') == 80
    print('PASS: intelligibility goals are classified by what they measure.')


def check_measure_types():
    """MLU goals are Language Samples, one function used N times per period is a count, seconds to respond is Response Time."""
    import importlib.util
    spec = importlib.util.spec_from_file_location('import_goal_bank', SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    aided = 'given aided language input and 10 seconds of wait time, the student will use spoken words, AAC, or signs to '
    def kind(area, text):
        b = mod.classify_behavior(area, text)
        return (b[0], b[1]) if b else (mod.classify(area, text)[0], None)
    assert kind('Expressive Language', 'the student will increase their Mean Length of Utterance (MLU) to ___ words') == ('LANGUAGE_SAMPLE', None)
    assert mod.target_for('LANGUAGE_SAMPLE', 'increase their MLU to ___ words') == 3
    assert mod.target_for('LANGUAGE_SAMPLE', 'an MLU of at least 4 morphemes') == 4
    assert kind('Aided Language', aided + 'reject at least 3 times per instructional period') == ('COMMUNICATION_COUNT', 'increase')
    assert mod.target_for('COMMUNICATION_COUNT', aided + 'reject at least 3 times per instructional period') == 3
    # Several functions together stay Communication Functions.
    assert kind('Aided Language', aided + 'reject, request, be social, or share information at least 3 times per instructional period')[0] == 'COMMUNICATION_FUNCTIONS'
    assert kind('Receptive Language', 'the student will follow the command "hands down" within ___ seconds of the prompt') == ('RESPONSE_TIME', 'decrease')
    assert mod.target_for('RESPONSE_TIME', 'within ___ seconds of the prompt') == 5
    # Seconds as a condition on scored trials stay trials.
    assert kind('Receptive Language', 'the student will follow directions within 10 seconds across 4 out of 5 trials')[0] == 'LANGUAGE_COMPREHENSION'
    multi = aided + 'reject, request, be social, or share information at least 3 times per instructional period'
    assert mod.comm_by_uses('COMMUNICATION_FUNCTIONS', multi)
    assert not mod.comm_by_uses('COMMUNICATION_FUNCTIONS', 'the student will use at least 4 different communicative functions')
    assert mod.target_label('COMMUNICATION_FUNCTIONS', 3, None, True) == '3 uses (all functions)'
    # Wording: blanks are ___, differences not deficits, and a criterion from the target when none is stated.
    assert mod.tidy_text('By [date], the student will attend for x number of minutes with no more than x number of redirections with x% accuracy') \
        == 'By [date], the student will attend for ___ minutes with no more than ___ redirections with ___% accuracy.'
    assert mod.tidy_text('By [date], the student will use __________ (AAC device) for X minutes') == 'By [date], the student will use ___ (AAC device) for ___ minutes.'
    assert 'visual processing differences' in mod.tidy_text('the student will compensate for visual deficits')
    ending = ', as measured by SLP or teacher observation and data collection.'
    assert mod.with_criterion('DISCRETE_TRIALS', 80, 'The student will ask questions' + ending) == 'The student will ask questions in 4 out of 5 opportunities' + ending
    assert mod.with_criterion('LANGUAGE_EXPRESSION', 90, 'The student will name items' + ending) == 'The student will name items in 9 out of 10 opportunities' + ending
    assert mod.with_criterion('QUALITATIVE_OBSERVATION', 4, 'The student will vary pitch' + ending) == 'The student will vary pitch, with a rating of at least 4 out of 5' + ending
    assert mod.with_criterion('INTELLIGIBILITY', 80, 'The student will speak clearly' + ending) == 'The student will speak clearly, with at least 80% of their utterances understood' + ending
    for stated in ('with 80% accuracy', 'in 4 out of 5 trials', 'during ___ natural opportunities', 'at least 3 times'):
        assert mod.with_criterion('DISCRETE_TRIALS', 80, f'The student will ask {stated}' + ending) == f'The student will ask {stated}' + ending
    assert mod.with_criterion('COMMUNICATION_COUNT', 3, 'The student will comment' + ending) == 'The student will comment' + ending
    print('PASS: MLU, per-period count and response-time goals get their measure types.')


def check_name_tidying():
    """Names get the same blank and wording tidying as goal texts, and a rename carries its type update along."""
    import importlib.util
    spec = importlib.util.spec_from_file_location('import_goal_bank', SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.tidy_text('Attend to tasks for x number of minutes with x% accuracy', name=True) == 'Attend to tasks for ___ minutes with ___% accuracy'
    assert mod.tidy_text('Use __________ (AAC device) for X minutes', name=True) == 'Use ___ (AAC device) for ___ minutes'
    assert mod.tidy_text('Compensate for executive function deficits', name=True) == 'Compensate for executive function differences'
    # A rename recorded with the caller's type updates renames the entry in place.
    with tempfile.TemporaryDirectory() as root:
        mod.TEXT_UPDATES_OUT = os.path.join(root, 'text.json')
        mod.RENAMES_OUT = os.path.join(root, 'renames.json')
        updates = [{'name': 'Play for X minutes', 'fromType': 'DISCRETE_TRIALS'}]
        before = [{'bankId': 'bank-0001', 'name': 'Play for X minutes', 'generatedSmartGoal': 'g'}]
        after = [{'bankId': 'bank-0001', 'name': 'Play for ___ minutes', 'generatedSmartGoal': 'g'}]
        mod.record_wording_changes(before, after, [], updates)
        assert updates == [{'name': 'Play for ___ minutes', 'fromType': 'DISCRETE_TRIALS'}], updates
    print('PASS: names are tidied like goal texts, and type updates follow renames.')


if __name__ == '__main__':
    main()
    check_intelligibility_types()
    check_measure_types()
    check_name_tidying()
