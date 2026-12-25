"""The mages, painted pixel by pixel: every letter below is one pixel and names a colour in the mage's palette (at most 16 each).
The five opponents, the boss and the friend's blue mage share one body (BODY), taken from the front view in assets/samples/blue_front.png;
the red mage is redrawn from assets/samples/red_back.png. Each mage is kept in parts (body, hat, staff) so mage_moves.py can pose them."""
import numpy as np
BASE={'k':'0a0716','1':'161a4c','2':'252d78','3':'3a49ae','4':'5a72e0','5':'8fa6fa','g':'a8621f','G':'f9b94d','W':'f9ecd8','h':'7c79b4','H':'c4c8ea','s':'fac59c','S':'d8864f','b':'98523f','B':'592b37'}
RED_PALETTE={'k':'11040a','1':'580c18','2':'760e1e','3':'a21727','4':'e32d35','5':'f63f3b','g':'c26827','G':'f9b94d','W':'f9e8dd','s':'f3c8ab','h':'977e8e','H':'bdb3c4','b':'944730','B':'53362f'}
W,H=100,84                                       # one cell of a moves sheet for the front-facing mages
OX,OY=34,20                                      # where the drawings' 0,0 sits in the cell; the feet stand on row OY+52
BRIM='''
..kk5544444433333322222kkkk
kk55544444443333333322222222kk
kGGG544444333333333333222222221k
.kkkGGGGG4443333333333332222GGGk
.1kkkkkkkGGGGGGG33333322GGGGkkk
..kkkkkkkkkkkkkkGGGGGGGGGkkk
................kkkkkkkkk
'''
BODY='''
...k11khhHHhHkkkkkkkk
...k11khHkhHHhkkhkhk111k
....kkkHHkssssskkHhk1111k
.....kkHWk1sss1WsHhsh11k
......kHWk1sss1WsHhsSkk
......khHhsssssssHHhkhk
......kHhkkssSSkkHHkkk
.......khk3kkSSk43hHkk
.......kk443kGgk4433hkkk
......kkGG33kGkk3443322kk
.....k44kGGkkkkkGG4433322kk
.....kG433kkG22kkkGGGG33221k
.....kG4322kkk222kk3kkkGGG21k
.....kG3221kkkkkkkG44k333kkGkk
.....kkg22kkkgGGgkkG43k3333kGkk
.......kkk433kGkGkkkG43kk333Gsk
........k433kkgGGgkkkG433kkGGssk
........k433Gkkkkkkk1G4333kkkkk1k
.......k4433Gk22222kkG433322433221k
.......k443Gk222222kkkG43322443322k
.......k433Gk22k2221kkG43322144332k1
.......k43Gkk22kk221kkG4332214433221k
.......kGGGk122k1221kkG43322114433221k
.......kkkkk112k1121kkkGG3322114433GGk
........kkkkkkkkkkkkkkkkkGGG2211GGGGkk
.........kBbBBk.....kkkkkkkkGGGGkkkk
........kBbbbBk.....kBbbbkkkkkkkk
........kBbbbBk.....kBbbbbBk
.........kkkkkk.....kkkkkkkk
'''
RED='''
...........kkkkkk.........................
..........k555555kk.......................
........kk3333355555k.....................
.......k332223333555kk....................
.....kk33311122333355k............kkk.....
....k333kkk122223335555k.........k555k....
....kkkk..k122223333555k........k5W555k...
...........k122223333555k......k5W3355Wk..
...........k122233333352Gk.....kWW3223Wk..
..........k1222333333352Gkkkk..kG32113gk..
..........k1122333333WWGk3355k..kG211gk...
..........k112223333GGGk33333Wk..kGGGk....
.........kg1122233GGGGk333333Wk.kGkkkGk...
.........kggggGGGGkkk333333Wkk..kkGGGkk...
.........kkgggggkk3333333WWkk....kkGkk....
.......kk11kkkkkk3333333WWWk......kgk.....
......k22111122233333WWWkkk.......k3k.....
.....kk22122222333333WkkhHk.......k3k.....
....kss2222233333WWWWk.kHssk.....k3k......
.....kkkss22333sWWWkkkhHHssk.....k3k......
.......kkksssWWWkkkhWWHWWkk.....k13k......
.........kkkkkkkhhhHWWkWk..kkkkkkkk.......
...........kkhhhhHkHkkkkkkkGGkkssskk......
..........kk2kkkhkkk4444553kkGkssskk......
.........k3322kkkkk44445kkk333GksGGk......
.........k33133333444kkk443333GkGGkk......
.........kk311113444kkk44k3333Gkkkk.......
..........k3333344kkk344kk2223Gkk3k.......
..........kkk333kkk22344kk2222Gkk3k.......
..........k11kkkkk332344kk222WGkk3k.......
.........k11111333224344kkkkWGk.k3k.......
.......kk221113333114444kgkkkkk.k3k.......
....kkk3322111333311344kkGk.....k3k.......
..kk33333111133331133445kGk.....k3k.......
.k33GG331111333311133445k3Gk...k3k........
k333GsG33111333111133445k33Gk..k3k........
k3GssGG11133331111334445k333Gk.kGGk.......
k3GkkkG1G1333G111133344k3333Gk.kGGk.......
.kkk..kGG1sG3311113344kk3333Wk.k3k........
.......kGG3WWG113GG344k333WWWk.k3k........
........kkkk3WsGG3G344kWWWkkkk.k3k........
.......k11kkkkG3GGG4GkkkkBhk..k3k.........
.......kbbb1kkkGGGGkkk11Bhhk..k3k.........
.......kbbb1k..kkkkk.k1bbbk...k3k.........
......kbbbb1k........k1bbbbgk.k3k.........
......kbbbb1k........k1bbbbbk.k3k.........
......kkkkkkk........kkkkkkkk.kkk.........
'''
def rgba(c): return [*bytes.fromhex(c),255]
def close_pinholes(a):
    """transparent specks of fewer than 7 pixels between the parts become outline"""
    H,W=a.shape[:2]; ink=a[...,:3][a[...,3]>0]; ink=[*ink[ink.sum(1).argmin()],255]; e=a[...,3]==0; done=set()
    for y,x in zip(*np.nonzero(e)):
        if (y,x) in done: continue
        q=[(y,x)]; seen={(y,x)}
        while q and len(seen)<7:
            b,c=q.pop()
            for n in((b+1,c),(b-1,c),(b,c+1),(b,c-1)):
                if 0<=n[0]<H and 0<=n[1]<W and e[n] and n not in seen: seen.add(n); q.append(n)
        if len(seen)<7 and all(0<b<H-1 and 0<c<W-1 for b,c in seen):
            for n in seen: a[n]=ink
        done|=seen
    return a
