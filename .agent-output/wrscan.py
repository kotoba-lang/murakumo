import subprocess,sys,os,re,concurrent.futures as cf,json,shutil,glob
D='/tmp/wrscan';os.makedirs(D,exist_ok=True)
repos=[]
for o in ['cloud-itonami','network-awai','com-junkawasaki','kotoba-lang']:
    for l in open(f'/tmp/repos-{o}.tsv'):
        p=l.rstrip('\n').split('\t')
        if p[1].lower()=='public': repos.append(p[0] if '/' in p[0] else f'{o}/{p[0]}')
env=dict(os.environ,GIT_TERMINAL_PROMPT='0',GIT_LFS_SKIP_SMUDGE='1')
def g(d,*a,t=60): return subprocess.run(['git','-C',d,*a],capture_output=True,env=env,timeout=t)
def one(r):
    out=f'{D}/{r.replace("/","__")}.json'
    if os.path.exists(out): return
    d=out[:-5]+'.git'; shutil.rmtree(d,ignore_errors=True)
    try:
        c=subprocess.run(['git','clone','-q','--bare','--depth','1','--filter=blob:none',f'https://github.com/{r}.git',d],capture_output=True,env=env,timeout=90)
        if c.returncode: raise Exception(c.stderr.decode()[-120:])
        h=g(d,'rev-parse','HEAD')
        res={'repo':r,'files':{}}
        if h.returncode==0:
            fs=[x for x in g(d,'ls-tree','-r','--name-only','-z','HEAD').stdout.decode().split('\0') if re.search(r'(^|/)wrangler[^/]*\.(jsonc?|toml)$',x)]
            for f in fs: res['files'][f]=g(d,'show',f'HEAD:{f}').stdout.decode(errors='replace')
        else: res['empty']=True
        json.dump(res,open(out,'w'))
    except Exception as e:
        open(out[:-5]+'.err','w').write(str(e))
    finally: shutil.rmtree(d,ignore_errors=True)
todo=[r for r in repos if not os.path.exists(f'{D}/{r.replace("/","__")}.json')]
with cf.ThreadPoolExecutor(12) as ex: list(ex.map(one,todo))
print(len(repos),len(glob.glob(D+'/*.json')))
