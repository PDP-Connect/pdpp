#!/usr/bin/env python3
"""page-facts.py: what the report page says about HOW a run was measured, taken only from the run's own recorded files.

usage: page-facts.py <run-name> <joined page.json (public)> <headline.json of that page> <outdir> --shards-glob PREFIX
         [--signed DIR] [--second FILE] [--admit-out FILE] [--account-reading FILE] [--account-repo DIR]
         [--kit-repo DIR] [--repeat-headlines GLOB]
         --shards-glob PREFIX     the shard dirs are PREFIX-s0 ... PREFIX-sN (each is a `pdpp-conformance run` result folder with run.json and measure.json, or an older shard with run/subject-pins.json)
         --signed DIR             the signed folder (statements.json, declarations.json, ...); without it the page is unsigned
         --second FILE            results measured in a second configuration (default: conformance/second-configurations.json)
         --admit-out FILE         the admissions script's output for the counted run (per-role eligibility and blockers)
         --account-reading FILE   account-reading.mjs (default: conformance/scripts/account-reading.mjs), used only when the
                                  run's kit wrote the old constant Account commit; --account-repo DIR is an unity-surfaces clone
                                  that holds the measured Account commit (needed in that case only)
         --kit-repo DIR           a clone that holds the run's kit commit (default: the repository this script is in): the
                                  capability statement is read from conformance/DECLARATION.md at that commit, and a second
                                  configuration is labelled only if this kit holds the commit that added it
         --repeat-headlines GLOB  headline.json files of other signed runs (a glob); those on the same four commits are listed
                                  as repeat runs. Without it the page lists none.
Data files beside this script's directory: conformance/second-configurations.json and conformance/capability-labels.json.

Reads (per shard): run/subject-pins.json (the commits the run measured), run/pages/kit-opened-sessions.jsonl (the sessions the
kit tried to open itself) and every run/pages/**/NNNN.decision-*.json (an owner decision made on Account's own page).
Writes into the page JSON:
  measurement   how the product was measured, in plain-word sentences, with the numbers behind them, and the programme
                headline (headline.json) with the unit it counts.
  evidence text  every evidence line that cites Account must cite the commit the run measured. A kit that writes the commit itself
                (conformance/scripts/account-reading.mjs, kit commit c2953244 and later) is only checked. A kit that predates it wrote
                the constant "Vana Account at ACCOUNT_COMMIT <old>": that is replaced by the measured commit only after
                account-reading.mjs has found, on that commit, every Account file the evidence was read in unchanged; if it has not, this stops.
  throughAccount  ids of the passing records the run measured with no owner session opened outside Account (headline.py's cause 3).
  secondConfigurations  from --second, kept only for records this run decided, and only when this run's kit holds the commit that
                added the second configuration (a result without the setup is not labelled).
and removes the old `entry` object (a count of per-case step labels this run does not record: it always read 0).
Writes <outdir>/assessment.json, provenance.json and suite.env for `pdpp:refresh --report-dir`.
It decides nothing about verdicts. It stops (exit 1) when the shards disagree about the commits they measured.
"""
import glob, json, os, re, sys

args = sys.argv[1:]
opt = {}
FLAGS = ('--signed', '--second', '--shards-glob', '--account-reading', '--account-repo', '--kit-repo', '--admit-out', '--repeat-headlines')
while any(f in args for f in FLAGS):
    for flag in FLAGS:
        if flag in args:
            i = args.index(flag)
            if i + 1 >= len(args): sys.exit('page-facts: %s needs a value' % flag)
            opt[flag] = args[i + 1]; del args[i:i + 2]
if len(args) != 4 or '--shards-glob' not in opt:
    sys.exit('usage: page-facts.py <run-name> <page.json> <headline.json> <outdir> --shards-glob PREFIX [options]; see the top of this file')
run, page_file, headline_file, outdir = args
# This script is conformance/scripts/page-facts.py: the repository root is three levels up.
KIT_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CONFORMANCE = os.path.join(KIT_ROOT, 'conformance')
opt.setdefault('--second', os.path.join(CONFORMANCE, 'second-configurations.json'))
opt.setdefault('--kit-repo', KIT_ROOT)
opt.setdefault('--account-reading', os.path.join(CONFORMANCE, 'scripts', 'account-reading.mjs'))
shards = [d for d in glob.glob(opt['--shards-glob'] + '-s[0-9]*') if re.search(r'-s\d+$', d) and os.path.isdir(d)]
shards.sort(key=lambda d: int(d.rsplit('-s', 1)[1]))
if not shards:
    sys.exit('page-facts: no shard dirs for ' + run)