class Art:
    """a mage in parts; stamp() draws letters at x,y on the part chosen last with on()"""
    def __init__(s,pal): s.parts={k:np.zeros((H,W,4),'uint8') for k in('back','body','hat','staff')}; s.p={**BASE,**pal}; s.a=s.parts['body']
    def on(s,part): s.a=s.parts[part]; return s
    def c(s,k): return rgba(s.p[k])
    def stamp(s,x,y,t):
        for j,r in enumerate(t.replace(' ','').strip('\n').split('\n')):
            for i,k in enumerate(r):
                if k in s.p: s.a[y+j+OY,x+i+OX]=s.c(k)
    def px(s,k,*pts):
        for x,y in pts: s.a[y+OY,x+OX]=s.c(k)
    def staff(s,top=17,bands=(22,40)):
        s.on('staff')
        for y in range(top,52):
            x=round(9.5+(y-13)*.155); s.px('k',(x-1,y),(x+2,y)); s.px('b',(x,y)); s.px('B',(x+1,y))
            if y in bands: s.px('G',(x,y)); s.px('g',(x+1,y))
        s.px('k',(x-1,51),(x,51),(x+1,51),(x+2,51))
    def hand(s): s.stamp(10,32,'.kkkk\nkssSk\nksSSk\nkssSk\n.kkkk')
    def ring(s,cx,cy,r,k,k2):
        Y,X=np.mgrid[:H,:W]; d=np.hypot(X-OX-cx,Y-OY-cy); s.a[abs(d-r)<1.5]=s.c('k'); m=abs(d-r)<.55; s.a[m]=s.c(k); s.a[m&(X-OX>cx+4)]=s.c(k2)
    def done(s):
        s.on('back'); s.stamp(15,17,'\n'.join(['.kkkkkkkkkkk.']+['k11111111111k']*6)); return s   # the crown of the head, seen when the hat lifts
