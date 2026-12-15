// Cubo: la cuarta mascota. Un cubo de 3×3 con cara que se resuelve y se vuelve a
// mezclar mientras las sesiones trabajan, y ronca cuando no hay ninguna. Cumple el mismo contrato que las otras (ver
// templario.js), sin clips: los giros y los gestos pasan en `userData.tick`.
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export function crearCubo(T) {
  const {PI,sin,cos,abs,min,max,sqrt}=Math;
  function group(parent){const item=new T.Group();parent.add(item);return item}
  function mesh(parent,geometry,material){const item=new T.Mesh(geometry,material);item.castShadow=true;parent.add(item);return item}
  // El cubo mide 3 de lado y está centrado. `root` lo lleva a la escala de la ventana;
  // `base` queda en el piso (para saltar y aplastarse desde ahí); `tilt` lo levanta, lo
  // gira de tres cuartos y lo inclina hacia vos para que se vea la cara de arriba; `toy`
  // lleva el balanceo.
  const root=new T.Group();root.name='Cubo';root.scale.setScalar(.31);root.position.set(.1,0,0);
  const base=group(root),tilt=group(base),toy=group(tilt),puzzle=group(toy),pivot=group(puzzle),face=group(toy),pieces=[];
  tilt.rotation.set(.24,-.49,0);face.position.z=1.56;
  const ALTO=2.12; // del piso al centro: flota apenas sobre su esquina más baja
  const plastic=(color,roughness=.31)=>new T.MeshPhysicalMaterial({color,roughness,clearcoat:.24,clearcoatRoughness:.24});
  const shell=plastic(0x10121b,.37),black=plastic(0x080b18,.23),white=plastic(0xf7fbff,.28),iris=plastic(0x173150,.23),shine=new T.MeshBasicMaterial({color:0xffffff});
  const sides=[['x',1,0xf02433],['x',-1,0xff6404],['y',1,0xffce00],['y',-1,0xf5f8ff],['z',1,0x0061ee],['z',-1,0x00bb62]].map(([axis,sign,color])=>({axis,sign,finish:plastic(color)}));
  const core=new RoundedBoxGeometry(.984,.984,.984,4,.091),tile=new RoundedBoxGeometry(.875,.875,.073,4,.036);
  for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++)for(let z=-1;z<=1;z++){
   if(!x&&!y&&!z)continue;
   const piece=mesh(puzzle,core,shell);piece.position.set(x,y,z);piece.userData.home=piece.position.clone();pieces.push(piece);
   for(const {axis,sign,finish} of sides){if(piece.position[axis]!==sign)continue;const sticker=mesh(piece,tile,finish);sticker.position[axis]=.498*sign;if(axis==='x')sticker.rotation.y=sign*Math.PI/2;if(axis==='y')sticker.rotation.x=-sign*Math.PI/2}
  }
  const sphere=new T.SphereGeometry(1,48,32);
  function oval(parent,mat,x,y,z,w,h,d){const item=mesh(parent,sphere,mat);item.position.set(x,y,z);item.scale.set(w,h,d);return item}
  const eyes=[];
  for(const sign of [-1,1]){
   const socket=group(face);socket.position.set(sign*.453,.118,0);socket.rotation.z=sign*-.052;
   oval(socket,shell,0,0,0,.437,.53,.158);oval(socket,white,0,0,.055,.405,.498,.207);
   const pupil=group(socket);pupil.position.z=.234;oval(pupil,iris,0,0,0,.234,.294,.083);oval(pupil,black,0,.008,.026,.206,.26,.079);oval(pupil,shine,-.074,.119,.103,.065,.073,.019);oval(pupil,shine,.084,-.095,.103,.029,.031,.011);
   eyes.push({sign,socket,pupil});
  }
  const smile=group(face);smile.position.set(0,-.588,.07);
  const arc=new T.CatmullRomCurve3([[-.265,.042,0],[-.148,-.06,0],[0,-.095,0],[.148,-.06,0],[.265,.042,0]].map(coords=>new T.Vector3(...coords)));
  mesh(smile,new T.TubeGeometry(arc,36,.043,12,false),black);for(const sign of [-1,1])oval(smile,black,sign*.265,.042,0,.043,.043,.043);

  // La cara de dormido, que reemplaza a la otra: párpados cerrados, la boca abierta
  // roncando, un hilo de baba que crece y gotea, y tres "Z" que suben flotando.
  const dormida=group(toy);dormida.position.z=1.567;dormida.visible=false;
  function stroke(parent,material,radius,points){const path=new T.CatmullRomCurve3(points.map(coords=>new T.Vector3(...coords)));mesh(parent,new T.TubeGeometry(path,36,radius,12,false),material);for(const point of [points[0],points.at(-1)])oval(parent,material,...point,radius,radius,radius)}
  const lids=[];
  for(const sign of [-1,1]){
   const lid=group(dormida);lid.position.set(sign*.477,.102,0);lids.push(lid);
   oval(lid,shell,0,0,0,.415,.292,.114);oval(lid,white,0,.006,.029,.382,.253,.117);
   stroke(lid,black,.042,[[-.302,.031,.109],[-.156,-.071,.14],[0,-.101,.145],[.156,-.071,.14],[.302,.031,.109]]);
   stroke(lid,black,.031,[[sign*.265,-.003,.108],[sign*.348,.019,.09],[sign*.409,.085,.056]]);
   stroke(lid,shell,.041,[[-.189,.414,.016],[0,.45,.019],[.178,.407,.016]]);
  }
  const lips=group(dormida);lips.position.set(.02,-.564,.022);
  oval(lips,black,0,0,.015,.292,.236,.087);oval(lips,plastic(0x4b1025,.66),0,0,.056,.247,.191,.061);oval(lips,plastic(0xff7785),-.02,-.11,.106,.157,.066,.029);
  const water=plastic(0x54dafa,.15);water.clearcoat=.9;water.transparent=true;water.opacity=.89;
  const pool=oval(dormida,water,.189,-.689,.155,.153,.089,.1);
  const stream=oval(dormida,water,.239,-.9,.18,.066,.3,.058),drop=group(dormida);oval(drop,water,0,0,0,.116,.147,.103);oval(drop,shine,-.035,.021,.097,.021,.051,.012);oval(drop,shine,.011,-.064,.096,.016,.016,.009);
  const letters=[];
  for(let index=0;index<3;index++){
   const canvas=document.createElement('canvas');canvas.width=canvas.height=192;const ctx=canvas.getContext('2d');ctx.textAlign='center';ctx.lineJoin='round';ctx.font='bold 148px Arial';ctx.lineWidth=16;ctx.strokeStyle='#192b53';ctx.fillStyle='#c8f4ff';ctx.strokeText('Z',96,148);ctx.fillText('Z',96,148);
   const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;const letter=new T.Sprite(new T.SpriteMaterial({map,transparent:true,depthWrite:false}));tilt.add(letter);letters.push(letter)
  }

  // Los giros. La secuencia es un ciclo de 28: 14 que lo resuelven y 14 que lo vuelven a
  // mezclar. `cursor` dice por dónde va (14 = resuelto) y puede avanzar o retroceder;
  // `done` es cuántos giros enteros lleva aplicados y `active`, si hay una capa a medio girar.
  const scramble=[['x',1,-1],['y',1,1],['z',1,-1],['x',-1,1],['y',-1,-1],['z',-1,1],['y',1,1],['x',1,1],['z',1,1],['y',-1,1],['x',-1,-1],['y',1,-1],['z',1,-1],['x',1,-1]];
  const solution=scramble.slice().reverse().map(([axis,layer,direction])=>[axis,layer,-direction]);
  const moves=[...solution,...scramble];
  let cursor=0,done=0,active=false,hold=0;
  function begin([axis,layer]){for(const piece of pieces)if(piece.position[axis]===layer)pivot.add(piece)}
  function release(){pivot.rotation.set(0,0,0);for(const piece of [...pivot.children])puzzle.add(piece)}
  /** Deja aplicado entero el giro de la capa que está en `pivot` (`sign` -1 lo deshace). */
  function apply([axis,,direction],sign){
    pivot.rotation.set(0,0,0);pivot.rotation[axis]=sign*direction*PI/2;
    for(const piece of [...pivot.children]){piece.position.applyQuaternion(pivot.quaternion).round();piece.quaternion.premultiply(pivot.quaternion).normalize();puzzle.add(piece)}
    pivot.rotation.set(0,0,0);
  }
  function forward(){if(!active)begin(moves[done]);apply(moves[done],1);active=false;done++}
  /** Lleva el cubo a `cursor` y devuelve el giro en curso y cuánto sobresale (0 a 1). */
  function seek(){
    if(cursor>=28){while(done<28)forward();done=0;cursor-=28}
    const index=min(27,Math.floor(cursor)),fraction=cursor-index;
    while(done<index)forward();
    while(done>index){if(active){release();active=false}done--;begin(moves[done]);apply(moves[done],-1)}
    if(!fraction){if(active){release();active=false}return {axis:'',layer:0,direction:0,lift:0}}
    if(!active){begin(moves[done]);active=true}
    const [axis,layer,direction]=moves[done],progress=min(1,fraction*1.18),ease=progress*progress*(3-2*progress);
    pivot.rotation[axis]=direction*PI*.5*ease;
    return {axis,layer,direction,lift:sin(ease*PI)};
  }
  for(const move of scramble){begin(move);apply(move,1)} // arranca mezclado

  /** Avanza los giros según el ánimo. */
  function advance(delta,mood){
    const rate=cursor<14?1/.735:1/.29;
    if(mood==='working'){
      // Lo resuelve, se queda un momento mirándolo, lo mezcla y vuelve a empezar.
      if(hold>0){hold-=delta;return}
      const before=cursor;cursor+=delta*rate;
      if(before<14&&cursor>=14){cursor=14;hold=.9}
      else if(cursor>=28){cursor=28;hold=.6}
      return;
    }
    hold=0;
    // Al terminar una sesión lo resuelve de un tirón, por el camino más corto.
    if(mood==='cheer'){cursor=cursor<14?min(14,cursor+delta*9):max(14,cursor-delta*9);return}
    // En cualquier otro ánimo termina el giro que estaba haciendo y se queda quieto.
    if(cursor%1)cursor=min(Math.ceil(cursor),cursor+delta*rate);
  }

  // Cuánto pesa cada gesto, de 0 a 1; el cambio de uno a otro es gradual.
  const gestos={duerme:0,festeja:0,alerta:0};
  let previous=null;
  root.userData.tick=(time,mood)=>{
    const delta=previous===null?0:min(.1,max(0,time-previous)),rate=previous===null?1:min(1,delta*5);previous=time;
    advance(delta,mood);
    const {axis,layer,direction,lift}=seek();
    const metas={duerme:mood==='sleep',festeja:mood==='cheer'&&cursor===14,alerta:mood==='alert'};
    for(const name in gestos)gestos[name]+=((metas[name]?1:0)-gestos[name])*rate;
    const {duerme,festeja,alerta}=gestos,despierto=1-duerme;
    // Flota y se balancea; festejando salta, avisando salta más corto y se sacude.
    base.position.y=.9*festeja*abs(sin(time*5))+.35*alerta*abs(sin(time*9));
    const alto=1+.08*festeja*sin(time*10+1.2)+.05*alerta*sin(time*18)+.02*duerme*sin(time*1.4);
    base.scale.set(1/sqrt(alto),alto,1/sqrt(alto));
    // Dormido se apoya, se ladea y respira hondo.
    const phase=time*PI/2.4,breath=sin(phase);
    tilt.position.y=ALTO+.1*sin(time*1.8)*despierto+(-.115+.06*breath)*duerme;
    toy.rotation.x=(.042+.024*breath)*duerme;
    toy.rotation.y=.058*sin(time*.72)*despierto+.12*alerta*sin(time*22)+.022*sin(phase)*duerme;
    toy.rotation.z=.032*sin(time*1.45)*despierto+.105*festeja*sin(time*9)+.05*alerta*sin(time*19)+(-.135+.025*cos(phase))*duerme;
    // Al dormirse cierra los ojos y, ya cerrados, pasa a la cara de dormido.
    const dormido=duerme>.5;
    face.visible=!dormido;dormida.visible=dormido;
    for(const letter of letters)letter.visible=dormido;
    if(dormido){
      const progress=(time/4.8+.57)%1,fade=min(1,(duerme-.5)*4);
      lips.scale.set(1-.072*breath,1+.158*breath,1);for(const lid of lids)lid.scale.y=.96+.04*breath;
      const growth=min(1,progress/.82),fall=max(0,(progress-.82)/.18),length=.14+.72*growth*growth;
      const stretch=length*(1-min(1,fall*5))+.084*min(1,fall*5);
      stream.position.set(.216-.067*stretch,-.69-stretch*.5,.182+.022*stretch);stream.rotation.z=-.133;stream.scale.set(.078-.029*growth,stretch*.5+.037,.059);
      drop.position.set(.216-.134*length-.101*fall*fall,-.69-length-.76*fall*fall,.184+.044*length+.046*fall*fall);
      drop.scale.setScalar((.56+.55*growth)*(1-max(0,(fall-.41)/.59)));pool.scale.y=.089+.013*breath;
      letters.forEach((letter,index)=>{const age=(time/4.8+index/3+.12)%1,size=.36+.45*age;letter.position.set(1.39+.71*age+.06*sin(age*6),1.39+1.11*age,.63);letter.scale.set(size,size,1);letter.material.opacity=fade*min(1,age*7,(1-age)*6);letter.material.rotation=.22*cos(age*6)});
    }
    // La cara: sonríe más al festejar y se preocupa al avisar; la boca y los ojos se
    // corren cuando gira la capa que tienen debajo.
    smile.scale.set(1+.25*festeja,(1+.68*festeja)*(1-1.9*alerta),1);
    smile.position.z=.067+(axis==='y'&&layer===-1?.41*lift:0);
    const blink=Math.pow(max(0,cos(time*1.8+2.1)),105);
    for(const {sign,socket,pupil} of eyes){
      socket.position.z=axis==='x'&&sign===layer?.57*lift:0;
      socket.scale.y=(1-.935*blink)*(1-.93*min(1,duerme*2))*(1+.15*alerta);
      pupil.position.x=-sign*.024+.044*sin(time*1.08)*despierto+lift*(axis==='x'?layer*.093:direction*.04);
      pupil.position.y=.016+.079*festeja+lift*(axis==='y'?layer*.105:.009);
    }
  };
  root.animations=[];
  return root;
}