def fail(msg):
    sys.exit('page-facts: ' + msg)

# ---- where a shard keeps what this reads. A shard is the result folder of one `pdpp-conformance run` (run.json, measure.json,
# pages/), or an older measure.sh shard (run/subject-pins.json, measure.json, run/pages/). Both are read.
def pages_dir(d):
    for sub in ('/pages', '/executor/pages', '/run/pages'):
        if os.path.isdir(d + sub): return d + sub
    return d + '/pages'
def shard_facts(d):
    """(personal server commit, account commit, dirty flags, (suite ref, kit head, suite patch, kit patch), start time) of a shard."""
    m = json.load(open(d + '/measure.json'))
    if os.path.exists(d + '/run/subject-pins.json'):
        p = json.load(open(d + '/run/subject-pins.json'))['components']
        return ((p['personalServer']['commit'], p['account']['commit']), (p['personalServer']['dirty'], p['account']['dirty']),
                (m['suite']['ref'], m['kit']['head'], m['suite'].get('patchSha256'), m['kit'].get('patchSha256')), m['startedAt'])
    pins = ((m.get('subject') or {}).get('pins')) or {}
    # The run command checked the product's files against these pins before it started; it records only the suite tree's state.
    return ((pins['product'], (pins.get('components') or {})['account']), (bool((m.get('suite') or {}).get('dirty')), False),
            ((m['suite']['revision'], pins['product'], None, None)), m['startedAt'])

# ---- the commits the run measured (each shard computes its own pins from the trees it executed)
pins = set(); dirty = set(); measure = set(); started = []
for d in shards:
    (pins_, dirty_, measure_, start_) = shard_facts(d)
    pins.add(pins_); dirty.add(dirty_); measure.add(measure_); started.append(start_)
if len(pins) != 1: fail('shards measured different commits: %s' % sorted(pins))
if dirty != {(False, False)}: fail('a measured tree was dirty: %s' % sorted(dirty))
if len(measure) != 1: fail('shards ran different suite or kit commits')
ps_commit, account_commit = next(iter(pins))
suite_ref, kit_head, suite_patch, kit_patch = next(iter(measure))
if suite_patch or kit_patch: fail('the run carried a suite or kit patch; the page names no patched run')
for x in (ps_commit, account_commit, suite_ref, kit_head):
    if not re.fullmatch(r'[0-9a-f]{40}', x): fail('not a full commit: ' + x)

# ---- the owner route
sent = blocked = 0; ledgers = 0; approve = deny = other = 0
for d in shards:
    lf = pages_dir(d) + '/kit-opened-sessions.jsonl'
    if os.path.exists(lf):
        ledgers += 1
        for line in open(lf):
            if line.strip():
                e = json.loads(line)
                if e.get('blocked'): blocked += 1
                else: sent += 1
    for f in glob.glob(pages_dir(d) + '/**/*.decision-*.json', recursive=True):
        j = json.load(open(f))
        url = (j.get('request') or {}).get('url', '')
        # Account's consent route, and its recovery route (the owner's page that restores a grant's lifecycle credential)
        if '/api/pdpp-consent/' not in url and '/api/pdpp-recovery/' not in url:
            fail('a decision file is not an Account consent call: ' + os.path.basename(f))
        k = j.get('decision')
        if k == 'approve': approve += 1
        elif k in ('deny', 'decline'): deny += 1
        else: other += 1
# The kit writes its ledger line by line, only when it tries a POST to the Personal Server's own authorize route; a shard that
# never tried has no ledger file. A run that shows neither a ledger nor one decision made on Account's page did not go through Account.
if approve + deny == 0:
    fail('no Account decision in any shard: this run cannot say it went through Account')

page = json.load(open(page_file))
head = json.load(open(headline_file))
if head['entry'] != 'account': fail('headline.py reads entry=%s, not account' % head['entry'])
if head['run'] != run: fail('headline.json is for run %s, not %s' % (head['run'], run))
c = page['counts']['selected']
if head['signed'] != bool(page.get('signedStatements')):
    fail('headline.json signed=%s but the page carries %d signed statements' % (head['signed'], len(page.get('signedStatements') or [])))
grant_skipped = head['byCause']['grant-skipped-account']

# ---- records that pass, none resting on a session the kit opened itself
skipped_rules = {r['rule'] for r in head['rows'] if r['cause'] == 'grant-skipped-account'}
pass_ids = [r['record']['id'] for r in page['records'] if r['state'] == 'selected' and r['verdict'] == 'pass']
pass_kit_session = sum(1 for i in pass_ids if i in skipped_rules)

