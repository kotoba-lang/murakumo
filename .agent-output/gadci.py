"""gadci.py REPO_DIR REF [subdir=osdk] [cmd]  - run the awai-ci job in the CI image on gad, from git archive, no credentials."""
import subprocess,sys,os,shlex
repo,ref=sys.argv[1:3]; sub=sys.argv[3] if len(sys.argv)>3 else 'osdk'
cmd=sys.argv[4] if len(sys.argv)>4 else 'pnpm install --frozen-lockfile --ignore-workspace && pnpm run check'
sha=subprocess.check_output(['git','-C',repo,'rev-parse',ref],text=True).strip()
d=f"/tmp/sec-{os.path.basename(repo.rstrip('/'))}-{sha[:8]}"
a=subprocess.Popen(['git','-C',repo,'archive',sha],stdout=subprocess.PIPE)
subprocess.run(['ssh','gad',f'mkdir -p {d} && tar x -C {d}'],stdin=a.stdout,check=True)
inner=f'cd /w/{sub} && ({cmd}); r=$?; chown -R $(stat -c %u:%g /w) /w; exit $r'
r=subprocess.run(['ssh','gad',f'docker run --rm --memory 4g --cpus 4 -v {d}:/w {os.environ.get("IMG","awai-ci-node24:20261216")} sh -c {shlex.quote(inner)}; r=$?; rm -rf {d}; exit $r'],text=True,capture_output=True)
print(r.stdout[-int(os.environ.get("TAIL","1500")):],r.stderr[-600:]); print('sha',sha,'exit',r.returncode)
