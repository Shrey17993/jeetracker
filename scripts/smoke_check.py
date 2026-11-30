#!/usr/bin/env python3
"""Static pre-deploy checks for the JEE 2027 Tracker. Run: python scripts/smoke_check.py"""
from pathlib import Path
from html.parser import HTMLParser
import json, re, subprocess, tempfile, sys
ROOT=Path(__file__).resolve().parents[1]
class IdParser(HTMLParser):
    def __init__(self): super().__init__(); self.ids=[]; self.refs=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if 'id' in a:self.ids.append(a['id'])
        for key in ('src','href'):
            val=a.get(key,'')
            if val and not val.startswith(('http://','https://','mailto:','#','data:','javascript:')):
                self.refs.append(val.split('#',1)[0])
html=(ROOT/'index.html').read_text(encoding='utf-8')
p=IdParser();p.feed(html)
errors=[]
if len(p.ids)!=len(set(p.ids)):errors.append('Duplicate HTML id(s): '+str(sorted(x for x in set(p.ids) if p.ids.count(x)>1)))
for ref in p.refs:
    if ref and not (ROOT/ref).exists():errors.append('Missing local HTML reference: '+ref)
try:
    bank=json.loads((ROOT/'question-bank.json').read_text(encoding='utf-8'))
    qs=[q for pack in bank['packs'].values() for chapter in pack['chapters'] for q in chapter['questions']]
    if len(qs)!=906:errors.append(f'Expected 906 bank questions; found {len(qs)}')
    for q in qs:
        if not (ROOT/q['image']).is_file():errors.append('Missing question image: '+q['image'])
except Exception as e:errors.append('Question bank parse failed: '+str(e))
for name in ('vercel.json','manifest.webmanifest'):
    try:json.loads((ROOT/name).read_text(encoding='utf-8'))
    except Exception as e:errors.append(f'{name} invalid JSON: {e}')
# Parse/check the inline application JavaScript with Node when available.
blocks=re.findall(r'<script(?:\s[^>]*)?>(.*?)</script>',html,re.S)
inline=[b for b in blocks if b.strip()]
if not inline:errors.append('No inline application script found')
else:
    node=subprocess.run(['node','--check','-'],input=inline[-1],text=True,capture_output=True)
    if node.returncode:errors.append('Application JavaScript syntax: '+node.stderr.strip())
node=subprocess.run(['node','--check',str(ROOT/'question-bank.js')],text=True,capture_output=True)
if node.returncode:errors.append('Question-bank JavaScript syntax: '+node.stderr.strip())
academic=subprocess.run(['node',str(ROOT/'scripts/academic_logic_check.js')],text=True,capture_output=True)
if academic.returncode:errors.append('Academic logic tests: '+academic.stderr.strip())
sql=(ROOT/'supabase/schema.sql').read_text(encoding='utf-8')
if 'sync_study_room_state(p_room_id uuid, p_state jsonb, p_expected_revision bigint)' not in sql:errors.append('Revision-aware sync RPC signature missing')
if 'alter table public.study_rooms add column if not exists revision bigint not null default 0' not in sql:errors.append('Room revision migration missing')
if "set search_path = ''" not in sql:errors.append('SECURITY DEFINER search_path hardening missing')
if 'accountLinkForm' not in html or 'accountLoginForm' not in html:errors.append('Account linking/sign-in UI missing')
if 'delete out.privateNotebook' not in html:errors.append('Private notebook exclusion from shared state missing')
if 'state.teamSprint' not in html:errors.append('Persisted team sprint state missing')
# Academic workflow / screenshot regression checks.
for marker,label in [
    ('grid-template-areas:"brand tools" "nav nav"','Phone header must use compact brand/potential and full-width navigation rows'),
    ('.hero h1{position:static!important','Phone hero heading must not overlap navigation'),
    ('function examQuestionSetTemplate()','75-question NTA template missing'),
    ('types[sub].mcq!==20||types[sub].numerical!==5','CBT subject split must be 20 MCQ + 5 numerical'),
    ('average per opened question','CBT result must label question-time average correctly'),
    ("{'2025':4,'2021':3,'2020':2,'2019':1}",'Must-do pack allocation missing'),
    ('function renderPageContent(name)','Page-specific rendering path missing'),
    ("function renderAll(){renderPageContent(activePage||'today')}",'Render-all must not eagerly build every page'),
    ('function saveRecallGrade(grade)','Spaced-recall grading missing'),
    ('function renderExamResult(exam)','CBT result analysis missing'),
    ('function renderIllustrations()','Illustrations library missing'),
]:
    if marker not in html:errors.append(label)
nav_start=html.find('<nav class="nav"')
nav_end=html.find('</nav>',nav_start)
primary_nav=html[nav_start:nav_end+6] if nav_start>=0 and nav_end>=0 else ''
for hidden in ('tests','exam','review','insights','notebook','recall'):
    if f'data-nav="{hidden}"' in primary_nav:errors.append(f'{hidden} should not appear in primary navigation')
if 'data-nav-group="results"' in html:errors.append('Secondary results navigation group should be removed')
if 'function ensureFlowTicker()' not in html or html.count('ensureFlowTicker();')<2:errors.append('Realtime Flow ticker must start on page entry and resume after reload')
if 'id="globalFlowTimer"' not in html or 'id="globalFlowDigits"' not in html:errors.append('Global running Flow timer indicator missing')
if 'data-nav="mastery"' in html or 'id="page-mastery"' in html:errors.append('Mastery navigation/page should be removed')
header=html[html.find('<header class="topbar">'):html.find('</header>')]
if any(x in header for x in ('INSTALL APP','RESTORE AUTO','BACKUP ↓','IMPORT ↑','SAVED LOCALLY')):errors.append('Top header still contains backup/install/status strip')
if not all(x in html for x in ('id="restoreAutoBackupBtn"','id="exportBtn"','id="importInput"')):errors.append('Backup and restore controls should remain available in Notebook')
if 'clearLocalPrivateData' in html and 'privateNotebook' not in html:errors.append('Private notebook restore handling missing')
# CSS parser catches malformed rules that browsers may silently discard.
try:
    import tinycss2
    style=re.search(r'<style>(.*?)</style>',html,re.S).group(1)
    parsed=tinycss2.parse_stylesheet(style,skip_whitespace=True,skip_comments=True)
    css_errors=[x for x in parsed if x.type=='error']
    if css_errors:errors.append('CSS parse errors: '+ '; '.join(x.message for x in css_errors[:5]))
except ImportError:
    pass
if errors:
    print('SMOKE CHECK FAILED')
    for e in errors:print(' -',e)
    sys.exit(1)
print('SMOKE CHECK PASSED')
print(f' - {len(p.ids)} unique HTML IDs')
print(f' - {len(p.refs)} local HTML references verified')
print(f' - {len(qs)} question records and all image assets present')
print(' - question-bank JavaScript syntax valid')
print(' - minimal primary navigation and realtime Flow timer checks passed')
print(' - CBT template, exact integer marking, per-subject split and Must-do allocations tested')
print(' - Vercel/manifest JSON valid')
print(' - revision-aware Supabase SQL markers present')
