import numpy as np, os
from PIL import Image, ImageDraw, ImageFont
import sys
SRC=sys.argv[1] if len(sys.argv)>1 else 'layers'
OUT=sys.argv[2] if len(sys.argv)>2 else 'v3'
W,H,M=1672,941,80
CW,CH=W+2*M,H+2*M
def load(n): return Image.open(f'{SRC}/{n}.png').convert('RGBA')
def place(im,s,tx,ty):
    a=np.asarray(im,dtype=np.float32)/255; a[...,:3]*=a[...,3:]          # premultiply
    chans=[Image.fromarray(a[...,i]) for i in range(4)]
    # output (x,y) in canvas -> source ((x-M-tx)/s, (y-M-ty)/s)
    data=(1/s,0,(-M-tx)/s,0,1/s,(-M-ty)/s)
    out=np.dstack([np.asarray(c.transform((CW,CH),Image.AFFINE,data,resample=Image.BICUBIC)) for c in chans])
    out=np.clip(out,0,1); al=out[...,3:]
    out[...,:3]=np.where(al>1e-3,out[...,:3]/np.maximum(al,1e-3),0); return np.clip(out,0,1)
def merge(*ls):
    c=np.zeros_like(ls[0])
    for l in ls:
        a=l[...,3:]; c[...,:3]=l[...,:3]*a+c[...,:3]*(1-a); c[...,3:]=a+c[...,3:]*(1-a)
    return c
def extend_down(l, thresh=0.99):  # mirror the last full rows into the empty strip at the bottom
    cov=(l[...,3]>thresh).mean(1); last=np.where(cov>0.5)[0].max() if (cov>0.5).any() else None
    full=np.where(l[...,3].max(1)>0.5)[0].max()
    return l, full
G=(1.28,-201,-245)                       # floor / parapet / far pillar / sky frame
floor=load('floor'); fa=np.asarray(floor).copy()
par=fa.copy(); par[466:,:,3]=0; flo=fa.copy(); flo[:456,:,3]=0      # parapet = rows above the floor line; floor keeps a 30px overlap
L={}
L['sky']=merge(place(load('sky'),*G),place(load('hills'),*G))
L['wall']=merge(place(Image.fromarray(par),*G),place(load('pillarL'),*G),place(load('torchR'),*G))
fl=place(Image.fromarray(flo),*G)
# floor ends ~18px below the view: fill the rest by mirroring the rows above it
ys=np.where(fl[...,3].mean(1)>0.98)[0]; last=ys.max()
for y in range(last+1,CH): fl[y]=fl[2*last-y]
L['floor']=fl
L['arch']=place(load('wall'),1.17,-204,-260)
L['pillarR']=place(load('pillarR'),1.29,-260,-224)
rk=place(load('rocks'),1.20,-256,-168)
col=rk[...,3]>0.5; lastrow=np.where(col.any(1))[0].max()
src=lastrow-4
for y in range(src+1,CH): rk[y]=rk[src]
L['rocks']=rk
order=['sky','wall','floor','arch','pillarR','rocks']
os.makedirs(OUT,exist_ok=True)
for k in order: Image.fromarray((L[k]*255+.5).astype(np.uint8)).save(f'{OUT}/{k}.png',optimize=True)
glow=place(load('floor_glow'),*G); Image.fromarray((glow*255+.5).astype(np.uint8)).save(f'{OUT}/floor_glow.png',optimize=True)
c=np.zeros((CH,CW,3),np.float32)
for k in order:
    a=L[k][...,3:]; c=L[k][...,:3]*a+c*(1-a)
    if k=='floor': c=np.clip(c+glow[...,:3]*glow[...,3:]*0.8,0,1)
full=Image.fromarray((c*255).astype(np.uint8)); full.save(f'{OUT}/_composite_full.png')
view=full.crop((M,M,M+W,M+H)); view.save(f'{OUT}/_composite.png')
# layer map in the old format: legend bar, tint, white outlines; view only
cols={'sky':(40,80,255),'wall':(255,190,0),'floor':(60,200,60),'arch':(220,60,220),'pillarR':(240,40,40),'rocks':(0,220,230)}
names={'sky':'sky+far','wall':'wall','floor':'floor','arch':'arch','pillarR':'R pillar','rocks':'rocks'}
top=np.full((CH,CW),-1)
for i,k in enumerate(order): top[L[k][...,3]>0.5]=i
top=top[M:M+H,M:M+W]; base=np.asarray(view,dtype=np.float32)/255
m=base*0.5
for i,k in enumerate(order): m[top==i]+=np.array(cols[k])/255*0.5
edge=np.zeros_like(top,bool); edge[1:]|=top[1:]!=top[:-1]; edge[:,1:]|=top[:,1:]!=top[:,:-1]
from scipy import ndimage as ndi; edge=ndi.binary_dilation(edge)
m[edge]=1
mp=Image.new('RGB',(W,H+50),'black'); mp.paste(Image.fromarray((np.clip(m,0,1)*255).astype(np.uint8)),(0,50))
f=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',22)
d=ImageDraw.Draw(mp)
for i,k in enumerate(order):
    x=10+i*270; d.rectangle([x,13,x+24,37],fill=cols[k]); d.text((x+34,12),names[k],fill='white',font=f)
mp.save('v3_layer_map.png')
