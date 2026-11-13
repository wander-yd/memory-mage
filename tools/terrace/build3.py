import numpy as np, os
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as ndi
W,H,M=1672,941,80; CW,CH=W+2*M,H+2*M
def load(n): return Image.open(f'keyed/{n}.png').convert('RGBA')
def place(im,s,tx,ty):
    a=np.asarray(im,dtype=np.float32)/255; a[...,:3]*=a[...,3:]
    data=(1/s,0,(-M-tx)/s,0,1/s,(-M-ty)/s)
    out=np.dstack([np.asarray(Image.fromarray(a[...,i]).transform((CW,CH),Image.AFFINE,data,resample=Image.BILINEAR)) for i in range(4)])
    out=np.clip(out,0,1); al=out[...,3:]; out[...,:3]=np.where(al>1e-3,out[...,:3]/np.maximum(al,1e-3),0); return np.clip(out,0,1)
def lightmap(dark,lit,sig=6):
    d=np.asarray(dark,dtype=np.float32)/255; l=np.asarray(lit,dtype=np.float32)/255
    m=((d[...,3]>0.5)&(l[...,3]>0.5)).astype(np.float32)
    bm=ndi.gaussian_filter(m,sig)[...,None]+1e-4
    bd=np.stack([ndi.gaussian_filter(d[...,i]*m,sig) for i in range(3)],-1)/bm
    bl=np.stack([ndi.gaussian_filter(l[...,i]*m,sig) for i in range(3)],-1)/bm
    gain=np.clip(bl/np.maximum(bd,0.015),1,6)
    gain=np.where(bm>0.3,gain,1)
    add=np.clip(d[...,:3]*(gain-1),0,1)*d[...,3:]
    return Image.fromarray((np.dstack([add,d[...,3:]])*255+.5).astype(np.uint8))
T={'sky':(1.17,-139,-179),'wall':(1.17,-139,-179),'floor':(1.17,-139,-179),'arch':(1.47,-320,-326),'pillar':(1.09,44,-230),'rocks':(1.21,-264,-170)}
os.makedirs('v5',exist_ok=True)
from skimage import color as skc
def tone_match(src,ref,rows_s,rows_r):
    s=np.asarray(src,dtype=np.float32)/255; r=np.asarray(ref,dtype=np.float32)/255
    ms=np.zeros(s.shape[:2],bool); ms[rows_s[0]:rows_s[1]]=True; ms&=s[...,3]>0.5
    mr=np.zeros(r.shape[:2],bool); mr[rows_r[0]:rows_r[1]]=True; mr&=r[...,3]>0.5
    ls=skc.rgb2lab(s[...,:3]); lr=skc.rgb2lab(r[...,:3])
    out=ls.copy()
    for c in range(3):
        a,bb=ls[...,c][ms],lr[...,c][mr]; k=np.clip(bb.std()/max(a.std(),1e-3),0.8,1.25)
        out[...,c]=(ls[...,c]-a.mean())*k+bb.mean()
    s2=s.copy(); s2[...,:3]=np.clip(skc.lab2rgb(out),0,1)
    print('floor tone: Lab mean',np.round([ls[...,c][ms].mean() for c in range(3)],1),'->',np.round([lr[...,c][mr].mean() for c in range(3)],1))
    return Image.fromarray((s2*255+.5).astype(np.uint8))
L={}; LA={}
L['sky']=place(load('sky'),*T['sky'])
for k in ['wall','floor','arch','pillar','rocks']:
    L[k]=place(tone_match(load('floor_d'),load('wall_d'),(450,560),(400,446)) if k=='floor' else load(f'{k}_d'),*T[k])
    LA[k]=place(lightmap(load(f'{k}_d'),load(f'{k}_l')),*T[k])
# floor reflections: move the left streak under the (rescaled) arch brazier
fx=LA['floor']; sh=119
moved=np.zeros_like(fx); moved[:, :-sh]=fx[:, sh:]
x=np.arange(CW); w=np.clip((560+M-x)/260,0,1)[None,:,None]      # 1 on the left, fades out by x≈560
LA['floor']=moved*w+fx*(1-w)
# floor ends a little below the view: mirror rows downward
for D in (L['floor'],LA['floor']):
    last=np.where(L['floor'][...,3].mean(1)>0.98)[0].max()
    for y in range(last+1,CH): D[y]=D[2*last-y]
rk=L['rocks']; last=np.where((rk[...,3]>0.5).any(1))[0].max()-4
for D in (L['rocks'],LA['rocks']):
    for y in range(last+1,CH): D[y]=D[last]
order=['sky','wall','floor','arch','pillar','rocks']
def composite():
    c=np.zeros((CH,CW,3),np.float32)
    for k in order:
        a=L[k][...,3:]; c=L[k][...,:3]*a+c*(1-a)
        if k in LA: c=np.clip(c+LA[k][...,:3]*LA[k][...,3:],0,1)
    return c[M:M+H,M:M+W]
def bgmask(h,w):   # leave out HUD, mages and the side button when measuring
    m=np.ones((h,w),bool)
    for x0,y0,x1,y1 in [(0,0,1,.13),(.16,.25,.38,.72),(.71,.22,.83,.46),(.94,.7,1,.82)]: m[int(y0*h):int(y1*h),int(x0*w):int(x1*w)]=False
    return m
