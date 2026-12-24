"""ci.py REPO#N... : run each PR's CI jobs through the queueing client, publish statuses, merge when green. Meant for the background."""
import subprocess,sys,os
from concurrent.futures import ThreadPoolExecutor
O=os.path.dirname(os.path.abspath(__file__)); C=O+'/ciclient/android/desktop/pc-ab-device/osdk'
def one(a):
    f=f"{O}/ci-{a.split('/')[-1]}.log"
    r=subprocess.run(['node','awai-repo-ci.mts','run','--pr',a,'--execute','--publish'],cwd=C,stdin=subprocess.DEVNULL,stdout=open(f,'w'),stderr=subprocess.STDOUT)
    t=open(f).read()[-900:] if r.returncode else ''
    if r.returncode: print(a,'ci exit',r.returncode,t,flush=True); return
    m=subprocess.run([sys.executable,'-I',O+'/merge.py',a],text=True,capture_output=True)
    print(a,'ci exit',r.returncode,t,'\n',m.stdout,m.stderr[-300:],flush=True)
with ThreadPoolExecutor(4) as e: list(e.map(one,sys.argv[1:]))