def star():
    m=Art({}); m.stamp(9,23,BODY)
    m.px('W',(33,43),(39,45)); m.on('hat').stamp(11,6,'''
..............kkkkkkkk
...........kkk54444333kk
.........kk5544433333332kk
........k55444333322222222k
.......k5544333322kkkkk222k
.......k5544333322k...k21k
......k55443333222k..kkGkk
......k54443333221k..kGWGk
.....k554433333221k..kkGkk
....kGWWWGGGGGGGGGgk...k
....kGGGGGGGGGGGgggk
..kk55544444333322222kkkk
kk44554444433333333222222kkk
kGG4444443333333333332222222kkk
kkGGGG44444333333333333322222222kk
.kk1kGGGGG444333333333333332222221k
...k11kkkGGGGGG33333333333332222221Gk
....kkkkkkkkkkGGGGGGG333333222222GGGk
.............kkkkkkkGGGGGGG2222GGGkk
......................kkkkkGGGGGkkk
..........................kkkkkk
'''); m.px('W',(24,10),(20,13),(26,13))
    m.staff(17); m.stamp(3,5,'''
....kkkkk
..kkGWWWkk
.kGWWGkkk
.kWWGk
kGWWk
kWWGk......kk
kWWGk.....kWk
kWGGGk....kGk
kGWGGGk..kGGk
.kGGGGGkkGGgk
.kgGGGGGGGgk
..kkgGGGggk
....kkkkkk
'''); m.stamp(9,8,'.kk.\nk54k\nk43k\n.kk.')
    m.hand(); return m.done()
def blue():
    """the friend in a two-player match: the original front view itself"""
    m=Art({'k':'060413','1':'142a78','2':'1e43b1','3':'3765ea','4':'4a9bfb','5':'7cc3ff','G':'e4e6f4','g':'a9abd6','W':'ffffff','b':'a5583f','y':'f5b93a'})
    m.stamp(9,23,BODY); m.stamp(23,37,'yyyy\nykky\nyyyy')
    m.on('hat').stamp(13,10,'''
...............kkkkk
............kkk45554kk
...........k4443333333k
.........kk444333 2kk333k
........kk4443332 2k.k33k
.......kk444333322k..kkk
......kk44433332 2k
......k444333332 2k
.....kGWWWWGGGGgk
....k44GGWWGGGggggk
..kk4443333333322222kk
kkGGGG44443333333222222kk
kGkkkGGGGG333333332222222kk
.k11kkkkkGGGGG333333322222Gk
..k111kkkkkkkkGGGGG3332222Gk
...........kkkkkkkkGGGGGGGkk
..................kkkkkkkk'''.replace(' ',''))
    m.staff(18,(20,40)); m.stamp(5,6,'''
....kk
...k5Wk
..k5W54k
.k5WW544k
kW543345Wk
kW432234Wk
kG432234gk
.kk4334kk
..kkGGkk
..kbbBBk
...kbBk''')
    m.hand(); return m.done()
def fire():
    m=Art({'k':'14060c','1':'4a0f1c','2':'8a1c1e','3':'c8361f','4':'ec6426','5':'ff9a3c','G':'ffd257','g':'c8661c','W':'fff2c4'})
    m.stamp(9,23,BODY)
    # the cloak's tail licks up like a flame, and the hem carries one band of fire
    m.stamp(40,35,'''
...k
..k4k
..k45k
.k435k
.k445k
k4455k
k445Gk
k45GGk
k45Gk
k5Gkk
kkk''')
    for i,h in enumerate((1,2,4,3,1,2,4,5,3,1,2,3,1)):
        x=31+i
        ys=[y for y in range(36,50) if (m.a[y+OY,x+OX]==m.c('G')).all()]
        if ys: [m.px('5' if q==h-1 else 'G',(x,max(ys)-1-q)) for q in range(h)]
    m.on('hat').stamp(12,4,'''
...............k............
..............k4k.....k.....
.....k.......k45k....k3k....
....k3k.....k455k...k43k....
....k43k...k4555k..k443k....
....k443k..k455G4kk4443k.k..
...k4453kkk455GG4444433kk3k.
...k455433455GGG54444333k33k
..k4455G4455GGWG55544433333k
..k455GG555GGWWGG555443333k.
..k45GGG55GGWWWWGG55544333k.
..k45GGWGGGWWWWWGGG5554332k.
...k5GWWWGWWWWWWWGGG55432k..
...k111111kGWGk1111111111k..
'''); m.stamp(12,18,BRIM)
    m.staff(18); m.stamp(5,5,'''
.....k
....k4k
....k45k
..k.k455k
.k4kk55Gk
.k455GG5k
k45GGWG4k
k45GWWG4k
k45GWG54k
kkkkkkkkkk
kbbbBBBBBk
.kbbBBBBk
..kkGgkk''')
    m.hand(); return m.done()
