"""merge.py REPO#N : squash-merge only when every published status/check on the head is success and there is at least one."""
import json,subprocess,sys
for a in sys.argv[1:]:
    repo,n=a.split('#')
    v=json.loads(subprocess.check_output(['gh','pr','view',n,'--repo',repo,'--json','state,mergeStateStatus,headRefOid,statusCheckRollup,reviewDecision,reviews,comments'],text=True))
    cs={(c.get('name') or c.get('context')):(c.get('conclusion') or c.get('state') or c.get('status')) for c in v['statusCheckRollup']}
    print(a,v['state'],v['mergeStateStatus'],cs,'reviews',len(v['reviews']),'comments',len(v['comments']))
    if v['state']=='OPEN' and cs and all(x in('SUCCESS','SKIPPED','NEUTRAL') for x in cs.values()) and 'SUCCESS' in cs.values() and v['reviewDecision'] not in('CHANGES_REQUESTED','REVIEW_REQUIRED'):
        p=subprocess.run(['gh','pr','merge',n,'--repo',repo,'--squash','--match-head-commit',v['headRefOid']],stdin=subprocess.DEVNULL,text=True,capture_output=True)
        o=json.loads(subprocess.check_output(['gh','pr','view',n,'--repo',repo,'--json','state,mergeCommit'],text=True)); print('  ->',o['state'],(o['mergeCommit'] or {}).get('oid'),p.stderr[-300:])
