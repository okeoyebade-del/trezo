import os,re,sys
W=sys.argv[1]; vtt=sys.argv[2]
def load(p):
    r=[];f=None
    for l in open(p):
        if l.startswith("file"): f=re.findall(r"'(.*)'",l)[0]
        elif l.startswith("duration"): r.append([f,float(l.split()[1])])
    return r
for n in("v","c"):
    if not os.path.exists(f"{W}/{n}.orig.txt"): os.rename(f"{W}/{n}.txt",f"{W}/{n}.orig.txt")
v,c=load(W+"/v.orig.txt"),load(W+"/c.orig.txt")
# dead time: runs of near-empty (blank) frames, and one picture held for very long
size=lambda f: os.path.getsize(f)
t=0; m=[]; blank=0; saved={"blank":0,"hold":0}; i=0
def same(a,b): return abs(size(a)-size(b))<60
out=[]
run=0
for k,(f,d) in enumerate(v):
    s=size(f); nd=d
    if s<40000:                       # an empty page, still loading
        left=max(0,0.35-blank); nd=min(d,left); blank+=d; saved["blank"]+=d-nd
    else: blank=0
    run = run+d if k and same(v[k-1][0],f) else d
    if run>7.5 and nd>0:              # the same still picture for over 7.5 s
        over=min(nd,run-7.5); nd-=over; saved["hold"]+=over
    out.append((f,nd)); m.append((t,t+d,nd)); t+=d
def remap(x):
    n=0
    for a,b,nd in m:
        if x>=b: n+=nd
        else: return n+(x-a)*(nd/(b-a) if b>a else 0) if x>a else n
    return n
T=0; starts=[]
for f,d in c: starts.append(T); T+=d
ns=[remap(x) for x in starts]; total=sum(d for _,d in out)
open(W+"/v.txt","w").write("ffconcat version 1.0\n"+"".join(f"file '{f}'\nduration {d:.4f}\n" for f,d in out if d>0))
open(W+"/c.txt","w").write("ffconcat version 1.0\n"+"".join(f"file '{f}'\nduration {max(.05,(ns[i+1] if i+1<len(ns) else total)-ns[i]):.4f}\n" for i,(f,_) in enumerate(c)))
L=open(vtt).read().split("\n\n")[1:]; texts=[x.strip().split("\n",1)[1] for x in L if "-->" in x]
ts=lambda s:f"{int(s//3600):02}:{int(s%3600//60):02}:{s%60:06.3f}"
open(vtt,"w").write("WEBVTT\n\n"+"\n".join(f"{ts(ns[i])} --> {ts(ns[i+1] if i+1<len(ns) else total)}\n{x}\n" for i,x in enumerate(texts)))
print("before",round(t,1),"after",round(total,1),"trimmed",{k:round(x,1) for k,x in saved.items()})