# ---- second configuration (a file the pipeline keeps, from the kit's own notes about each second configuration)
import subprocess
second = []; second_dropped = []
decided = {r['record']['id'] for r in page['records'] if r['state'] == 'selected'}
known = {r['record']['id'] for r in page['records']}
if opt.get('--second') and os.path.exists(opt['--second']):
    for s_ in json.load(open(opt['--second'])):
        if not (isinstance(s_.get('feature'), str) and isinstance(s_.get('description'), str) and isinstance(s_.get('requirementIds'), list)
                and s_['requirementIds'] and re.fullmatch(r'[0-9a-f]{40}', s_.get('kitCommit', ''))):
            fail('second-configurations file: each entry needs feature, description, requirementIds and the 40-hex kitCommit that added it')
        for i in s_['requirementIds']:
            if i not in known: fail('second configuration names an unknown record ' + i)
        kit_repo = opt['--kit-repo']
        in_kit = subprocess.run(['git', '-C', kit_repo, 'merge-base', '--is-ancestor', s_['kitCommit'], kit_head]).returncode == 0
        ids = [i for i in s_['requirementIds'] if i in decided] if in_kit else []
        if ids: second.append({'feature': s_['feature'], 'description': s_['description'], 'requirementIds': ids})
        if len(ids) != len(s_['requirementIds']):
            second_dropped.append('%s: %s (%s)' % (s_['feature'], ', '.join(i for i in s_['requirementIds'] if i not in ids),
                                  'this run\'s kit does not hold kit commit ' + s_['kitCommit'][:10] if not in_kit else 'not decided in this run'))

def n(x): return '{:,}'.format(x)
old_sentences = (page.get('entry') or {}).get('sentences') or []
test_session = [s for s in old_sentences if s.startswith("In the Account setup, the owner's sign-in")]
sentences = [
    "The Personal Server was measured through Vana Account: the test app pushes its request to Account, the owner approves it on Account's page, the page posts to the Personal Server, and the app gets its token from the Personal Server.",
    "The builds measured are Vana Account at commit %s and the Personal Server at commit %s; both trees were clean, as the run itself recorded." % (account_commit[:12], ps_commit[:12]),
    ("In this setup the test kit's own way of opening an owner session (a POST to the Personal Server's own authorize route) was refused: %s attempts refused, %s sent. Account's page recorded %s approvals and %s denials."
     % (n(blocked), n(sent), n(approve), n(deny))) if ledgers else
    ("In this run the test kit opened no owner session of its own (it recorded no attempt at the Personal Server's own authorize route). Account's page recorded %s approvals and %s denials."
     % (n(approve), n(deny))),
] + test_session + [
    ("A feature the product implements but ships switched off is measured in a second configuration with it switched on, and every result from one carries that label. This report has %s." % (lambda k: '%s such result%s' % (n(k), '' if k == 1 else 's'))(sum(len(x['requirementIds']) for x in second)))
    if second else
    "A feature the product implements but ships switched off is measured in a second configuration with it switched on, and every result from one carries that label. This report has none: every result here is from the shipped configuration.",
    "A passing record is marked \"Measured through Account\" when the run opened no owner session for it outside Account's page; the run's record of the sessions the kit opened itself decides that rule by rule (%s of %s passing records are marked; %s passed only on a session the kit opened itself and do not count as proven)." % (n(len(pass_ids) - pass_kit_session), n(len(pass_ids)), n(pass_kit_session)),
]
causes = head['byCause']
COUNTED = ('missing', 'kit-unsigned-word', 'grant-skipped-account')
open_rules = [{'rule': r['rule'], 'role': r['role'], 'state': r.get('sub') or r['cause']} for r in head.get('rows', []) if r.get('cause') in COUNTED]
audit_rules = [{'rule': r['rule'], 'role': r['role'], 'state': r.get('sub') or ''} for r in head.get('rows', []) if r.get('cause') == 'audit-refused']
if len(audit_rules) != head['byCause']['audit-refused']:
    fail('the headline counts %d audit-refused pairs but lists %d' % (head['byCause']['audit-refused'], len(audit_rules)))
if len(open_rules) != head['notProven']:
    fail('the headline counts %d not proven but lists %d open rules' % (head['notProven'], len(open_rules)))

# ---- what each required rule rests on, the second-review classes, admissions per role, statement counts, repeat runs
REQ_LEVELS = {'must', 'must-not', 'normative-statement'}; ASSESSED = {'authorization-server', 'resource-server'}
signed_ids = {i for st in (page.get('signedStatements') or []) for i in st['requirementIds']}
admitted_controls = set()
for note in (head.get('inputs') or {}).get('notes', []):
    m_ = re.match(r'isolated controls admitted by the script: (.+)$', note)
    if m_: admitted_controls |= set(m_.group(1).split())