ref=np.asarray(Image.open('/mnt/user-data/attachments/61e5cfbb-dfb9-5f52-bc9c-9068d4d1a472/2d6788e4-image.png').convert('RGB'),dtype=np.float32)[4:-4,4:-4]/255
cur=composite(); small=np.asarray(Image.fromarray((cur*255).astype(np.uint8)).resize((ref.shape[1],ref.shape[0]),Image.LANCZOS),dtype=np.float32)/255
mk=bgmask(*ref.shape[:2]); lr=skc.rgb2lab(ref)[mk]; lc=skc.rgb2lab(small)[mk]
mR,sR,mC,sC=lr.mean(0),lr.std(0),lc.mean(0),lc.std(0)
K=np.clip(sR/np.maximum(sC,1e-3),0.6,1.3); K[0]*=0.9                       # a bit less background contrast so the mages stand out
print('grade Lab mean',np.round(mC,1),'->',np.round(mR,1),'contrast x',np.round(K,2))
def grade(rgb):
    lab=skc.rgb2lab(rgb); lab=(lab-mC)*K+mR
    lab[...,1:]=(lab[...,1:]-mR[1:])*0.8+mR[1:]                    # a little less saturated, like the reference
    lab[...,0]*=0.94
    return np.clip(skc.lab2rgb(lab),0,1)
for k in order: L[k][...,:3]=grade(L[k][...,:3])
for k in LA: LA[k][...,:3]*=K[0]                                  # keep firelight warm, scale with the new contrast
# look of the reference: flatter texture, darker/softer foreground, soft light falloff, moon halo
def ablur(x,s):
    return np.stack([ndi.gaussian_filter(x[...,i],s) for i in range(x.shape[-1])],-1) if s>0 else x
LOOK={'sky':(1.0,1.0,0),'wall':(0.97,1.0,0),'floor':(1.0,1.0,0),'arch':(0.96,1.0,0),'pillar':(0.9,1.0,0),'rocks':(0.7,1.0,0)}
for k,(bright,detail,soft) in LOOK.items():
    a=L[k]; pm=a[...,:3]*a[...,3:]
    bigA=ndi.gaussian_filter(a[...,3],10)[...,None]+1e-4; base=ablur(pm,10)/bigA
    rgb=np.where(a[...,3:]>0.01,(base+(a[...,:3]-base)*detail)*bright,0)
    pm=np.dstack([np.clip(rgb,0,1)*a[...,3:],a[...,3:]]); pm=ablur(pm,soft)
    al=pm[...,3:]; L[k]=np.dstack([np.where(al>1e-3,pm[...,:3]/np.maximum(al,1e-3),0),al]).astype(np.float32)
    if k in LA: LA[k][...,:3]=ablur(LA[k][...,:3]*bright,(8 if k!='floor' else 6))
LA['floor'][...,:3]=np.stack([ndi.gaussian_filter(LA['floor'][...,i],(10,5)) for i in range(3)],-1)
sk=L['sky'][...,:3]; lum=sk.mean(-1); halo=ablur(sk*(lum>0.7)[...,None],22)*1.2
L['sky'][...,:3]=np.clip(sk+halo*np.array([0.75,0.85,1.0]),0,1)
for k in order:
    Image.fromarray((L[k]*255+.5).astype(np.uint8)).save(f'v5/{k}.png',optimize=True)
    if k in LA:
        rgb=LA[k][...,:3]*LA[k][...,3:]          # additive light: black where nothing is added
        Image.fromarray((rgb*255+.5).astype(np.uint8)).save(f'v5/{k}_light.jpg',quality=90)
def comp(light):
    c=np.zeros((CH,CW,3),np.float32)
    for k in order:
        a=L[k][...,3:]; c=L[k][...,:3]*a+c*(1-a)
        if light and k in LA: c=np.clip(c+LA[k][...,:3]*LA[k][...,3:],0,1)
    return Image.fromarray((c*255).astype(np.uint8)).crop((M,M,M+W,M+H))
comp(False).save('v5/_dark.png'); comp(True).save('v5/_lit.png')
# layer map in the old format
cols={'sky':(40,80,255),'wall':(255,190,0),'floor':(60,200,60),'arch':(220,60,220),'pillar':(240,40,40),'rocks':(0,220,230)}
names={'sky':'sky+far','wall':'wall','floor':'floor','arch':'arch','pillar':'R pillar','rocks':'rocks'}
top=np.full((CH,CW),-1)
for i,k in enumerate(order): top[L[k][...,3]>0.5]=i
top=top[M:M+H,M:M+W]; base=np.asarray(Image.open('v5/_lit.png'),dtype=np.float32)/255; m=base*0.5
for i,k in enumerate(order): m[top==i]+=np.array(cols[k])/255*0.5
e=np.zeros_like(top,bool); e[1:]|=top[1:]!=top[:-1]; e[:,1:]|=top[:,1:]!=top[:,:-1]; m[ndi.binary_dilation(e)]=1
mp=Image.new('RGB',(W,H+50),'black'); mp.paste(Image.fromarray((np.clip(m,0,1)*255).astype(np.uint8)),(0,50))
f=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',22); d=ImageDraw.Draw(mp)
for i,k in enumerate(order): x=10+i*270; d.rectangle([x,13,x+24,37],fill=cols[k]); d.text((x+34,12),names[k],fill='white',font=f)
mp.save('v5_layer_map.png')
