import json,glob,re,collections
RULES={'private-key':r'-----BEGIN [A-Z ]*PRIVATE KEY','github':r'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})','llm':r'\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{32,}','aws':r'\b(?:AKIA|ASIA)[0-9A-Z]{16}\b','linear':r'\blin_(?:api|oauth)_[A-Za-z0-9]{20,}','slack':r'\bxox[abprs]-[0-9A-Za-z-]{20,}','mapillary':r'MLY\|[0-9]+\|','google':r'\bAIza[0-9A-Za-z_-]{30,}','stripe':r'\b[rsp]k_(?:live|test)_[0-9A-Za-z]{16,}','jwt':r'\beyJ[\w-]{10,}\.[\w-]{10,}\.','hf':r'\bhf_[A-Za-z0-9]{30,}'}
NAME=re.compile(r'(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE|CREDENTIAL|ACCESS_KEY|SEED|DSN|WEBHOOK|MNEMONIC|AUTH)',re.I)
rep=f=0;hits=[];names=collections.Counter()
for p in glob.glob('/tmp/wrscan/*.json'):
    d=json.load(open(p));rep+=bool(d['files'])
    for fn,t in d['files'].items():
        f+=1
        for n,l in enumerate(t.splitlines(),1):
            for k,r in RULES.items():
                if re.search(r,l): hits.append((d['repo'],fn,n,k,''))
            m=re.search(r'["\']?([A-Za-z_][\w-]*)["\']?\s*[:=]\s*["\']([^"\']{8,})["\']',l)
            if m and NAME.search(m[1]) or (m and re.fullmatch(r'[A-Fa-f0-9]{32,}|[A-Za-z0-9+/_=-]{40,}',m[2]) and m[1] not in('compatibility_date',)):
                v=m[2]; cls='hex' if re.fullmatch('[0-9a-fA-F]+',v) else 'url' if '://' in v else 'word' if re.fullmatch(r'[A-Za-z_ .:/-]+',v) else 'mixed'
                hits.append((d['repo'],fn,n,'name:'+m[1],f'{cls} len{len(v)}'))
print('repos',len(glob.glob('/tmp/wrscan/*.json')),'with wrangler',rep,'files',f)
c=collections.defaultdict(list)
for h in hits: c[(h[3],h[4])].append(h[0].split('/')[1]+':'+h[1]+':'+str(h[2]))
for k,v in sorted(c.items(),key=lambda x:-len(x[1])): print(k,len(v),v[:2])
