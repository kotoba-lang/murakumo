import sys,json,subprocess
for a in sys.argv[1:]:
    r,n=a.split('#')
    o=subprocess.run(['gh','pr','view',n,'--repo',r,'--json','state,mergeable,mergeStateStatus,headRefOid,statusCheckRollup,reviews,comments'],capture_output=True,text=True)
    if o.returncode: print(a,o.stderr);continue
    j=json.loads(o.stdout);print('==',a,j['state'],j['mergeable'],j['mergeStateStatus'],j['headRefOid'][:8],'reviews',len(j['reviews']),'comments',len(j['comments']))
    for c in j['statusCheckRollup']: print('  ',c.get('name') or c.get('context'),c.get('conclusion') or c.get('state') or c.get('status'))