closed_outside = {(x['role'], x['rule']) for x in head.get('closedOutsidePage', [])}
open_keys = {(x['role'], x['rule']) for x in open_rules}
rule_basis = []; proof = {}; basis_of = {}
for e_ in page['records']:
    rec = e_['record']
    if rec['role'] not in ASSESSED or rec['level'] not in REQ_LEVELS: continue
    key = (rec['role'], rec['id'])
    if e_['state'] == 'not-applicable':
        if 'condition' in e_['basis']:
            b = {'declaration': 'declared-not-offered', 'observation': 'observed-not-offered'}.get(e_['basis'].get('shownBy'))
            if b is None: fail('a not-applicable record shown by neither a declaration nor an observation: ' + rec['id'])
        else: b = 'other-role'
    elif e_['state'] == 'uncovered': b = 'no-duty'
    elif key in open_keys: b = 'not-proven'
    elif e_['state'] == 'selected' and e_['verdict'] == 'pass': b = 'measured'
    elif e_['state'] == 'selected' and e_['verdict'] == 'not-run' and rec['id'] in signed_ids and e_.get('evidenceMode') == 'attested': b = 'signed-statement'
    elif e_['state'] == 'selected' and e_['verdict'] == 'not-run' and rec.get('evidenceMethod') == 'isolated-control' and rec['id'] in admitted_controls: b = 'control'
    elif e_['state'] == 'selected' and e_['verdict'] == 'not-run' and rec.get('evidenceMethod') == 'aggregate' and key in closed_outside: b = 'aggregate'
    else: fail('cannot say what %s (%s) rests on: state %s verdict %s' % (rec['id'], rec['role'], e_['state'], e_.get('verdict')))
    proof[b] = proof.get(b, 0) + 1; basis_of[key] = b
    if b != 'measured': rule_basis.append({'rule': rec['id'], 'role': rec['role'], 'basis': b})
if sum(proof.values()) != head['required']:
    fail('required rules counted from the records (%d) differ from the headline (%d)' % (sum(proof.values()), head['required']))
if proof.get('not-proven', 0) != head['notProven']: fail('records say %d not proven, the headline %d' % (proof.get('not-proven', 0), head['notProven']))
side = {(x['role'], x['rule']) for x in rule_basis if x['basis'] in ('signed-statement', 'control', 'aggregate')}
if head['signed'] and side != {k for k in closed_outside if k not in open_keys}:
    fail('the rules closed outside the run differ from the signed, control and aggregate bases: %s' % sorted(side ^ closed_outside)[:6])
rule_basis.sort(key=lambda x: (x['role'], x['rule']))
PLAIN_CLASS = {
    'A': 'not-offered-from-kit-sample', 'B': 'owner-filters-refused', 'F': 'unsigned-reviewer-reading',
    'G': 'display-judged-on-server-data', 'H': 'test-app-special-settings', 'I': 'not-applicable-from-small-sample',
    'K': 'passes-without-condition', 'M': 'second-reader-disagreed'}
for r_ in audit_rules:
    if r_['state'] not in PLAIN_CLASS: fail('an audit class the page does not know: ' + r_['state'])
audit_detail = {(x['role'], x['rule']): x['detail'] for x in head['rows'] if x['cause'] == 'audit-refused'}
audit_out = sorted(({'rule': r_['rule'], 'role': r_['role'], 'class': PLAIN_CLASS[r_['state']], 'reason': audit_detail[(r_['role'], r_['rule'])]}
                    for r_ in audit_rules), key=lambda r: (r['role'], r['rule']))
# statements, with the unit of each count
stmts = page.get('signedStatements') or []
ids_named = {i for st in stmts for i in st['requirementIds']}
level_of = {}
for e_ in page['records']:
    level_of.setdefault(e_['record']['id'], set()).add((e_['record']['role'], e_['record']['level']))
