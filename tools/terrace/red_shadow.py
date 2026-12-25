# Big soft shadow for the red mage: its silhouette laid on the floor toward the lower-left, blurred, fading at the far end.
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
spr=Image.open('assets/sprites/terrace/red_back.png').convert('RGBA'); A=np.asarray(spr)[...,3]>128
h,w=A.shape; px=7; W,H=1672,941; fx,fy=456,646
ang=np.deg2rad(17); dx,dy=-np.cos(ang),np.sin(ang); LEN=360
out=np.zeros((H,W),np.float32)
for yy,xx in zip(*np.nonzero(A)):
    t=(h-1-yy)/(h-1)                       # 0 at the feet, 1 at the hat tip
    side=(xx-(w-1)/2)*px
    gx=fx+dx*LEN*t+side; gy=fy+dy*LEN*t+side*0.12
    x0,x1=int(gx-px),int(gx+px); y0,y1=int(gy-px*0.8),int(gy+px*0.8)
    x0,x1,y0,y1=max(0,x0),min(W,x1),max(0,y0),min(H,y1)
    if x1>x0 and y1>y0: out[y0:y1,x0:x1]=1
out=ndi.gaussian_filter(out,16); out/=out.max()
Y,X=np.mgrid[0:H,0:W].astype(np.float32)
t=np.clip(((X-fx)*dx+(Y-fy)*dy)/LEN,0,1)
fade=np.where(t<0.66,1.0,np.clip(1-(t-0.66)/0.34,0,1))
shadow=np.clip(out*1.4,0,1)*0.58*fade
contact=0.8*np.exp(-(((X-fx)/100)**2+((Y-fy+2)/15)**2)*1.6)
a=np.maximum(shadow,contact)
img=np.zeros((H,W,4),np.uint8); img[...,3]=(np.clip(a,0,1)*255).astype(np.uint8)
Image.fromarray(img).save('assets/layers/terrace/red_shadow.png',optimize=True)
ys,xs=np.nonzero(a>0.05); print('shadow box',xs.min(),xs.max(),ys.min(),ys.max())
