# Large-scale light/dark contrast vs small-scale texture variation, ours vs the reference (background only)
import numpy as np, sys
from PIL import Image
from scipy import ndimage as ndi
def stats(img):
    a=np.asarray(img.convert('L').resize((832,465)),dtype=np.float32)/255
    m=np.ones(a.shape,bool); h,w=a.shape
    for x0,y0,x1,y1 in [(0,0,1,.13),(.16,.25,.38,.72),(.71,.22,.83,.46),(.94,.7,1,.82)]: m[int(y0*h):int(y1*h),int(x0*w):int(x1*w)]=False
    big=ndi.gaussian_filter(a,12); fine=a-ndi.gaussian_filter(a,2)
    return dict(mean=a[m].mean(), large=big[m].std(), texture=np.abs(fine)[m].mean())
ref=Image.open('/mnt/user-data/attachments/61e5cfbb-dfb9-5f52-bc9c-9068d4d1a472/2d6788e4-image.png').crop((4,4,828,465))
for n,im in [('ref',ref)]+[(p,Image.open(p)) for p in sys.argv[1:]]:
    s=stats(im); print('%-40s mean %.3f  large-contrast %.3f  texture %.4f'%(n,s['mean'],s['large'],s['texture']))