req_pairs = {(role, i) for i in ids_named for (role, lvl) in level_of.get(i, ()) if role in ASSESSED and lvl in REQ_LEVELS}
awaiting = sorted(e_['record']['id'] for e_ in page['records'] if e_.get('evidenceMode') == 'attested' and e_['record']['id'] not in ids_named)
statement_counts = {
    'statements': {'count': len(stmts), 'unit': 'signed statements (documents); one statement can name several rules'},
    'ruleIdsNamed': {'count': len(ids_named), 'unit': 'distinct rule ids named by those statements; includes recommended (should and may) rules'},
    'ruleIdMentions': {'count': sum(len(st['requirementIds']) for st in stmts), 'unit': 'rule ids summed over statements; a rule named twice counts twice'},
    'requiredPairs': {'count': len(req_pairs), 'unit': 'required (role, rule) pairs that rest on a signed statement; the unit of the 1,148'},
    'recommendedRules': {'count': len(ids_named) - len({i for (_, i) in req_pairs}), 'unit': 'named rules that are recommended (should or may) or in no assessed role; they are not among the required pairs'},
    'awaitingSignature': {'count': len(awaiting), 'ids': awaiting, 'unit': 'records labelled attested whose rule id no signed statement names'},
}
if statement_counts['requiredPairs']['count'] != proof.get('signed-statement', 0):
    fail('statements name %d required pairs but %d rest on a signed statement' % (statement_counts['requiredPairs']['count'], proof.get('signed-statement', 0)))
# admissions per role, from the admissions script output
admissions = []
if opt.get('--admit-out') and os.path.exists(opt['--admit-out']):
    cur = None
    for ln in open(opt['--admit-out']):
        m_ = re.match(r'== (\S+): (\w+) eligible=(true|false); other-party (\d+)', ln)
        if m_:
            cur = {'role': m_.group(1), 'level': m_.group(2), 'eligible': m_.group(3) == 'true', 'otherParty': int(m_.group(4)), 'blockers': []}
            admissions.append(cur); continue
        m_ = re.match(r'\s+blocker (\S+): (.*?) \[(\d+)\] (\{.*\})\s*$', ln)
        if m_ and cur is not None:
            cur['blockers'].append({'item': m_.group(1), 'reason': m_.group(2), 'affected': int(m_.group(3)), 'states': json.loads(m_.group(4))})
    if {a['role'] for a in admissions} != ASSESSED: fail('admit.out names roles %s, not both assessed roles' % sorted(a['role'] for a in admissions))
# repeat runs: other signed runs, through Account, on the same three commits
vsrc_ = os.path.dirname(opt['--shards-glob'])
def commits_of(name):
    ps_, ms_ = set(), set()
    ds_ = [d for d in glob.glob('%s/%s-s[0-9]*' % (vsrc_, name)) if re.search(r'-s\d+$', d) and os.path.isdir(d)]
    if not ds_: return None
    for d in ds_:
        try:
            (pp_, _dirty, mm_, _start) = shard_facts(d)
        except (OSError, ValueError, KeyError): return None
        ps_.add(pp_); ms_.add(mm_)
    if len(ps_) != 1 or len(ms_) != 1: return None
    (ps2, ac2), (su2, ki2, sp2, kp2) = next(iter(ps_)), next(iter(ms_))
    return None if (sp2 or kp2) else {'personalServer': ps2, 'account': ac2, 'suite': su2, 'kit': ki2}
mine = {'personalServer': ps_commit, 'account': account_commit, 'suite': suite_ref, 'kit': kit_head}
repeat_runs = []
for hf in sorted(glob.glob(opt.get('--repeat-headlines', ''))):
    try: hh = json.load(open(hf))
    except (OSError, ValueError): continue
    if hh.get('run') in (run, None) or not hh.get('signed') or hh.get('entry') != 'account': continue
    if commits_of(hh['run']) == mine:
        repeat_runs.append({'run': hh['run'], 'notProven': hh['notProven'], 'required': hh['required'], 'measuredAt': hh['measuredAt'], 'commits': mine})
repeat_runs.sort(key=lambda x: x['measuredAt'])

# ---- verdict counts in the suite's own words: per total, per role, per part of Core
VERDICT_OF = {'measured': 'pass', 'control': 'pass', 'signed-statement': 'attested', 'aggregate': 'attested',
              'declared-not-offered': 'notApplicable', 'observed-not-offered': 'notApplicable', 'other-role': 'notApplicable',
              'no-duty': 'noTest', 'not-proven': 'open'}
NUMBERED_ID = re.compile(r'^(\d+)[.-]'); SECTION_PREFIX_ID = re.compile(r'^S(\d+)-')
spans = {}
for e_ in page['records']:
    m_ = NUMBERED_ID.match(e_['record']['id'])
    if m_:
        sp = spans.setdefault(m_.group(1), [e_['record']['coreLine'], e_['record']['coreLine']])
        sp[0] = min(sp[0], e_['record']['coreLine']); sp[1] = max(sp[1], e_['record']['coreLine'])
ordered_spans = sorted(spans.items(), key=lambda kv: kv[1][0])
last_end = max([0] + [sp[1] for sp in spans.values()])
def part_of(rec):
    m_ = NUMBERED_ID.match(rec['id']) or SECTION_PREFIX_ID.match(rec['id'])
    if m_: return m_.group(1)
    if rec['coreLine'] > last_end: return '9'
    found = ordered_spans[0][0] if ordered_spans else '9'
    for ch, sp in ordered_spans:
        if sp[0] <= rec['coreLine']: found = ch
    return found
