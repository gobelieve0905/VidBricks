// One creative family per split. Variants remain with their parent design.
// Only brief and settings are public inputs. Checks belong to the evaluator.
const scene=(split,id,width,height,seconds,brief,checks)=>({
  split,id,brief,settings:{width,height,seconds,fps:30,count:1},checks
});
export const creative=[
  scene('dev','vinyl',640,640,8,'做方形唱片店动效，奶油色底，深蓝黑胶上有一个旋转的白点，唱片中央是橙色标签，底部写 SPIN。用内置图形与文字，各部分独立可编辑，无音频。',
    ['奶油底与完整 SPIN','唱片和橙色标签同心','白点绕唱片中心转动']),
  scene('dev','metro-map',800,450,12,'设计极简夜班地铁线路动画。画面有两个独立的站点和一条折线路径，亮色列车沿路径先右移再向上驶入终点，终点最后亮起。无音频。',
    ['可辨认的起点、折线、终点','列车沿折线运动','到站与亮起时序正确']),
  scene('validation','aquarium',720,480,12,'原创横屏水族馆动态海报。深青色水下，上方清楚显示白色 AQUA。设计一条有鱼身、眼睛和尾巴的小金鱼，从画面左侧游往右侧，轻微上下起伏。三个部位要能分别移动，又要一起游动。下方设计有远近层次的水草。用可编辑的内置图形和文字，无音频。',
    ['深青背景、白色 AQUA、层次水草','金鱼三个部分清晰可辨','横移加起伏，三个部分同步']),
  scene('validation','paper-city',540,720,16,'竖版剪纸城市从清晨转向傍晚。前后景楼群呈现不同速度的横向视差，路灯随天色逐盏亮起。保留独立窗户、楼群和灯光轨道，无音频。',
    ['前后景楼群风格统一','视差运动与光线过渡','路灯依次亮起']),
  scene('holdout','weather-vane',800,450,12,'制作风能展横屏开场。左侧是高大的风力发电机，三片浅色叶片围绕同一轮毂持续匀速旋转，塔身固定，每片叶片单独可编辑。右侧深蓝色大字 WIND。用晴空和分层草地表现空间感。内置图形文字，无音频。',
    ['晴空与分层草地、右侧深蓝 WIND','塔身固定、轮毂与三片叶片清晰','三叶片围绕同一中心持续旋转']),
  scene('holdout','theatre',720,540,15,'制作儿童剧院开场。红绒布从中间分开，聚光灯扫过舞台后照亮中央的三层蛋糕。三支蜡烛的火焰不同步跳动。幕布、灯光、蛋糕和火焰分别可编辑。',
    ['幕布展开与聚光顺序','蛋糕三层、三支蜡烛','火焰节奏独立'])
];
export const historical=scene('history','heart',1080,1920,59,'做59秒竖屏动画，纯深蓝背景，白色标题 HEART，底部粉色 PLAY，六个粉色圆形气泡独立轻微上下浮动，三列两行居中不重叠。全部用内置图形文字，不加音频，保留独立可编辑图层。',
  ['深蓝背景与白色 HEART','粉色 PLAY 文字','六个粉色气泡分两行、三列，分别起伏且不重叠']);
historical.settings.count=6;
