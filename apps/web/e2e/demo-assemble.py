import os,re,sys,subprocess,shutil
W,OUT=sys.argv[1],sys.argv[2]; FPS=30
def load(p):
    r=[];f=None
    for l in open(p):
        if l.startswith("file"): f=re.findall(r"'(.*)'",l)[0]
        elif l.startswith("duration"): r.append((f,float(l.split()[1])))
    return r
v,c=load(W+"/v.txt"),load(W+"/c.txt"); tv,tc=sum(d for _,d in v),sum(d for _,d in c); print("frames",len(v),"video s",round(tv,1),"captions s",round(tc,1))
def link(items,ext):
    d=f"{W}/seq_{ext}"; shutil.rmtree(d,ignore_errors=True); os.makedirs(d); n=int(tv*FPS); t=0;k=0;end=items[0][1]
    for i in range(n):
        while i/FPS>=end and k<len(items)-1: k+=1; end+=items[k][1]
        os.symlink(items[k][0],f"{d}/{i:06d}.{ext}")
    return d,n
a,n=link(v,"jpg"); b,_=link(c,"png")
subprocess.run(["ffmpeg","-y","-loglevel","error","-framerate",str(FPS),"-i",a+"/%06d.jpg","-framerate",str(FPS),"-i",b+"/%06d.png","-filter_complex","[0:v]scale=1920:1000:force_original_aspect_ratio=decrease,pad=1920:1000:(ow-iw)/2:(oh-ih)/2:color=0x0b0c0e,setsar=1[a];[1:v]scale=1920:80,setsar=1[b];[a][b]vstack=inputs=2,format=yuv420p[o]","-map","[o]","-c:v","libx264","-preset","medium","-crf","21","-movflags","+faststart",OUT],check=True)
