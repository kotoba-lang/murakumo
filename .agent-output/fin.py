"""fin.py ISSUE OUTCOME BODYFILE --note N [--ev E]... [--pr P]... : comment, set state, read back, ledger line."""
import argparse,json,subprocess,datetime,sys
a=argparse.ArgumentParser(); a.add_argument('issue');a.add_argument('outcome');a.add_argument('body');a.add_argument('--note',required=True);a.add_argument('--ev',action='append',default=[]);a.add_argument('--pr',action='append',default=[])
a=a.parse_args()
def run(*c):
    p=subprocess.run(['orca','linear',*c,'--json'],capture_output=True,text=True)
    try: j=json.loads(p.stdout)
    except Exception: j={}
    if p.returncode or j.get('ok') is False: sys.exit(f'FAILED {c}: {p.stdout[:400]} {p.stderr[:400]}')
    return j
if a.body!='-': run('comment','add',a.issue,'--body-file',a.body)
st={'done-verified':'Done','fixed':'Done','superseded':'Canceled'}.get(a.outcome)
if st: run('status','set',a.issue,'--to',st)
r=run('issue',a.issue); r=r.get('result',r)['issue']; s=r['state']['name'] if isinstance(r['state'],dict) else r['state']
line={'issue':a.issue,'outcome':a.outcome,'evidence':a.ev,'prs':a.pr,'note':a.note,'at':datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}
open('/Users/junkawasaki/github/workspaces/software-engineer/opus56-drain/ledger/security.jsonl','a').write(json.dumps(line,ensure_ascii=False)+'\n')
print(a.issue,s,a.outcome)