def ice():
    m=Art({'k':'081024','1':'153463','2':'245a9e','3':'3f8fd6','4':'7cc6f4','5':'bdeafd','G':'e6f7ff','g':'86a9cf','W':'ffffff','b':'8fa9cc','B':'50689a','S':'c98a6a'})
    m.stamp(9,23,BODY)
    m.on('hat').stamp(12,2,'''
............kk..............
...........k5Wk.............
...........k5Wk.............
..........k55W3k............
..........k5543k...k........
.....k....k55433k..kWk......
....kWk..k555433k..k53k.....
....k53k.k55W4332kk543k.....
....k543kk55W4332k5543k..k..
...k5543kk5W44332k5433k.kWk.
...k5W43kk5W44332k5433kk53k.
...k5W433k5W4443325433k543k.
...k5W44335W44433255433543k.
...k5W44335W4443325543354 2k.
...kGGGGGGGGGGGGGGGGGGGGGgk.
...kggGGGGGGGGGGGGGGGgggggk.
'''); m.stamp(12,18,BRIM)
    m.staff(17,(20,40)); m.stamp(7,1,'''
...k
..kWk
..k5k
.kW54k
.kW54k
kW5543k
kW5543k
k55433k
k55432k
.k5432k
.k543k
..k43k
.kk3kk
kGgGgGk
kkGGgkk
.kkkkk''')
    m.hand(); return m.done()
def healer():
    m=Art({'k':'0d1716','1':'4d625c','2':'889c90','3':'c0cdbd','4':'e4eadb','5':'fdfdf3','G':'4fc071','g':'2b7d4c','y':'f2bd4e','b':'c9a25c','B':'7d5b30'})
    m.on('back').ring(23,16,12,'W','y')
    m.on('body').stamp(9,23,BODY)
    # long robe instead of trousers
    m.stamp(22,40,'\n'.join(['kG443G','k4432G','k4432G','k4332G','k4332G','kGGGgG']))
    m.on('hat').stamp(8,11,'''
...........kkkkkk
.........kk555544kk
........k55554444433k
.......k5555444444333k
......k555544444444333k
.....k55554444GG4444333k
.....k5554444GGGG4444332k
....k555444444GG444443332k
....k5554444444444444433332k
...k55544GGGGGGGGGG44433332k
...k5544GGkkkkkkkkGGG443332k
..k5544GGkhhHHHHhhkkGG433322k
..k554GGk..........kkG433322k
..k554Gk............kG433322k
..k554Gk............kG433322k
..k554Gk............kG433322k
..k554GGk..........kkG433322k
...k554Gk..........kGG433322k
...k554GGk........kGG4433322k
....k554GGk......kGG44333222k
.....kkk4Gk.....kGG443332 22k''')
    m.on('body').stamp(15,24,'hHHhHHhHHhhh')
    m.staff(16,(20,)); m.stamp(6,7,'''
..kkkkkk
.kWWWyyyk
kWWkkkkyyk
kWkkGGkkyk
kWkGGGgkyk
kykGGggkyk
kykkggkkyk
kyykkkkyyk
.kyyyyyyk
..kkyykk''')
    m.hand(); return m.done()
def thunder():
    m=Art({'k':'0d0620','1':'25124f','2':'43238a','3':'6a3ec2','4':'9367ea','5':'c6a9ff','G':'ffe04a','g':'b9861c','W':'fffbd8','b':'8d7fb0','B':'514574'})
    m.stamp(9,23,BODY)
    m.stamp(38,39,'''
kkkk
k433kkkk
k44333GGk
k4433Gkk
k443322kk
k4433333GGkk
kk443332GGGGk
.k44332Gkkkk
..kkGGGGk
....kkkkk''')
    m.on('hat').stamp(12,3,'''
......................kkkk
...................kkk4GGk
................kkk443GGkk
..............kk4443GGkk
.............k44433GGk
..............kk433G32kk
................k43G332k
..............kk543GG32k
............kk5443G3332k
..........kk54443GG3322k
.........k554443G333222k
........k554443GG333222k
.......k5544433G3333222k
......kGWWGGGGGGGGGGGGgk
......kGGGGGGGGGGGGggggk
'''); m.stamp(12,18,BRIM)
    m.staff(13,(19,40)); m.stamp(4,2,'''
..k......k
.kWk....kWk
.kWGk..kWGk
kWGGk..kGGk
kWGk....kGgk
kWGGk..kGGgk
.kWGGkkGGgk
..kWGGGGgk
...kGGGgk
....kGgk
....kGgk
....kkkk''')
    m.hand(); return m.done()
