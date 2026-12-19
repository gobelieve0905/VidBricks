# Original procedural audio. Python standard library only.
from math import sin,exp,tau,tanh
import wave,random,array
random.seed(7)
R=32000
def start(sec):
 global buf
 buf=[0.] * round(R*sec)
def note(at,d,f,v,k='bell',end=None):
 low=prev=0
 for i in range(round(d*R)):
  t=i/R
  p=tau*t*(f+(end-f)*t/(2*d) if end else f)
  if k=='kick': x=sin(tau*(49*t+3*(1-exp(-52*t))))*exp(-15*t)
  elif k in ('hat','snare','boom','rush'):
   n=random.uniform(-1,1)
   low+=.08*(n-low)
   if k=='hat': x=(n-prev)*exp(-55*t)
   if k=='snare': x=(n*.7+sin(1160*t)*.55)*exp(-22*t)
   if k=='boom': x=(low*4+sin(p)*.68+n*.4*exp(-15*t))*exp(-4*t)
   if k=='rush': x=(low*3+sin(p)*.36)*sin(3.14159*t/d)**2
   prev=n
  elif k=='lead': x=(tanh(2*sin(p))+.23*sin(2*p)+.17*sin(p*1.006))*(.65+.35*exp(-18*t))
  elif k=='bass': x=sin(p)+.35*sin(2*p)+.15*sin(3*p)
  else: x=(sin(p)+.35*sin(p*2.003)+.15*sin(p*4.01))*exp(-5*t/d)
  buf[(round(at*R)+i)%len(buf)]+=v*x*min(1,t*400,(d-t)*65)
def hz(m):return 440*2**((m-69)/12)
mix=array.array('h')
def save(name,level=.8):
 peak=max(map(abs,buf))
 data=array.array('h',(round(32767*level*tanh(1.55*x/peak)/tanh(1.55)) for x in buf))
 write(name,data)
 mix.extend(data)
 mix.extend([0]*16000)
def write(name,data):
 with wave.open(name+'.wav','wb') as w:
  w.setparams((1,2,R,0,'NONE','NONE'))
  w.writeframes(data.tobytes())
 with wave.open(name+'.wav') as w: assert w.getnframes()==len(data)
 print(name,len(data)/R,max(map(abs,data)))
B=.46875
start(32*B)
mel=[
[76,79,81,0,84,0,81,79],[76,0,72,76,79,0,74,0],
[72,76,79,0,83,84,0,79],[81,0,79,76,74,0,71,74],
[76,79,81,0,84,86,88,0],[88,0,84,81,79,81,0,76],
[77,81,84,0,88,0,86,84],[83,79,74,79,83,0,81,79]]
for j,(root,ch) in enumerate([(33,[60,64,69]),(29,[57,60,64]),(36,[60,64,67]),(31,[59,62,67]),(33,[60,64,69]),(29,[57,60,65]),(38,[62,65,69]),(31,[59,62,67])]):
 for i,m in enumerate(mel[j]):
  t=(4*j+i/2)*B
  if m:
   d=B*(.84 if i<7 and not mel[j][i+1] else .394)
   note(t,d,hz(m),.24,'lead')
   note(t+.75*B,d,hz(m),.048,'lead')
  if i in [0,3,4,6]:note(t,.27,0,.54,'kick')
  if i in [2,6]:note(t,.18,0,.29,'snare')
  note(t,.09,0,.055 if i%2==0 else .105,'hat')
  note(t,.20,hz(root+[0,12,7,0,0,12,7,12][i]),.31,'bass')
  for m2 in ch:
   if i%2:note(t,.31,hz(m2),.116)
  if j>=4:note(t+B/4,.22,hz(ch[i%3]+12),.105)
save('skyline')
start(.65)
note(0,.115,988,.6);note(.09,.55,1318.51,.8)
save('coin',.57)
start(.32);note(0,.31,230,.7,'lead',950);save('jump',.48)
start(.43);note(0,.38,1150,.65,'rush',90);note(.13,.26,210,.28,'bass',45);save('dash')
start(1.3);note(0,1.28,86,.9,'boom',18);note(0,.36,0,.7,'kick');save('blast')
start(2.1)
for i,m in enumerate([60,64,67,72,76,79,84]):
 note(i*.105,.93,hz(m),.5)
for m in [48,55,60,64,67]:note(.63,1.44,hz(m),.28)
save('level-up',.68)
write('preview',mix)
