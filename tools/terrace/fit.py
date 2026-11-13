import numpy as np
from PIL import Image
W,H=1672,941; OLD='/home/claude/memory-mage/assets/layers/v2/'
def A(p): return (np.asarray(Image.open(p).convert('RGBA'))[...,3]>128).astype(np.float32)
pairs=[('arch','left'),('pillar','pillar'),('rocks','rocks'),('wall','wall')]
D=4
def warp(m,s,tx,ty):
    h,w=H//D,W//D; yy,xx=np.mgrid[0:h,0:w]*D
    sx=((xx-tx)/s).astype(int); sy=((yy-ty)/s).astype(int); ok=(sx>=0)&(sx<W)&(sy>=0)&(sy<H)
    o=np.zeros((h,w),np.float32); o[ok]=m[sy[ok],sx[ok]]; return o
def iou(a,b): return (a*b).sum()/max(1,np.maximum(a,b).sum())
for new,old in pairs:
    n=A(f'keyed/{new}_d.png'); o=A(OLD+old+'.png')
    if new=='wall': o[:, :470]=0; n=n.copy()        # old wall layer also holds hidden parts behind the arch
    o=o[::D,::D][:H//D,:W//D]; best=(0,)
    for s in np.arange(0.95,1.55,0.03):
        for tx in range(-500,80,16):
            for ty in range(-450,80,16):
                ws=warp(n,s,tx,ty)
                if new=='wall': ws[:, :470//D]=0
                v=iou(ws,o)
                if v>best[0]: best=(v,s,tx,ty)
    v,s,tx,ty=best
    for s2 in np.arange(s-0.03,s+0.031,0.01):
        for tx2 in range(tx-16,tx+17,4):
            for ty2 in range(ty-16,ty+17,4):
                ws=warp(n,s2,tx2,ty2)
                if new=='wall': ws[:, :470//D]=0
                v2=iou(ws,o)
                if v2>best[0]: best=(v2,s2,tx2,ty2)
    print(new,'iou=%.3f s=%.2f tx=%d ty=%d'%best, flush=True)