BOSSPAL={'k':'06040c','1':'15102a','2':'1f1838','3':'30264f','4':'4b3f78','5':'7a6cae','G':'d9a441','g':'8a5f26','W':'f6f3fb','H':'cfcbe4','h':'8d86b8','v':'b35cff','b':'5c4450','B':'35252f'}
def boss(rage=False):
    m=Art({**BOSSPAL,**({'v':'ff3b3b','G':'d8342f','g':'7d1a24'} if rage else {})})
    m.stamp(9,23,BODY)
    m.stamp(5,34,'''
.......kkk
.....kk32k
....k4322k
...k43221k
...k43221k
..k433221k
..k433211k
.k4332211k
.k4332211k
.k4332211k
k43322211k
k43322211k
k43k3221kk
kkk.k32k
.....kk''')
    m.stamp(27,31,'''
kkkk
k444kkk
k443332kkk
.k44333222kk
.k4443332221k
..k4443322211k
..k44433222211k
...k44332223211k
...k444332223221k
....k44332223322 1k
....k444332223322 1k
....k444333222332211k
.....k444332222332211k
.....k4443332223322211k
.....kG444332222332221 1k
.....kG4443332223332221 1k
......kG44333k222 3k322221 1k
......kGG443k.k233k.k32221k
.......kkkkk...k3k...k322k
................k.....kkk''')
    m.on('hat').stamp(8,-3,'''
....................kkkkkkkkk
................kkkk544433333kkk
..............kk5544433333322222kk
.............k5544433332222222222k
............k55444333322kkkkkk2222k
...........k554443333222k....k2221k
...........k554443332222k....kk21k
..........k55444333322211k...kGkk
..........k54443333222211k..kGvGk
.........k554443333222111k...kGk
.........k544433332222111k....k
........k5544433332222111k
........k5444333332222111k
........k4444333332222111k
.......k54443333322222111k
.......k54443333322222111k
.......kGGGGGGkkkGGGGGgggk
.......kGGGGGkvvvkGGGgggk
....kkkkk4433kvWvk22222211kkkk
..kk444443333kvvvk3322222222211kkkk
kk4444433333333kkk333322222222222111kkk
k444333333333333333333332222222222222111kk
.kkGG333333333333333333333322222222222211kk
...kkGGG3kkk333333333333333332222kk22221Gk
.....kkkk11kkkkGGGG333333333222GGkkGGGkkk
...........kkkkkkkkGGGGGGGGGGGkk..kkk
.....................kkkkkkkkkk''')
    # face in the shade of the hat, then the beard
    m.on('body').stamp(15,24,'''
k111111111k
k1vv11vv11k
k1vW11vW11k
kHH111111Hhk
kWHHHHHHHHhk
kWWHWHHhHHhk
kWHHWHHhHHhk
kWHWHHHhHhhk
.kWHWHhHHhk
.kWHHHhHHhk
.kWHWHhHhhk
..kWHHhHhk
..kWHHhHhk
...kWHhhk
...kWHhk
....kHk
....kk''')
    if rage: m.on('hat').stamp(17,3,'''
....kkkkk
..kkvvvvvkk
.kvvWWvWWvvk
kvWWWvkvWWWvk
kvWWWvkvWWWvk
kvWWWvkvWWWvk
.kvvWWvWWvvk
..kkvvvvvkk
....kkkkk''')
    m.staff(17,(22,)); m.stamp(4,6,'''
...kkkkkk
..kbbbbBBk
.kbbkkkkBBk
.kbk.kk.kBk
.kbkkvvkkkk
.kbkvWvvk
.kbkvvvvk
.kbbkvvkk
..kbbkkBk
...kbbBBk
....kbBkk
....kbBk''')
    m.hand()
    if rage:                                     # sparks hang in the air around the second form
        m.on('body')
        for x,y,t in((0,28,'.kk\nkvvk\nkvvk\n.kk'),(1,44,'.k\nkvk\n.k'),(49,25,'.k\nkvk\nkvvk\n.kk'),(53,33,'.k\nkvk\n.k'),(48,14,'.k\nkvk\n.k'),(2,2,'.k\nkvk\n.k')): m.stamp(x,y,t)
    return m.done()
def red():
    """the player's mage, seen from behind: (pixels, x, y) with the parts told apart by where they are"""
    rows=RED.strip('\n').split('\n'); a=np.zeros((len(rows),max(map(len,rows)),4),'uint8')
    for j,r in enumerate(rows):
        for i,k in enumerate(r):
            if k in RED_PALETTE: a[j,i]=rgba(RED_PALETTE[k])
    return a
FOES={'blue':blue,'fire':fire,'ice':ice,'healer':healer,'thunder':thunder,'star':star,'archmage':boss,'archmage2':lambda:boss(True)}   # archmage2: the boss below half health
