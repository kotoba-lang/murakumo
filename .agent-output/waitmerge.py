import subprocess,sys,time,os
O=os.path.dirname(os.path.abspath(__file__)); left=sys.argv[1:]; t=time.time()
while left and time.time()-t<5400:
    for a in left[:]:
        r=subprocess.run([sys.executable,'-I',O+'/merge.py',a],text=True,capture_output=True).stdout
        if 'MERGED' in r or 'FAIL' in r.upper(): print(r[-600:],flush=True); left.remove(a)
    if left: time.sleep(180)
print('left',left)
