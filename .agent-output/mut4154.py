import os,re,shutil,subprocess
from concurrent.futures import ThreadPoolExecutor
R=os.getcwd();B=R+'/.agent-output/mut4154';S='src/murakumo/infer/resident.cljk'
M=[('no-expire','(<= ttl-ms (- now at))','false'),('expire-running','(when-let [at (:settled-at job)] (<= ttl-ms (- now at)))','(<= ttl-ms (- now (:settled-at job 0)))'),
('writes-disk','#(when-not (:memory? ledger) (persist! file @state))','#(persist! file @state)'),('keeps-hash','(when-not (:memory? ledger)\n                                         (.digest','(do\n                                         (.digest'),
('no-poi-check','(when-not (false? (:poi-receipts? config))\n        (throw','(when false\n        (throw'),('no-old-record-check','(when-let [left (seq (retained-records file))]','(when-let [left nil]'),('no-limit','(if memory? limit (:max-receipts config 100000))','(:max-receipts config 100000)')]
def one(m):
  n,a,b=m;d=f'{B}/{n}';os.makedirs(d);shutil.copytree(R+'/src',d+'/src')
  for x in('scripts','test','nbb.edn','node_modules'):
    if os.path.exists(f'{R}/{x}') and x!='test': os.symlink(f'{R}/{x}',f'{d}/{x}')
  os.makedirs(d+'/test');shutil.copy(R+'/test/resident_memory_ledger_test.mts',d+'/test')
  s=open(f'{d}/{S}').read();assert s.count(a)==1,(n,s.count(a));open(f'{d}/{S}','w').write(s.replace(a,b))
  p=subprocess.run(['nice','node','--test','test/resident_memory_ledger_test.mts'],cwd=d,env={**os.environ,'MURAKUMO_TEST_SOURCE':'1'},capture_output=True,text=True,timeout=110)
  return n,re.findall(r'^ℹ fail (\d+)',p.stdout,re.M)
shutil.rmtree(B,ignore_errors=True)
with ThreadPoolExecutor(3) as e:
  for r in e.map(one,M):print(r,flush=True)
shutil.rmtree(B)
