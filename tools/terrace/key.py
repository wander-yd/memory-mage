import numpy as np, os
from PIL import Image
from scipy import ndimage as ndi
W,H=1672,941
os.makedirs('keyed',exist_ok=True)
def load(n):
    im=Image.open(f'src/{n}.png').convert('RGBA')
    if im.size!=(W,H): im=im.resize((W,H),Image.LANCZOS)
    return np.asarray(im,dtype=np.float32)/255
def flood_key(a,bg,th,soft):
    rgb=a[...,:3]; d=np.abs(rgb-bg).max(-1); near=d<th
    lab,_=ndi.label(near); edge=set(np.unique(np.r_[lab[0],lab[-1],lab[:,0],lab[:,-1]]))-{0}
    isbg=np.isin(lab,list(edge))
    # drop small stray islands of object pixels floating in the background
    lab2,n=ndi.label(~isbg); sz=ndi.sum(np.ones_like(d),lab2,range(1,n+1)); isbg|=np.isin(lab2,np.where(sz<300)[0]+1)
    dist=ndi.distance_transform_edt(~isbg)
    al=np.where(isbg,0,np.where(dist<=2,np.clip((d-th)/soft,0,1),1))
    a3=al[...,None]; rgb2=np.where(a3>0.02,(rgb-bg*(1-a3))/np.maximum(a3,0.02),0)
    return np.dstack([np.clip(rgb2,0,1),al])
def horizon_key(a):
    rgb=a[...,:3]*255; sky=np.median(rgb[:200].reshape(-1,3),0); d=np.abs(rgb-sky).sum(-1)
    hz=np.array([np.argmax(np.convolve(d[:,x]>40,np.ones(4),'same')>=4) for x in range(W)]).astype(float)
    x=np.arange(W); keep=np.ones(W,bool)
    for _ in range(5):
        p=np.polyfit(x[keep],hz[keep],1); keep=np.abs(hz-np.polyval(p,x))<1.5
    line=np.polyval(p,x); yy=np.arange(H)[:,None]; al=np.clip(yy+1-line[None,:],0,1)
    s=sky/255; a3=al[...,None]; out=np.where((a3>0.05)&(a3<1),(a[...,:3]-s*(1-a3))/np.maximum(a3,0.05),a[...,:3])
    print('  horizon', p); return np.dstack([np.clip(out,0,1),al])
def clean_edge(a):
    solid=a[...,3]>0.5
    inner=ndi.binary_erosion(solid,iterations=3)
    if not inner.any(): return a
    keep=ndi.binary_erosion(solid,iterations=1)                       # drop the outermost ring
    dist=ndi.distance_transform_edt(~keep)
    al=np.clip(1-dist,0,1)*solid                                      # 1px soft edge just outside the kept area
    _,(iy,ix)=ndi.distance_transform_edt(~inner,return_indices=True)
    rgb=a[...,:3].copy(); edge=~inner
    rgb[edge]=a[iy[edge],ix[edge],:3]                                 # edge pixels borrow colour from 3px inside
    near=ndi.distance_transform_edt(~inner)<=3
    out=a.copy(); out[...,:3]=np.where(near[...,None]&edge[...,None],rgb,a[...,:3]); out[...,3]=np.maximum(keep,al)*solid
    return out
def save(n,a):
    if not n.startswith(('sky','floor')): a=clean_edge(a)
    Image.fromarray((a*255+.5).astype(np.uint8)).save(f'keyed/{n}.png')
save('sky',load('sky'))
for v in 'dl':
    print('floor',v); save(f'floor_{v}',horizon_key(load(f'floor_{v}')))
    save(f'wall_{v}',flood_key(load(f'wall_{v}'),np.array([1,1,1.]),0.08,0.12))
    save(f'arch_{v}',flood_key(load(f'arch_{v}'),np.array([0,0,0.]),0.045,0.08))
    for k in ['pillar','rocks']:
        a=load(f'{k}_{v}'); a[...,3]=np.where(a[...,3]<0.08,0,a[...,3]); save(f'{k}_{v}',a)
# contact sheet on magenta
tiles=[]
for n in ['sky','floor_d','floor_l','wall_d','wall_l','arch_d','arch_l','pillar_d','pillar_l','rocks_d','rocks_l']:
    im=Image.open(f'keyed/{n}.png'); bg=Image.new('RGBA',im.size,(255,0,255,255)); bg.alpha_composite(im); t=bg.convert('RGB'); t.thumbnail((418,236)); tiles.append(t)
s=Image.new('RGB',(418*4,236*3))
for i,t in enumerate(tiles): s.paste(t,((i%4)*418,(i//4)*236))
s.save('keyed_sheet.png')
