"""Builds assets/sprites/terrace/moves_*.png: cuts the two mage sprites into hat, arm, staff, body and cape and poses them.
No new drawing: every colour comes from the game's own sprites. Needs numpy and Pillow. Run: python3 tools/terrace/mage_moves.py
Rows are the clips in ORDER, one frame per column. Cell sizes and where the old sprite sits in a cell: see the Mage(...) calls;
the scene rectangles are in data/actors.json ("moves") and data/terrace.json (layer "blue", "moves")."""
from pathlib import Path
import numpy as np, math
from PIL import Image
R=str(Path(__file__).resolve().parents[2]/'assets')+'/'
load=lambda p:np.array(Image.open(p).convert('RGBA'))
def grid(h,w): return np.mgrid[:h,:w]
def cut(a,m): o=a.copy(); o[~m]=0; return o
class Mage:
    def __init__(s,src,pad,face,masks,pivot,cape,feet,under,dark):
        a=load(src); h,w=a.shape[:2]; px,py,H,W=pad; s.H,s.W=H,W; s.face=face
        A=np.zeros((H,W,4),'uint8'); A[py:py+h,px:px+w]=a; y,x=grid(H,W); x=x-px; y=y-py
        s.ox,s.oy=px,py; op=A[...,3]>0
        m={k:f(x,y)&op for k,f in masks.items()}; used=np.zeros((H,W),bool); s.p={}
        for k in m: q=m[k]&~used; used|=q; s.p[k]=cut(A,q)
        s.p['body']=cut(A,op&~used); s.pv={k:(v[0]+px,v[1]+py) for k,v in pivot.items()}; s.cape=cape; s.feet=feet; s.x,s.y=x,y; s.full=A
        k=s.p['arm'].copy(); k[...,:3]=(k[...,:3]*.45).astype('uint8'); u=under(x,y)&(s.p['hat'][...,3]>0); k[u]=dark; s.back=k   # what shows when the arm or hat lifts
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
        order=[body,None]; 
        over(tr(s.back))
        if not s.front: over(stf)
        over(tr(body))
        if squash<.3: over(armA)
        if s.front: over(stf)
        over(sh('hat',hat))
        return s.shift(out,0,-up)
red=Mage(R+'sprites/terrace/red_back.png',(16,18,78,100),1,{
 'staff':lambda x,y:((x>=40)&(y<28))|((x>=40)&(y<35))|((x>=37)&(y>=39)&(x<=44)&~((x<38)&(y<42)))|((x>=40)&(y>=34)),
 'arm':lambda x,y:(x>=33)&(x<=40)&(y>=29)&(y<=39),
 'hat':lambda x,y:(y<=22)|((y<=25)&(x<=21))|((y<=23)&(x<=27))},{'staff':(43,31),'arm':(33,32),'hat':(24,20)},(16,1,38),52,lambda x,y:(y>=15)&(x>=17)&(x<=32),(38,22,34,255))
red.front=True; 
foe=Mage(R+'sprites/terrace/blue_front.png',(34,16,75,92),-1,{
 'staff':lambda x,y:(x<=8)|((x<=10)&(y>=33)),
 'arm':lambda x,y:(x>=11)&(x<=13)&(y>=33)&(y<=40),
 'hat':lambda x,y:(y<=22)|((y<=26)&(x>=27)&~((x<=30)&(y>=25)))|((y<=25)&(x<=11))},{'staff':(8,35),'arm':(13,35),'hat':(24,21)},(26,39,34),51,lambda x,y:(y>=16)&(x>=14)&(x<=26),(24,24,58,255))
foe.front=True
# in the red mage the cape's tip is on the left: x0>x1 works because far() divides by a negative span
D={}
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
def sheet(m,name,recolor=None):
    c=clips(m); n=max(len(v) for v in c.values()); S=np.zeros((m.H*len(ORDER),m.W*n,4),'uint8')
    for r,k in enumerate(ORDER):
        for i,f in enumerate(c[k]): S[r*m.H:(r+1)*m.H,i*m.W:(i+1)*m.W]=f
    if recolor: S=recolor(S)
    S[S[...,3]==0]=0; Image.fromarray(S).save(R+f'sprites/terrace/moves_{name}.png',optimize=True); return {k:len(v) for k,v in c.items()}
if __name__=='__main__':
    print(sheet(red,'red')); sheet(foe,'blue')
    src=load(R+'sprites/terrace/blue_front.png')
    for p in ['fire','ice','healer','thunder','star','archmage']:      # the opponents are the blue mage in other colours
        dst=np.array(Image.open(R+f'ui/book/mage-{p}.png').convert('RGBA').resize((40,55),0)); mp={tuple(a):b for a,b in zip(src.reshape(-1,4).tolist(),dst.reshape(-1,4))}
        def recolor(S):
            u,inv=np.unique(S.reshape(-1,4),axis=0,return_inverse=True); return np.array([mp.get(tuple(x),x) for x in u.tolist()],'uint8')[inv.ravel()].reshape(S.shape)
        sheet(foe,p,recolor)
