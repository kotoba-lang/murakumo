"""ship.py DIR REPO TITLE BODYFILE : commit all, push, open PR (or update). Prints the PR number."""
import subprocess,sys
d,repo,title,body=sys.argv[1:5]
def r(*c,**k): return subprocess.run(c,cwd=d,text=True,capture_output=True,stdin=subprocess.DEVNULL,**k)
def ck(p):
    if p.returncode: sys.exit(p.stdout[-800:]+p.stderr[-1500:])
    return p.stdout.strip()
br=ck(r('git','branch','--show-current')); assert br.startswith('claude/'),br
if ck(r('git','status','--porcelain')):
    ck(r('git','add','-A')); print(ck(r('git','diff','--cached','--stat')))
    ck(r('git','commit','-q','-m',title+'\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>'))
ck(r('git','push','-q','-u','origin',br))
b=open(body).read().rstrip()+'\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n'
n=ck(r('gh','pr','list','--repo',repo,'--head',br,'--state','open','--json','number','-q','.[].number'))
if n: ck(r('gh','pr','edit',n,'--repo',repo,'--title',title,'--body',b))
else: n=ck(r('gh','pr','create','--repo',repo,'--head',br,'--base','main','--title',title,'--body',b)).split('/')[-1]
print('PR',repo+'#'+n,ck(r('git','rev-parse','HEAD')))