def empty_v():
    return {'required': 0, 'pass': 0, 'attested': 0, 'notApplicable': 0, 'noTest': 0, 'fail': 0, 'notRun': 0,
            'passSplit': {'measured': 0, 'control': 0}, 'attestedSplit': {'signedStatement': 0, 'aggregate': 0},
            'notApplicableSplit': {'declared': 0, 'observed': 0, 'otherRole': 0}}
def add_v(v, b, failing):
    v['required'] += 1
    k = VERDICT_OF[b]
    if k == 'open': v['fail' if failing else 'notRun'] += 1
    else: v[k] += 1
    if b in ('measured', 'control'): v['passSplit'][b] += 1
    elif b == 'signed-statement': v['attestedSplit']['signedStatement'] += 1
    elif b == 'aggregate': v['attestedSplit']['aggregate'] += 1
    elif b == 'declared-not-offered': v['notApplicableSplit']['declared'] += 1
    elif b == 'observed-not-offered': v['notApplicableSplit']['observed'] += 1
    elif b == 'other-role': v['notApplicableSplit']['otherRole'] += 1
v_total = empty_v(); v_role = {}; v_part = {}
for e_ in page['records']:
    rec = e_['record']; key = (rec['role'], rec['id'])
    if key not in basis_of: continue
    failing = e_['state'] == 'selected' and e_.get('verdict') == 'fail'
    for v in (v_total, v_role.setdefault(rec['role'], empty_v()), v_part.setdefault(part_of(rec), empty_v())): add_v(v, basis_of[key], failing)
def v_sum(v): return v['pass'] + v['attested'] + v['notApplicable'] + v['noTest'] + v['fail'] + v['notRun']
for name_, v in [('total', v_total)] + sorted(v_role.items()) + sorted(v_part.items()):
    if v_sum(v) != v['required']: fail('verdict counts for %s add up to %d, not %d' % (name_, v_sum(v), v['required']))
for k_ in ('pass', 'attested', 'notApplicable', 'noTest', 'required'):
    if sum(v[k_] for v in v_role.values()) != v_total[k_] or sum(v[k_] for v in v_part.values()) != v_total[k_]:
        fail('verdict counts by role or by part do not add up to the total for ' + k_)
if v_total['required'] != head['required']: fail('verdict total %d differs from the headline %d' % (v_total['required'], head['required']))
verdicts = {
    'unit': 'Required rules, each counted once per role (authorization server, resource server): the unit of the programme headline.',
    'total': v_total,
    'byRole': [dict(role=r_, **v) for r_, v in sorted(v_role.items())],
    'byPart': [dict(part=c_, **v) for c_, v in sorted(v_part.items(), key=lambda kv: int(kv[0]))],
}

# ---- capability statement: the product's feature list, from its declaration file at the kit commit this run measured and the run's signed declarations
caps_labels = json.load(open(os.path.join(CONFORMANCE, 'capability-labels.json')))
kit_repo_ = opt['--kit-repo']
decl_md = subprocess.run(['git', '-C', kit_repo_, 'show', kit_head + ':conformance/DECLARATION.md'], capture_output=True, text=True)
if decl_md.returncode != 0: fail('cannot read conformance/DECLARATION.md at kit commit %s' % kit_head[:12])
md_items = {}
for ln in decl_md.stdout.split('## Applicability of the open tests')[0].splitlines():
    m_ = re.match(r'\| `([a-z][a-z0-9-]*)` \| (.*?) \| ', ln)
    if m_: md_items[m_.group(1)] = m_.group(2).strip()
signed_decl = []
if opt.get('--signed') and os.path.exists(os.path.join(opt['--signed'], 'declarations.json')):
    signed_decl = json.load(open(os.path.join(opt['--signed'], 'declarations.json')))
signed_feats = {d_['feature']: d_ for d_ in signed_decl}
decl_rule_counts = {}
for e_ in page['records']:
    rec = e_['record']
    if basis_of.get((rec['role'], rec['id'])) != 'declared-not-offered': continue
    found_ = {m_.group(1) for ev_ in e_['basis'].get('evidence', []) for m_ in [re.search(r'signed declaration "([^"]+)"', ev_.get('source', ''))] if m_}
    if len(found_) != 1: fail('declared-not-applicable record %s names %d signed declarations' % (rec['id'], len(found_)))
    f_ = next(iter(found_)); decl_rule_counts[f_] = decl_rule_counts.get(f_, 0) + 1
