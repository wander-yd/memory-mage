# Match each layer's local brightness/colour to the full scene image (one consistent light), keeping the layer's own detail.
import numpy as np, os
from PIL import Image
from scipy import ndimage as ndi
W,H=1672,941
master=np.asarray(Image.open('src/63529a01.png').convert('RGB').resize((W,H),Image.LANCZOS),dtype=np.float32)/255
os.makedirs('layers_cc',exist_ok=True)
def blur(x,s): return ndi.gaussian_filter(x,(s,s,0) if x.ndim==3 else s)
for name,sig in [('sky',0),('hills',0),('floor',40),('pillarL',30),('torchR',0),('wall',40),('pillarR',30),('rocks',40),('floor_glow',0)]:
    im=Image.open(f'layers/{name}.png').convert('RGBA'); a=np.asarray(im,dtype=np.float32)/255
    if sig==0: im.save(f'layers_cc/{name}.png'); continue
    m=ndi.binary_erosion(a[...,3]>0.5,iterations=2).astype(np.float32)
    rgb=a[...,:3]; mb=blur(m,sig)[...,None]+1e-4
    Mb=blur(master*m[...,None],sig)/mb; Lb=blur(rgb*m[...,None],sig)/mb
    lum=lambda x: (x*[0.3,0.59,0.11]).sum(-1,keepdims=True)
    gL=np.clip(lum(Mb)/np.maximum(lum(Lb),0.02),0.35,3.0)        # local brightness
    gRaw=np.clip(Mb/np.maximum(Lb,0.02),0.35,3.0)                 # local colour+brightness
    gain=np.clip(gRaw,gL*0.8,gL*1.35)                             # allow warm/cool shifts, no strong tints
    out=a.copy(); out[...,:3]=np.clip(rgb*gain,0,1)
    Image.fromarray((out*255+.5).astype(np.uint8)).save(f'layers_cc/{name}.png')
    c=rgb[m>0]; d=out[...,:3][m>0]; print(name,'before',np.round(c.mean(0),2),'after',np.round(d.mean(0),2))
