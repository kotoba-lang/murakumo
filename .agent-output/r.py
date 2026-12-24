import subprocess,sys,json
from concurrent.futures import ThreadPoolExecutor as T
def f(r):
    p=subprocess.run(['gh','api','repos/'+r],capture_output=True,text=True)
    if p.returncode: return r+' MISSING'
    d=json.loads(p.stdout)
    q=subprocess.run(['gh','pr','list','--repo',r,'--state','open','--json','number,title','--limit','8'],capture_output=True,text=True)
    prs=[(x['number'],x['title'][:60]) for x in json.loads(q.stdout or '[]')]
    import os
    loc='L' if os.path.isdir('/Users/junkawasaki/github/'+d['full_name']) else '-'
    return f"{d['full_name']} {d['visibility'][:3]} arch={d['archived']} {d['default_branch']} {d['pushed_at'][:10]} {d['size']//1024}MB {loc} {prs}"
with T(6) as e:
    for x in e.map(f,open(sys.argv[1]).read().split()): print(x)
