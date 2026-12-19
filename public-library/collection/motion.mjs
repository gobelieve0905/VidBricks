// Adapted from Animate.css 3.7.2, Copyright (c) 2019 Daniel Eden.
// MIT license in animate-MIT.txt. Positions in pixels, scale/opacity in percent offsets.
const enter=[.215,.61,.355,1],fall=[.755,.05,.855,.06]
const end=[100]
const rows=[
 ['bounceIn','回弹显现','入场',.79,[[0,0,0,-70,-100],[20,0,0,10,-38],[40,0,0,-10,-8],[60,0,0,3],[80,0,0,-3],end]],
 ['zoomIn','中心推近','入场',.54,[[0,0,0,-70,-100],[50,0,0,-9],end]],
 ['rotateIn','旋转聚焦','入场',.86,[[0,0,0,0,-100,-200],end]],
 ['fadeIn','柔和显影','入场',.85,[[0,0,0,0,-100],end]],
 ['fadeInUp','上浮淡入','入场',.62,[[0,0,64,0,-100],end]],
 ['fadeInDown','下落淡入','入场',.62,[[0,0,-64,0,-100],end]],
 ['fadeInLeft','左侧滑入','入场',.56,[[0,-84,0,0,-100],end]],
 ['fadeInRight','右侧滑入','入场',.56,[[0,84,0,0,-100],end]],
 ['heartBeat','心跳双拍','循环',1.3,[[0],[14,0,0,30],[28],[42,0,0,30],[70],end]],
 ['flash','双闪提示','强调',1.25,[[0],[25,0,0,0,-100],[50],[75,0,0,0,-100],end]],
 ['swing','钟摆轻摇','强调',1.05,[0,15,-10,5,-5,0].map((r,i)=>[i*20,0,0,0,0,r])],
 ['tada','欢庆摇摆','强调',1.04,[0,-3,-3,3,-3,3,-3,3,-3,3,0].map((r,i)=>[i*10,0,0,r?i<3?-10:10:0,0,r])],
 ['shake','左右抖动','强调',.76,Array.from({length:11},(_,i)=>[i*10,i===0||i===10?0:i%2?-10:10])],
 ['bounce','落地三跳','强调',1.12,[[0],[20],[40,0,-30],[43,0,-30],[53],[70,0,-15],[80],[90,0,-4],end]]
]
export const motions=rows.map(([source,name,category,duration,points])=>{
 const keys=points.map(([t,x=0,y=0,scale=0,opacity=0,rotate=0])=>({
  t:t/100,x,y,scale,opacity,rotate,ease:source==='bounce'&&y<0?fall:category==='入场'||source==='bounce'?enter:'smooth'
 }))
 return {id:'ac-'+source.toLowerCase(),name,category,duration,keys,source}
})