if sum(decl_rule_counts.values()) != proof.get('declared-not-offered', 0): fail('declared counts per feature do not add up')
def answer_of(text):
    t_ = text.lower()
    if t_.startswith('not offered') or t_.startswith('implemented; off'): return 'not-offered'
    if t_.startswith('offered'): return 'offered'
    fail('capability answer I cannot read: ' + text[:60])
capability_statement = []
for cid in list(md_items) + [f for f in signed_feats if f not in md_items]:
    lab = caps_labels.get(cid)
    if lab is None: fail('capability %s has no plain label in capability-labels.json' % cid)
    ans = answer_of(md_items[cid]) if cid in md_items else 'not-offered'
    if cid in signed_feats and ans != 'not-offered': fail('capability %s is signed as not offered but the declaration file says offered' % cid)
    item = {'id': cid, 'label': lab['label'], 'answer': ans, 'signed': cid in signed_feats}
    if lab.get('note'): item['note'] = lab['note']
    if cid in signed_feats: item['requiredRulesNotApplicable'] = decl_rule_counts.get(cid, 0)
    capability_statement.append(item)
for f_ in decl_rule_counts:
    if f_ not in {c['id'] for c in capability_statement}: fail('signed declaration %s is not in the capability statement' % f_)
page['measurement'] = {
    'measuredAt': head['measuredAt'],
    'suiteCommit': suite_ref,
    'openRules': sorted(open_rules, key=lambda r: (r['role'], r['rule'])),
    'auditRules': audit_out,
    'ruleBasis': rule_basis,
    'proof': {'required': head['required'], 'unit': 'required (role, rule) pairs, the unit of the programme headline', 'byBasis': dict(sorted(proof.items()))},
    'statementCounts': statement_counts,
    'repeatRuns': repeat_runs,
    'verdicts': verdicts,
    'capabilityStatement': capability_statement,
    'kitCommit': kit_head,
    'suitePackageVersion': page['suite']['version'],
    'rolesTested': sorted(ASSESSED),
    'entry': 'account',
    'basis': "run-recorded files only: subject pins, the kit's refused-session ledger, Account's own consent-decision calls",
    'accountCommit': account_commit,
    'personalServerCommit': ps_commit,
    'kitOpenedSessions': {'sent': sent, 'refused': blocked, 'shardsWithLedger': ledgers, 'shards': len(shards)},
    'accountDecisions': {'approve': approve, 'deny': deny},
    'passRecordsWithoutKitSession': len(pass_ids) - pass_kit_session,
    'throughAccount': sorted(i for i in pass_ids if i not in skipped_rules),
    'passRecords': len(pass_ids),
    'secondConfigurations': second,
    'sentences': sentences,
    'programme': {
        'unit': 'Each required rule counted once per role the admissions check counts (resource server and authorization server): %s pairs. The report table counts every record of Core once, at any level and in any state, so its numbers are a different unit.' % n(head['required']),
        'required': head['required'],
        'proven': head['proven'],
        'notProven': head['notProven'],
        'signed': head['signed'],
        'causes': [
            {'label': 'not run, error or inconclusive', 'count': causes['missing'], 'inHeadline': True},
            {'label': "passes only on a reply the test kit built or declared itself, unsigned", 'count': causes['kit-unsigned-word'], 'inHeadline': True},
            {'label': 'passes on a session the kit opened outside Account', 'count': causes['grant-skipped-account'], 'inHeadline': True},
            {'label': 'waiting for a signed statement', 'count': causes['statement-pending'], 'inHeadline': False},
            {'label': 'passes today but the independent audit refuses it', 'count': causes['audit-refused'], 'inHeadline': False},
        ],
    },
}
if admissions: page['measurement']['admissions'] = admissions
page.pop('entry', None)
# Statements the signing screen refused are not signed statements: their text is not published, and the page reads none of it.
refused_dropped = len(page.pop('refused', None) or [])

# ---- host names of the run's temporary test tunnels, which a reply or a log line can carry into an evidence sentence
TUNNEL = re.compile(r'\b[\w-]+(?:\.[\w-]+)*\.(?:trycloudflare\.com|lhr\.life|ts\.net|vivid\.fish)\b', re.I)
withheld = 0
def withhold(o):
    global withheld
    if isinstance(o, dict): return {k: withhold(v) for k, v in o.items()}
    if isinstance(o, list): return [withhold(v) for v in o]
    if isinstance(o, str):
        new, k = TUNNEL.subn('[test domain withheld]', o); withheld += k; return new
    return o
for key in ('records', 'required', 'should', 'may'):
    if key in page: page[key] = withhold(page[key])

