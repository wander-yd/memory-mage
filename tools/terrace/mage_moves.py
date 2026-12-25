"""Builds the mages' pictures from the drawings in mages.py. Needs numpy and Pillow. Run: python3 tools/terrace/mage_moves.py
assets/sprites/terrace/moves_*.png: every move, rows are the clips in ORDER, one frame per column.
assets/sprites/terrace/still_*.png: one cell of the same size, standing still. red_back.png: the red mage alone, for red_shadow.py.
assets/ui/book/mage-*.png: everyone on the menu pages (4 screen pixels a pixel).
The scene rectangles are in data/actors.json ("moves") and data/terrace.json (layer "blue", "moves" and "sprite"): 7 scene pixels a
pixel for the red mage, 6 for the far one, so every pixel is a whole number of screen pixels."""
from pathlib import Path
import numpy as np, math
from PIL import Image
import mages
R=str(Path(__file__).resolve().parents[2]/'assets')+'/'
def grid(h,w): return np.mgrid[:h,:w]
def cut(a,m): o=a.copy(); o[~m]=0; return o
class Mage:
    """parts: back (shows when the hat or arm lifts), body, hat, staff, arm. o: where the drawing's 0,0 sits in the cell"""
    def __init__(s,parts,o,face,pivot,cape,feet,hat=1):
        s.p=parts; s.H,s.W=parts['body'].shape[:2]; s.ox,s.oy=o; s.face=face; s.cape=cape; s.feet=feet; s.loose=hat
        s.pv={k:(v[0]+s.ox,v[1]+s.oy) for k,v in pivot.items()}
        k=s.p['arm'].copy(); k[...,:3]=(k[...,:3]*.45).astype('uint8'); m=k[...,3]>0; s.back=s.p['back'].copy(); s.back[m]=k[m]
    def shift(s,a,dx,dy):
        o=np.zeros_like(a); H,W=s.H,s.W
        o[max(0,dy):min(H,H+dy),max(0,dx):min(W,W+dx)]=a[max(0,-dy):min(H,H-dy),max(0,-dx):min(W,W-dx)]; return o
    def rot(s,a,deg,pv):
        if not deg: return a
        t=math.radians(deg*s.face); c,n=math.cos(t),math.sin(t); y,x=grid(s.H,s.W); X=x-pv[0]; Y=y-pv[1]
        sx=np.rint(c*X+n*Y+pv[0]).astype(int); sy=np.rint(-n*X+c*Y+pv[1]).astype(int)     # +deg = towards the opponent
        ok=(sx>=0)&(sx<s.W)&(sy>=0)&(sy<s.H); o=np.zeros_like(a); o[ok]=a[sy[ok],sx[ok]]; return o
    def wave(s,a,ph,amp,flare=0):
        """the loose edge of the cape: each column rides a wave that grows towards the tip"""
        x0,x1,y0=s.cape; o=a.copy(); far=lambda X:min(1,max(0,(X-x0)/(x1-x0)))
        for X in range(s.W):
            k=far(X-s.ox)
            if k<=0: continue
            d=int(round(amp*k*math.sin(ph-3*k)-flare*k)); 
            if not d: continue
            top=s.oy+y0; col=a[top:,X].copy(); n=np.zeros_like(col)
            if d>0: n[d:]=col[:-d]; n[:d]=col[0] if col[0,3] else 0
            else: n[:d]=col[-d:]
            o[top:,X]=n
        return o
    def pose(s,lean=0,bob=0,hat=(0,0,0),staff=(0,0,0),arm=None,ph=0,amp=1.4,flare=0,up=0,squash=0,floor=False):
        """lean: pixels the head moves towards the opponent; bob: pixels the upper body sinks; hat/staff: dx,dy,degrees"""
        f=s.face; out=np.zeros((s.H,s.W,4),'uint8'); base=s.oy+s.feet
        body=s.wave(s.p['body'],ph,amp,flare)
        def over(a): m=a[...,3]>0; out[m]=a[m]
        def tr(a,extra=0):                                        # shear by height + sink
            o=np.zeros_like(a)
            for Y in range(s.H):
                k=max(0,(base-Y)/s.feet); hsq=int(round((base-Y)*squash)) if Y<base else 0
                dy=(bob if Y<base-8 else 0)+hsq+extra; ny=Y+dy
                if 0<=ny<s.H:
                    dx=int(round(lean*f*k)); row=np.roll(a[Y],dx,0); m=row[:,3]>0
                    if m.any():
                        o[ny][m]=row[m]
                        if Y==base-9 and bob<0:                    # stretched: repeat the row so the cloak has no gap
                            for g in range(1,-bob+1): o[ny+g][m]=row[m]
            return o
        def sh(k,v):                                             # a part keeps its shape and rides on the body
            Y=s.pv[k][1]; q=max(0,(base-Y)/s.feet); a=s.rot(s.p[k],v[2],s.pv[k])
            return s.shift(a,v[0]*f+(int(round(lean*f*q)) if k!='staff' else 0),v[1]+(bob+int(round((base-Y)*squash)) if k!='staff' else 0))
        arm=arm or (staff[0]//2,staff[1]//2,0)
        armA,stf=sh('arm',arm),(sh('staff',staff) if floor else s.shift(sh('staff',staff),int(round(lean*f*.45)),bob))
        over(tr(s.back)); over(tr(body))
        if squash<.3: over(armA)
        over(sh('hat',tuple(int(round(v*s.loose)) for v in hat))); over(stf)
        return mages.close_pinholes(s.shift(out,0,-up))
def red_mage():
    a=mages.red(); h,w=a.shape[:2]; A=np.zeros((68,86,4),'uint8'); A[17:17+h,18:18+w]=a; y,x=grid(68,86); x=x-18; y=y-17
    m={'staff':(x>=31)|((x==30)&((y>=13)&(y<20)|(y>=28))),'arm':(x>=22)&(x<=30)&(y>=22)&(y<=30),
       'hat':(y<=16)|((y==17)&(x<=23))|((y==18)&(x<=21))|((y==19)&(x<=19))|((y==20)&(x<=17))|((y==21)&(x<=15))}
    used=np.zeros((68,86),bool); p={}
    for k in m: q=m[k]&~used; used|=q; p[k]=cut(A,q)
    p['body']=cut(A,~used); p['back']=np.zeros_like(A); u=(y>=14)&(y<=20)&(x>=14)&(x<=24); p['back'][u]=mages.rgba(mages.RED_PALETTE['h'])
    return Mage(p,(18,17),1,{'staff':(33,24),'arm':(23,24),'hat':(17,18)},(13,1,31),47)
def foe_mage(name):
    p=mages.FOES[name]().parts; y,x=grid(mages.H,mages.W); x=x-mages.OX; y=y-mages.OY; m=(x>=13)&(x<=17)&(y>=33)&(y<=38)
    p['arm']=cut(p['body'],m); p['body']=cut(p['body'],~m)
    return Mage(p,(mages.OX,mages.OY),-1,{'staff':(12,34),'arm':(17,34),'hat':(21,23)},(33,46,31),52,hat=.35 if name=='healer' else 1)   # a hood sits tighter than a hat
# in the red mage the cape's tip is on the left: x0>x1 works because far() divides by a negative span
def clips(m):
    c={}; T=math.tau
    c['idle']=[m.pose(bob=[0,0,1,1,1,1,0,0][i],hat=(0,[0,0,0,1,1,1,1,0][i]-[0,0,1,1,1,1,0,0][i]+[0,0,1,1,1,1,0,0][i],0),staff=(0,[0,0,0,0,1,1,0,0][i]-[0,0,1,1,1,1,0,0][i],0),ph=T*i/8,amp=1.6) for i in range(8)]
    c['cast']=[m.pose(lean=-1,bob=1,hat=(0,1,-3),staff=(-1,0,-8),ph=0),m.pose(lean=-3,bob=2,hat=(-1,2,-6),staff=(-3,1,-16),ph=1,amp=2),m.pose(lean=-3,bob=2,hat=(-1,2,-6),staff=(-3,0,-18),ph=2.2,amp=2),
      m.pose(lean=2,bob=0,hat=(-1,-1,4),staff=(4,-6,10),arm=(2,-3,0),ph=3,amp=2,flare=3),m.pose(lean=5,bob=1,hat=(-1,0,2),staff=(6,-3,30),arm=(2,-1,0),ph=4,amp=2,flare=6),m.pose(lean=4,bob=1,hat=(0,1,6),staff=(5,-2,26),arm=(2,-1,0),ph=5,amp=2,flare=4),m.pose(lean=1,bob=1,hat=(0,1,3),staff=(2,-1,10),ph=6,amp=2,flare=1)]
    c['hurt']=[m.pose(lean=-6,bob=0,hat=(-1,-4,-10),staff=(-2,1,-20),ph=1,amp=2,flare=-2),m.pose(lean=-5,bob=2,hat=(-1,-2,-14),staff=(-2,1,-16),ph=2,amp=2,flare=3),m.pose(lean=-3,bob=3,hat=(0,2,-6),staff=(-1,1,-8),ph=3,amp=2,flare=2),m.pose(lean=-1,bob=1,hat=(0,1,-2),staff=(0,0,-3),ph=4)]
    c['guard']=[m.pose(bob=-1,hat=(0,-2,0),staff=(1,-7,0),arm=(0,-3,0),ph=0,flare=1),m.pose(bob=-1,hat=(0,-2,0),staff=(1,-8,2),arm=(0,-4,0),ph=1,flare=2),m.pose(lean=2,bob=3,hat=(0,4,3),staff=(2,-1,0),ph=2,amp=2,flare=4),m.pose(lean=2,bob=2,hat=(0,2,3),staff=(2,-1,0),ph=3,amp=2,flare=2)]
    c['pray']=[m.pose(bob=1,hat=(0,1,3),staff=(0,-1,0),ph=0),m.pose(bob=0,hat=(0,-1,-4),staff=(0,-4,0),arm=(0,-2,0),ph=1.5,flare=1),m.pose(bob=-1,hat=(-1,-1,-8),staff=(0,-6,0),arm=(0,-3,0),ph=3,flare=2),m.pose(bob=-1,hat=(-1,-1,-8),staff=(0,-7,0),arm=(0,-4,0),ph=4.5,flare=2)]
    c['win']=[m.pose(bob=3,hat=(0,4,0),staff=(0,1,0),ph=0),m.pose(bob=-1,hat=(0,-3,0),staff=(2,-9,6),arm=(1,-4,0),ph=1,amp=2,flare=-3,up=5),m.pose(bob=-1,hat=(0,-4,-4),staff=(2,-10,10),arm=(1,-5,0),ph=2,amp=2,flare=2,up=9),m.pose(bob=0,hat=(0,-3,-2),staff=(2,-10,8),arm=(1,-5,0),ph=3,amp=2,flare=6,up=5),m.pose(bob=2,hat=(0,2,2),staff=(1,-6,4),arm=(1,-3,0),ph=4,amp=2,flare=3)]
    c['fall']=[m.pose(lean=-5,bob=1,hat=(0,-3,-8),staff=(-1,1,-12),ph=1,amp=2),m.pose(lean=-2,squash=.22,bob=1,hat=(0,1,4),staff=(0,2,14),floor=True,ph=2,amp=2,flare=3),m.pose(lean=2,squash=.42,bob=1,hat=(1,0,10),staff=(3,8,44),floor=True,ph=3,amp=1,flare=2),m.pose(lean=4,squash=.6,bob=1,hat=(2,1,8),staff=(3,15,72),floor=True,ph=3,amp=0),m.pose(lean=4,squash=.68,bob=1,hat=(2,1,10),staff=(3,18,86),floor=True,ph=3,amp=0)]
    return c
ORDER=['idle','cast','hurt','guard','pray','win','fall']
def sheet(m,name):
    c=clips(m); n=max(len(v) for v in c.values()); S=np.zeros((m.H*len(ORDER),m.W*n,4),'uint8')
    for r,k in enumerate(ORDER):
        for i,f in enumerate(c[k]): S[r*m.H:(r+1)*m.H,i*m.W:(i+1)*m.W]=f
    S[S[...,3]==0]=0; Image.fromarray(S).save(R+f'sprites/terrace/moves_{name}.png',optimize=True)
    still=Image.fromarray(m.pose()); still.save(R+f'sprites/terrace/still_{name}.png',optimize=True); return still.crop(still.getchannel('A').getbbox())
if __name__=='__main__':
    def menu(i,name): i.resize((i.width*4,i.height*4),0).save(R+f'ui/book/mage-{name}.png',optimize=True)
    red=sheet(red_mage(),'red'); red.save(R+'sprites/terrace/red_back.png',optimize=True); menu(red,'red')
    for name in mages.FOES:
        i=sheet(foe_mage(name),name)
        if name=='blue': i.save(R+'sprites/terrace/blue_front.png',optimize=True)      # the menu's two-player button
        if name!='archmage2': menu(i,name)
        print(name,i.size)
