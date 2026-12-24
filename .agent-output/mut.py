import os,shutil,subprocess,concurrent.futures as F
R=os.path.expanduser('~/github/wt/model-training/opus56-security');M=R+'/.agent-output/mut'
A='rollout-agent.mts';O='rollout-ops.mts'
muts=[(A,'busy !== false) return','false) return'),(A,'for (const name of names) fs.renameSync','for (const name of []) fs.renameSync'),
(A,'rolledBack: await back()','rolledBack: true'),(A,'if (service.releaseSha256 !== request.releaseSha256 || service.configSha256 !== request.configSha256)','if (false)'),
(A,'if (!fs.existsSync(to)) fs.renameSync','if (false) fs.renameSync'),(A,'if (drained) fs.rmSync','if (false) fs.rmSync'),(A,'if (drained) fs.writeFileSync','if (false) fs.writeFileSync'),
(O,'set["topology-trust-mode"] = "legacy-single-key"','set["x"] = 1'),(O,'if (receiptDigest(rest) !== digest)','if (false)'),(O,'age <= MAX_AGE_MS','true'),(O,'receipt.releaseSha256 !== release.sha256','false'),
(O,'if (result.ok !== true && result.changed !== false) return rows;',''),(O,'receipt.decision !== "allow" || receipt.from === null) throw','false) throw')]
def go(i):
    f,a,b=muts[i];d=f'{M}/{i}';os.makedirs(d+'/osdk',exist_ok=True)
    if not os.path.islink(d+'/release'): os.symlink(R+'/release',d+'/release')
    for n in (A,O,'rollout.json','rollout.test.mts'): shutil.copy(f'{R}/osdk/{n}',d+'/osdk/')
    s=open(f'{d}/osdk/{f}').read();assert s.count(a)==1,(a,s.count(a));open(f'{d}/osdk/{f}','w').write(s.replace(a,b).replace('throw new Error(`the receipt does','throw new Error(`the receipt does'))
    r=subprocess.run(['nice','node','--test','rollout.test.mts'],cwd=d+'/osdk',capture_output=True,text=True)
    return i,a[:60],'CAUGHT' if r.returncode else 'SURVIVED'
with F.ThreadPoolExecutor(4) as e:
    for r in e.map(go,range(len(muts))): print(*r,flush=True)
shutil.rmtree(M)