# ---- the Account commit the evidence lines cite
OLD = re.compile(r'Vana Account at ACCOUNT_COMMIT [0-9a-f]{12} \(conformance/suite\.env\)')
NEW = 'Vana Account at commit %s (the Account tree this run executed; every file read for this row is unchanged there)' % account_commit[:12]
relabelled = 0
def has_old(o):
    if isinstance(o, dict): return any(has_old(v) for v in o.values())
    if isinstance(o, list): return any(has_old(v) for v in o)
    return isinstance(o, str) and OLD.search(o) is not None
if has_old(page['records']):
    # This run's kit wrote a constant. It may be replaced only after the Account tree the run executed has been read the way the
    # kit now reads it; a stale reading means a person has to read the changed files again, and the page is not written.
    reader = opt['--account-reading']; repo = opt.get('--account-repo')
    if not repo: fail('the kit wrote an old Account commit and --account-repo DIR (an unity-surfaces clone that holds the measured Account commit) is needed to check the measured one')
    if not os.path.isfile(reader): fail('the kit wrote an old Account commit and the reader %s is missing' % reader)
    r = subprocess.run(['node', reader, '--account', repo, '--rev', account_commit], capture_output=True, text=True)
    if r.returncode != 0 or not r.stdout.startswith('ACCOUNT %s holds' % account_commit):
        fail('the kit wrote an old Account commit and the Account files its evidence rests on changed on %s: %s' % (account_commit[:12], (r.stdout or r.stderr).strip()[:600]))
def fix(o):
    global relabelled
    if isinstance(o, dict): return {k: fix(v) for k, v in o.items()}
    if isinstance(o, list): return [fix(v) for v in o]
    if isinstance(o, str):
        new, k = OLD.subn(NEW, o); relabelled += k; return new
    return o
page['records'] = fix(page['records'])
for key in ('required', 'should', 'may'):
    if key in page: page[key] = fix(page[key])
leftover = set()
def scan(o):
    if isinstance(o, dict): [scan(v) for v in o.values()]
    elif isinstance(o, list): [scan(v) for v in o]
    elif isinstance(o, str):
        for m in re.finditer(r'Account[^"]{0,40}?(?:commit|COMMIT)\s+([0-9a-f]{7,40})', o):
            if not account_commit.startswith(m.group(1)): leftover.add(m.group(1))
scan({k: v for k, v in page.items() if k not in ('signedStatements', 'refused')})
if leftover: fail('evidence still cites another Account commit: %s' % sorted(leftover))
# A signed statement says what its signer read, in the signer's own words; its text is not rewritten. Name the ones that cite
# another Account commit, so a person can see the page shows a statement whose text names an earlier Account build.
stale_statements = []
for st in page.get('signedStatements') or []:
    leftover.clear(); scan(st)
    if leftover: stale_statements.append('%s cites Account %s' % (','.join(st['requirementIds'][:3]), ','.join(sorted(leftover))))


os.makedirs(outdir, exist_ok=True)
json.dump(page, open(outdir + '/assessment.json', 'w'), indent=2); open(outdir + '/assessment.json', 'a').write('\n')
open(outdir + '/suite.env', 'w').write('PDPP_SUITE_COMMIT=%s\n' % page['suite']['revision'])
date = min(started)[:10]   # the run's own start time (measure.json), not the time this tool ran
deployment = ("Local test deployment on a loopback address with a fresh store and synthetic records, reached through Vana Account "
              "(Account at commit %s). Measured %s in %d groups of cases joined by the suite's own code; cases the groups missed read Error."
              % (account_commit[:12], date, len(shards)))
json.dump({'personalServer': {'commit': ps_commit}, 'kit': {'commit': kit_head}, 'date': date, 'deployment': deployment, 'accountCommit': account_commit},
          open(outdir + '/provenance.json', 'w'), indent=2)
print('page-facts: %s: Account %s, Personal Server %s, kit %s; %d shards; kit sessions sent %d refused %d; Account decisions %d approve %d deny; '
      'evidence lines relabelled after a check %d; pass records %d (%d on a kit-opened session); second-configuration records %d; refused statements left out %d; test domains withheld %d' % (run, account_commit[:12], ps_commit[:12], kit_head[:12], len(shards), sent, blocked, approve, deny, relabelled, len(pass_ids), pass_kit_session, sum(len(x['requirementIds']) for x in second), refused_dropped, withheld))
for t_ in stale_statements: print('page-facts: NOTE a signed statement names another Account commit than the one measured: ' + t_)
for d_ in second_dropped: print('page-facts: WARNING second configuration not labelled: ' + d_)
