import numpy as np, os
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as ndi
W,H,M=1672,941,80; CW,CH=W+2*M,H+2*M
def load(n): return Image.open(f'keyed/{n}.png').convert('RGBA')
def place(im,s,tx,ty):
    a=np.asarray(im,dtype=np.float32)/255; a[...,:3]*=a[...,3:]
    data=(1/s,0,(-M-tx)/s,0,1/s,(-M-ty)/s)
    out=np.dstack([np.asarray(Image.fromarray(a[...,i]).transform((CW,CH),Image.AFFINE,data,resample=Image.BICUBIC)) for i in range(4)])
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
L={}; LA={}
L['sky']=place(load('sky'),*T['sky'])
for k in ['wall','floor','arch','pillar','rocks']:
    L[k]=place(load(f'{k}_d'),*T[k])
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
