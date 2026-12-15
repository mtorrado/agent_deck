// Programador: la segunda mascota. Un desarrollador en su escritorio, con una PC de
// las de antes y un monitor donde se va escribiendo el código. Cumple el mismo contrato
// que el templario (ver templario.js), pero sin clips: se anima cuadro a cuadro en
// `userData.tick`, que recibe el ánimo y lleva cada gesto suavemente a su lugar.
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export function crearProgramador(T) {
  // Todo el modelo está en sus propias unidades (el programador sentado mide unas 3,4);
  // `root` lo lleva a la escala de la ventana y lo pone de tres cuartos.
  const root=new T.Group();root.name='Programador';root.scale.setScalar(.44);root.rotation.y=-.31;root.position.set(.54,0,0);
  const scene=new T.Group();root.add(scene);
  const {PI,sin,cos}=Math,material=(color,roughness=.6,metalness=0)=>new T.MeshStandardMaterial({color,roughness,metalness});
  const bone=material(0xede3c9),trim=material(0xb4ac9a),ink=material(0x161b2c,.36),navy=material(0x253659),blue=material(0x237d8c),aqua=material(0x51d5bf),skin=material(0xf2a271),pink=material(0xd87056),shirt=material(0xf4f8ff),collar=material(0xd1def1),tie=material(0xd7293e),hair=material(0x472119),lock=material(0x6a3420),brown=material(0x974c2c),oak=material(0xdf9153),sole=material(0x29303f),metal=material(0x889ba5,.34,.4),white=new T.MeshBasicMaterial({color:0xffffff}),led=new T.MeshBasicMaterial({color:0x54ffae});
  function add(parent,item,x=0,y=0,z=0){parent.add(item);item.position.set(x,y,z);return item}
  const group=(parent,...coords)=>add(parent,new T.Group(),...coords);
  function shape(parent,geo,mat,...coords){const item=add(parent,new T.Mesh(geo,mat),...coords);item.castShadow=item.receiveShadow=true;return item}
  function box(parent,mat,x,y,z,w,h,d,r=.025){return shape(parent,new RoundedBoxGeometry(w,h,d,2,r),mat,x,y,z)}
  const sphere=new T.SphereGeometry(1,32,22);
  function oval(parent,mat,x,y,z,w,h=w,d=w){const item=shape(parent,sphere,mat,x,y,z);item.scale.set(w,h,d);return item}
  function tube(parent,mat,radius,...points){const path=new T.CatmullRomCurve3(points.map(point=>new T.Vector3(...point)));return shape(parent,new T.TubeGeometry(path,24,radius,10,false),mat)}
  function bar(parent,mat,start,end,radius,tip=radius){const from=new T.Vector3(...start),to=new T.Vector3(...end),center=from.clone().lerp(to,.5);const item=shape(parent,new T.CylinderGeometry(tip,radius,from.distanceTo(to),28),mat,...center.toArray());item.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),to.sub(from).normalize());return item}
  function patch(parent,mat,points,depth=.03){const path=new T.Shape(points.map(point=>new T.Vector2(...point)));return shape(parent,new T.ExtrudeGeometry(path,{depth,bevelSize:.012,bevelThickness:.012,bevelSegments:3}),mat)}
  const desk=group(scene,-1.17,1.55,0);
  box(desk,brown,0,-.09,0,3.34,.18,2.62,.07);box(desk,oak,0,0,0,3.38,.14,2.66,.065);
  for(const side of [-1,1]){for(const depth of [-1,1]){box(desk,brown,side*1.46,-.82,depth*1.11,.18,1.48,.18);box(desk,ink,side*1.46,-1.49,depth*1.11,.2,.12,.2)}box(desk,oak,0,-.265,side*1.11,2.86,.23,.13)}
  const pc=group(desk,-1.18,.08,.02);pc.rotation.y=.45;
  box(pc,bone,0,.795,0,.64,1.59,1.04,.07);box(pc,trim,0,.83,.519,.57,1.41,.045);
  for(const height of [1.37,1.17]){box(pc,bone,0,height,.553,.51,.17,.05);box(pc,ink,0,height+.02,.581,.405,.028,.013);box(pc,trim,.154,height-.039,.59,.082,.031,.012)}
  for(let row=0;row<7;row++)box(pc,ink,0,.235+row*.057,.548,.414,.024,.018);
  oval(pc,blue,0,.824,.553,.098,.098,.035);oval(pc,led,0,.824,.586,.035,.035,.009);
  const monitor=group(desk,.15,.07,-.43);monitor.rotation.y=.54;
  box(monitor,trim,0,.064,0,1.08,.125,.66,.055);box(monitor,bone,0,.22,-.07,.43,.32,.3,.06);box(monitor,trim,0,.957,-.24,1.71,1.23,.62,.15);box(monitor,bone,0,.96,.075,2.02,1.456,.34,.094);box(monitor,ink,0,1,.246,1.864,1.176,.04,.04);
  for(let index=0;index<4;index++)box(monitor,trim,.46+index*.091,.323,.249,.065,.03,.025);oval(monitor,led,.854,.327,.25,.024,.024,.014);
  const keyboard=group(desk,1.02,.075,.345);keyboard.rotation.y=1.32;
  box(keyboard,trim,0,.035,0,1.35,.072,.53);box(keyboard,bone,0,.073,0,1.34,.06,.51);
  for(let row=0;row<5;row++)for(let col=0;col<14;col++){if(row===4&&col>3&&col<10)continue;const space=row===4&&col===3;box(keyboard,row===0&&col===0?tie:col===13?blue:shirt,(col-6.5+(space?3:0))*.09,.119,(row-2)*.091,space?.622:.079,.055,.078,.012)}
  tube(desk,ink,.015,[.76,.12,.3],[.43,.09,.69],[-.22,.095,.45],[-.65,.117,-.34]);
  box(desk,navy,1.04,.084,-.67,.67,.025,.55);oval(desk,bone,1.03,.148,-.67,.18,.085,.107);oval(desk,ink,.95,.219,-.67,.04,.017,.015);
  const mug=group(desk,-.38,.07,1.02);bar(mug,blue,[0,0,0],[0,.34,0],.146,.169);oval(mug,ink,0,.342,0,.147,.009,.147);tube(mug,blue,.028,[.124,.27,0],[.265,.255,0],[.264,.118,0],[.124,.081,0]);
  const chair=group(scene,1.38,0,.25);bar(chair,metal,[0,.13,0],[0,.94,0],.081);box(chair,blue,0,.91,0,.99,.19,1.04,.09);
  for(let index=0;index<5;index++){const angle=index*PI*.4,x=.58*sin(angle),z=.58*cos(angle);bar(chair,ink,[0,.22,0],[x,.112,z],.069,.05);oval(chair,ink,x,.085,z,.099,.087,.088)}
  box(chair,ink,.47,1.32,0,.09,.98,.22);box(chair,blue,.49,1.63,0,.2,.74,1.01,.095).rotation.z=-.12;
  for(const side of [-1,1]){const knee=[.535,.984,.25+side*.35],ankle=[.44+side*.12,.257,.25+side*.38];bar(scene,navy,[1.36,1.085,.25+side*.19],knee,.19,.136);oval(scene,navy,...knee,.144);bar(scene,navy,knee,ankle,.144,.104);oval(scene,sole,ankle[0]-.094,.145,ankle[2],.273,.143,.145);box(scene,ink,ankle[0]-.094,.056,ankle[2],.5,.064,.273,.03)}

  const torso=group(scene,1.32,1.13,.25);torso.rotation.y=-1.15;
  oval(torso,navy,0,-.024,0,.419,.18,.346);oval(torso,shirt,0,.48,.062,.451,.637,.338);oval(torso,shirt,0,.787,.098,.508,.296,.288);oval(torso,ink,0,.077,.021,.407,.076,.327);
  bar(torso,skin,[0,.88,.13],[0,1.41,.245],.139,.121);
  for(const side of [-1,1]){const flap=patch(torso,collar,[[0,.91],[side*.228,1.04],[side*.299,.926],[side*.142,.745]]);flap.position.z=.385;flap.rotation.y=side*.28}
  patch(torso,tie,[[-.044,.735],[-.109,.213],[0,.085],[.109,.213],[.044,.735]]).position.z=.409;box(torso,tie,0,.79,.433,.148,.146,.099,.04).rotation.z=.785;
  const pocket=box(torso,collar,-.293,.563,.316,.174,.184,.039);pocket.rotation.y=-.52;
  const head=group(torso,0,1.596,.23);head.rotation.order='YXZ';
  oval(head,skin,0,.064,0,.523,.622,.487);oval(head,skin,0,-.205,.079,.441,.422,.412);oval(head,skin,0,-.448,.141,.311,.197,.29);
  const eyes=[],pupils=[];
  for(const side of [-1,1]){
   oval(head,skin,side*.505,-.043,.003,.125,.181,.098);oval(head,pink,side*.545,-.048,.075,.056,.102,.026);
   const eye=group(head,side*.218,.039,.431);eyes.push(eye);oval(eye,shirt,0,0,0,.176,.194,.086);
   const pupil=group(eye,0,-.008,.083);pupils.push(pupil);oval(pupil,lock,0,0,0,.078,.094,.029);oval(pupil,ink,0,.002,.019,.057,.072,.023);oval(pupil,white,-.022,.039,.04,.019);
   const rim=new T.Shape();const wide=.223,tall=.198,radius=.076;
   rim.moveTo(-wide+radius,tall);rim.lineTo(wide-radius,tall);rim.quadraticCurveTo(wide,tall,wide,tall-radius);rim.lineTo(wide,-tall+radius);rim.quadraticCurveTo(wide,-tall,wide-radius,-tall);rim.lineTo(-wide+radius,-tall);rim.quadraticCurveTo(-wide,-tall,-wide,-tall+radius);rim.lineTo(-wide,tall-radius);rim.quadraticCurveTo(-wide,tall,-wide+radius,tall);
   const path=rim.getSpacedPoints(72).map(point=>new T.Vector3(point.x,point.y,0));path.pop();const frame=shape(head,new T.TubeGeometry(new T.CatmullRomCurve3(path,true),80,.035,10,true),ink,side*.258,.043,.535);frame.rotation.y=side*.16;
   tube(head,ink,.024,[side*.475,.142,.493],[side*.523,.125,.224],[side*.532,.09,-.016]);
   tube(head,hair,.026,[side*.099,.297,.423],[side*.237,.34,.388],[side*.379,.302,.299]);
   for(let spot=0;spot<3;spot++)oval(head,pink,side*(.245+spot*.039),-.211+.021*(spot%2),.428-.031*spot,.012);
  }
  tube(head,ink,.032,[-.066,.074,.564],[0,.095,.57],[.066,.074,.564]);oval(head,skin,0,-.115,.522,.103,.106,.151);
  function smileLayer(width,mat,teeth){
   const geometry=new T.PlaneGeometry(1,1,40,7),coords=geometry.attributes.position;
   for(let index=0;index<coords.count;index++){
   const horizontal=coords.getX(index)*2,vertical=coords.getY(index)+.5,x=horizontal*width;
   const top=-.319+.063*(x/.19)**2;
   const y=top-(teeth?.006+.045*vertical:.104*(1-horizontal**2)*vertical);
   const z=.079+.412*Math.sqrt(Math.max(0,1-(x/.441)**2-((y+.205)/.422)**2));
   coords.setXYZ(index,x,y,z+(teeth?.009:.005));
   }
   geometry.computeVertexNormals();mat.side=T.DoubleSide;shape(head,geometry,mat);
  }
  smileLayer(.19,material(0x66251e),false);smileLayer(.123,material(0xfff6db),true);
  oval(head,hair,0,.365,-.089,.56,.416,.494);oval(head,hair,0,.084,-.283,.47,.436,.281);
  for(const side of [-1,1])oval(head,hair,side*.472,.213,.028,.082,.252,.228).rotation.x=-.28;
  for(let index=0;index<6;index++){const tuft=oval(head,index%3===1?lock:hair,-.19+.066*index,.514+.042*index,.328-.047*index,.427-.018*index,.123,.16);tuft.rotation.z=.38-.038*index;tuft.rotation.y=-.2}
  oval(head,hair,.384,.467,.199,.154,.285,.157).rotation.z=.54;
  const hands=[];
  for(const side of [-1,1]){
   const shoulder=[1.28,2.012,.26+side*.415],elbow=[.926,1.699,.3+side*.538],wrist=[.105,1.823,.34+side*.319];
   bar(scene,shirt,shoulder,[1.079,1.814,.29+side*.51],.181,.142);oval(scene,shirt,...shoulder,.181);bar(scene,skin,[1.115,1.851,.29+side*.51],elbow,.103,.092);oval(scene,skin,...elbow,.093);bar(scene,skin,elbow,wrist,.098,.071);
   const palm=group(scene,...wrist);oval(palm,skin,-.077,.011,0,.157,.072,.115);const fingers=[];
   for(let index=0;index<4;index++){const finger=group(palm,-.154,.014,(index-1.5)*.053);oval(finger,skin,-.066,0,0,.094,.034,.029);fingers.push(finger)}
   oval(palm,skin,-.083,-.013,-side*.097,.092,.04,.042).rotation.y=-side*.52;hands.push({palm,fingers,side});
  }


  const display=document.createElement('canvas');display.width=512;display.height=320;const context=display.getContext('2d');context.scale(.5,.5);const map=new T.CanvasTexture(display);map.colorSpace=T.SRGBColorSpace;map.anisotropy=8;
  const panel=shape(monitor,new T.PlaneGeometry(1.79,1.106),new T.MeshBasicMaterial({map}),0,1,.269);panel.castShadow=false;
  const source=`const app = new Scene();
const speed = 0.02;

function update(time) {
  cube.rotation.y += speed;
  cube.position.x =
    Math.sin(time) * 2;
  app.render(camera);
}

function animate(t) {
  update(t / 1000);
  requestAnimationFrame(
    animate
  );
}

animate(0);`;
  let last='';
  // Avisos a pantalla completa: un color de fondo, un símbolo grande y una línea de texto.
  function notice(background,color,symbol,message){
    context.fillStyle=background;context.fillRect(0,0,1024,640);context.fillStyle=color;context.textAlign='center';
    context.font='bold 300px monospace';context.fillText(symbol,512,360);context.font='bold 64px monospace';context.fillText(message,512,520);
    context.textAlign='left';map.needsUpdate=true;
  }
  // `mood` decide qué muestra el monitor: código que avanza (trabajando), el archivo
  // quieto (en reposo), apagado (dormido) o un aviso.
  function drawCode(time,mood){
   const typing=mood==='working',count=typing?Math.min(source.length,128+Math.floor(time%12*18)):source.length,blink=time%1<.57,flash=time%.8<.4;
   const key=mood==='alert'?'alert:'+flash:mood==='cheer'||mood==='sleep'?mood:count+':'+blink;if(key===last)return;last=key;
   if(mood==='alert')return notice(flash?'#a81c2c':'#6d1220','#ffe9ec','!','TE ESPERAN');
   if(mood==='cheer')return notice('#0f4a37','#c9ffe6','✓','LISTO');
   if(mood==='sleep')return notice('#070b16','#1d2a47','','z z z');
   const lines=source.slice(0,count).split('\n'),start=Math.max(0,lines.length-9);
   function rect(color,x,y,width,height){context.fillStyle=color;context.fillRect(x,y,width,height)}
   function text(color,content,x,y){context.fillStyle=color;context.fillText(content,x,y)}
   rect('#101930',0,0,1024,640);rect('#243254',0,0,1024,67);rect('#52e1bf',0,0,295,5);context.font='bold 34px monospace';text('#ffd477','JS',29,46);text('#f2f4ff','main.js',102,46);text('#8ae3db','</>',913,46);
   context.font='bold 48px monospace';const advance=context.measureText('M').width;
   for(let index=start;index<lines.length;index++){
   let offset=105;const y=124+57*(index-start);if(index===lines.length-1)rect('#203254',0,y-43,1024,56);text('#778bb2',String(index+1).padStart(2),18,y);
   for(const word of lines[index].match(/\w+|./g)||[]){const color=/^(const|function|new)$/.test(word)?'#ff8ad5':/^\d/.test(word)?'#ffbd78':/^(Scene|update|animate|render|sin|requestAnimationFrame)$/.test(word)?'#ffdf74':/^(cube|app|speed|camera|time|rotation|position)$/.test(word)?'#63e3ee':'#e1edff';text(color,word,offset,y);offset+=advance*word.length}
   if(blink&&index===lines.length-1)rect('#6dffb5',offset,y-39,6,48);
   }
   rect('#146368',0,593,1024,47);context.font='bold 29px monospace';text('#efffff','⑂ main     ✓ 0 errors',25,626);text('#efffff','JavaScript',808,626);map.needsUpdate=true;
  }

  // La luz del monitor sobre la cara.
  add(scene,new T.PointLight(0x86eaff,1.38,3),.022,2.63,.15);

  // Cuánto pesa cada gesto, de 0 a 1. Cada ánimo fija a dónde tienden; el cambio de
  // uno a otro es gradual, así no hay saltos.
  const gestos={teclea:0,mira:0,duerme:0,festeja:0,alerta:0};
  const metas={
    working:{teclea:1},
    idle:{},
    sleep:{duerme:1},
    cheer:{mira:1,festeja:1},
    alert:{mira:1,alerta:1},
  };
  let previous=null;
  root.userData.tick=(time,mood)=>{
    const delta=previous===null?1:Math.min(.1,time-previous);previous=time;
    const meta=metas[mood]??metas.idle,rate=Math.min(1,delta*5);
    for(const name in gestos)gestos[name]+=((meta[name]??0)-gestos[name])*rate;
    const {teclea,mira,duerme,festeja,alerta}=gestos;
    drawCode(time,mood);
    // Cada tanto levanta la vista hacia vos; si festeja o avisa, te mira todo el tiempo.
    const gaze=Math.max(mira,Math.pow((1+cos(time*PI/6))*.5,9)*(1-duerme)),typing=teclea*(1-gaze*.89);
    torso.rotation.z=.016*sin(time*2.6)*(1-duerme)+.03*alerta*sin(time*11);
    head.rotation.set(.12-.15*gaze+.021*sin(3*time)*(1-duerme)+.5*duerme+.03*duerme*sin(time*1.2)+.09*festeja*sin(time*7),.33+.78*gaze+.025*sin(time*1.5)+.1*alerta*sin(time*11),.042*sin(time*1.5)*(1-duerme),'YXZ');
    for(const eye of eyes)eye.scale.y=(1-.96*Math.pow(Math.max(0,cos(time*1.77+2)),130))*(1-.94*duerme)*(1+.12*alerta);
    for(const pupil of pupils){pupil.position.x=-.031+.055*gaze+.007*sin(time*6)*teclea;pupil.position.y=-.033+.044*gaze}
    for(const {palm,fingers,side} of hands){palm.position.y=1.82+.007*typing*sin(16*time+side);palm.position.x=.105+.032*teclea*sin(4*time+side);fingers.forEach((finger,index)=>finger.rotation.z=.18+.19*typing*sin(17*time+index*2+side))}
  };
  root.animations=[];
  return root;
}
