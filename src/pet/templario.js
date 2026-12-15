// Templario: la primera mascota. Todo el modelo es código (geometría, texturas,
// tela y animaciones), sin archivos de arte.
//
// Contrato de una mascota: una función que recibe THREE y devuelve un Object3D parado
// sobre y = 0, de unos 1,8 de alto y ya orientado hacia la cámara (+z), con:
//   animations:     un clip en bucle por cada ánimo de `ANIMOS` (ver stage.js), con ese
//                   mismo nombre. Un clip puede mostrar u ocultar partes del modelo.
//   userData.tick:  opcional; se llama en cada cuadro con el tiempo en segundos y el
//                   ánimo, para lo que no se puede expresar en un clip (fuego, chispas).
//                   Una mascota puede no traer clips y animarse entera desde acá.
//   userData.escena(ánimo): opcional; un nombre para lo que se ve en ese ánimo. Entre
//                   dos ánimos de distinta escena el cambio se hace con un zoom, en
//                   lugar de fundir una animación con la otra.
//
// El templario son dos figuras que se turnan: una de pie (trabaja, festeja, avisa) y
// otra sentada junto a una fogata (descansa). Comparten texturas y materiales.

export function crearTemplario(THREE) {
  const {sin,cos,PI,abs,pow}=Math, circle=2*PI;
  let seed=457;
  const noise=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296-.5);
  function relief(kind,repeat){
    const size=256, pixels=new Uint8Array(size*size*4), heights=new Float32Array(size*size);
    for(let row=0;row<size;row++)for(let col=0;col<size;col++){
      const offset=row*size+col;
      const radius=Math.hypot(((col+8*(Math.floor(row/16)%2))%16-8)/7,(row%16-8)/6);
      heights[offset]=kind==='mail'?3*Math.exp(-((radius-.8)**2)*24):kind==='linen'?.25*sin(col*PI/2)*cos(row*PI/4)+.21*sin(row*PI/2)*sin(col*PI/4)+noise()*.14:kind==='hide'?noise()*.36+.45*sin(row*.39+sin(col*.28)):noise()*.065+.04*sin(row*2.6+sin(col*.05));
    }
    for(let offset=0;offset<heights.length;offset++){
      const normal=new THREE.Vector3(heights[offset]-heights[(offset+1)%65536],heights[(offset+size)%65536]-heights[offset],1).normalize();
      pixels.set([127.5*(1+normal.x),127.5*(1+normal.y),127.5*(1+normal.z),255],4*offset);
    }
    const map=new THREE.DataTexture(pixels,size,size);map.wrapS=map.wrapT=THREE.RepeatWrapping;map.repeat.set(...repeat);map.generateMipmaps=true;map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;map.needsUpdate=true;return map;
  }
  const weave=relief('linen',[4,3]),grain=relief('hide',[2,1]),brushed=relief('steel',[2,1]);
  const finish=(color,metalness,roughness,normalMap=null)=>new THREE.MeshStandardMaterial({color,metalness,roughness,normalMap,side:THREE.DoubleSide});
  const steel=finish(0x818989,.79,.36,brushed),edge=finish(0xd6d9d8,.83,.28),gold=finish(0xb18a4c,.75,.4,brushed),dark=finish(0x39424a,.7,.5),black=finish(0x090909,0,1),mail=finish(0x535960,.68,.41,relief('mail',[4,2])),linen=finish(0xd6c6a7,0,.93,weave),red=finish(0x911827,0,.87,weave),wine=finish(0x581824,0,.9,weave),leather=finish(0x3d241a,.01,.65,grain);
  function mesh(parent,geometry,material,x=0,y=0,z=0){const item=new THREE.Mesh(geometry,material);parent.add(item);item.position.set(x,y,z);item.castShadow=item.receiveShadow=true;return item}
  function gem(parent,material,x,y,z,width,height=width,depth=width){const item=mesh(parent,new THREE.SphereGeometry(1,width>4?24:12,width>4?14:8),material,x,y,z);item.scale.set(width,height,depth);return item}
  function surface(parent,material,cols,rows,point){
    const positions=[],uv=[],indices=[];
    for(let row=0;row<=rows;row++)for(let col=0;col<=cols;col++){
      const index=row*(cols+1)+col;positions.push(...point(col/cols,row/rows));uv.push(col/cols,row/rows);
      if(row&&col)indices.push(index-cols-2,index-cols-1,index,index-cols-2,index,index-1);
    }
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setIndex(indices);geometry.computeVertexNormals();return mesh(parent,geometry,material);
  }
  function shell(parent,material,profile,fold=0){
    const path=new THREE.CatmullRomCurve3(profile.map(([height,width,depth])=>new THREE.Vector3(width,height,depth)));
    return surface(parent,material,64,profile.length*3,(across,along)=>{const angle=(across-.5)*circle,point=path.getPoint(along),pleat=fold*(sin(13*angle+along)+.4*sin(21*angle-along*3));return [(point.x+pleat)*sin(angle),point.y,(point.z+pleat)*cos(angle)]});
  }
  function ring(parent,material,x,y,z,top,bottom,height,depth=1){const item=mesh(parent,new THREE.CylinderGeometry(top,bottom,height,48),material,x,y,z);item.scale.z=depth;return item}
  function plate(parent,material,x,y,z,points,depth=1,bevel=.2){const shape=new THREE.Shape(points.map(pair=>new THREE.Vector2(...pair)));return mesh(parent,new THREE.ExtrudeGeometry(shape,{depth,bevelSize:bevel,bevelThickness:bevel,bevelSegments:3}),material,x,y,z)}
  const box=(parent,material,x,y,z,width,height,depth)=>plate(parent,material,x,y,z-depth/2,[[-width/2,-height/2],[width/2,-height/2],[width/2,height/2],[-width/2,height/2]],depth,.15);
  function cross(parent,y,z,size){const points=[];for(let side=0;side<4;side++){const angle=side*PI/2;for(const [horizontal,vertical] of [[-.27,1],[.27,1],[.16,.42],[.19,.19],[.42,.16]])points.push([size*(horizontal*cos(angle)+vertical*sin(angle)),size*(vertical*cos(angle)-horizontal*sin(angle))])}return plate(parent,red,0,y,z,points,.25,.04)}
  // Pigmento y desgaste en las mismas coordenadas que la prenda.
  function dye(emblem){
    const width=emblem?1024:512,height=512,bytes=new Uint8Array(width*height*4);
    for(let row=0;row<height;row++)for(let col=0;col<width;col++){
      const across=col/width,along=row/height,angle=(across-.5)*circle;
      const horizontal=abs(angle*21),vertical=abs(52*along-30);
      const grain=noise(),cloud=sin(col*.047+sin(row*.041)*2)+cos(row*.026+cos(col*.021)*3)+sin(row*.14+col*.09);
      const fleck=grain*.26+cloud*.05;
      const ink=emblem&&((vertical<13&&horizontal<2+2.4*pow(vertical/13,3)+fleck)||(horizontal<11.8&&vertical<2+2.2*pow(horizontal/11.8,3)+fleck));
      const pigment=ink?[139,27,31]:[215,201,171];
      const dirt=pow(1-along,emblem?5:3)*(.26+.08*cloud)+.05*abs(sin(13*angle+along*4));
      const light=.99-dirt+grain*.09+cloud*.015+.016*sin(col*2.4)*cos(row*1.7);
      for(let channel=0;channel<3;channel++)bytes[(row*width+col)*4+channel]=Math.min(255,Math.max(0,pigment[channel]*light+(ink&&grain>.455?24:0)));
      bytes[(row*width+col)*4+3]=255;
    }
    const map=new THREE.DataTexture(bytes,width,height);map.colorSpace=THREE.SRGBColorSpace;map.generateMipmaps=true;map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;map.needsUpdate=true;
    const cloth=linen.clone();cloth.color.set(0xffffff);cloth.map=map;return cloth;
  }
  const tunic=dye(true),skirt=dye(false);

  // `sentado` cambia la cadera y los faldones (caen sobre los muslos) y deja la figura
  // en su pose de descanso. Sus piezas llevan el sufijo "_s", así las animaciones de
  // una figura no mueven a la otra.
  function figura(sentado){
  const tag=sentado?'_s':'';
  const root=new THREE.Group();root.name=sentado?'Sentado':'DePie';root.scale.setScalar(.01);
  function joint(parent,name,x,y,z){const node=new THREE.Group();parent.add(node);node.name=name+tag;node.position.set(x,y,z);return node}
  const hips=joint(root,'Pelvis',0,90,0),body=joint(hips,'Torso',0,8,0);
  const chest=surface(body,tunic,128,52,(across,along)=>{
    const angle=(across-.5)*circle,front=Math.max(0,cos(angle)),waist=1-along;
    const pinch=Math.exp(-((along-.16)**2)*65),shoulder=Math.exp(-((along-.83)**2)*37);
    const folds=(.33+waist*.6)*sin(12*angle+along*3+sin(5*angle))+ .28*cos(21*angle-along*6)+pinch*.73*sin(49*along+5*cos(angle*3));
    const width=18.2+5.7*along+1.6*shoulder-9*along**12+folds;
    const depth=14.6+2.6*sin(PI*along)+front*1.8*shoulder-4*along**7+folds;
    return [width*sin(angle),52*along-3*shoulder*sin(angle)**2+pinch*.8*cos(6*angle),depth*cos(angle)];
  });chest.name='Sobrevesta'+tag;
  shell(body,mail,[[42,24,16],[47,23,17],[51,16,14],[56,12,12],[63,11,11]]);
  const cape=joint(body,'Capa',0,49,-14);cape.rotation.x=.24;
  function drape(across,along){
    const fall=1-along,angle=(across-.5)*PI,edge=abs(2*across-1);
    const fold=sin(angle*12+1.8*fall+.62*cos(5*angle))+.42*sin(21*angle-2*fall);
    return [sin(angle*.89)*(22+15*fall)+fall**2*6+fold*1.1,-112*fall+fall**3*(11*edge**3+1.9*sin(7*angle)+.6*sin(angle*27))-3*edge,-4+14*edge**2-7*sin(PI*fall)+(1.5+2.4*fall)*fold];
  }
  const mantle=surface(cape,wine,108,44,drape);mantle.name='Manto'+tag;
  for(const sign of [-1,1]){
    const clasp=joint(body,sign===1?'BrocheL':'BrocheR',sign*17,45,12);clasp.rotation.y=sign*.54;
    gem(clasp,gold,0,0,0,2.8,2.8,.86);gem(clasp,dark,0,0,.74,2.13,2.13,.46);gem(clasp,gold,0,0,1.14,1.2,1.2,.5);
    surface(body,wine,22,25,(across,along)=>{const angle=along*PI;return [sign*(17+across*7+2*sin(angle)),44+8*sin(angle)-across*3+.6*sin(13*across),15*cos(angle)-2+sin(14*across)]});
  }
  if(sentado)gem(hips,mail,0,0,0,20,12,17);
  else shell(hips,mail,[[-29,26,20],[-5,21,15],[11,18,14]],.5);
  let hem;
  if(sentado){
    hem=surface(hips,skirt,88,38,(across,along)=>{
      const angle=across*circle,fall=1-along,front=Math.max(0,cos(angle)),width=19+14*fall;
      const forward=Math.min(1,front*2.6),length=fall*(49+2*sin(angle*13));
      const horizontal=(width*sin(angle)+Math.sign(PI-angle)*fall**2*2);
      const height=9-36*fall*(1-forward)+forward*(4*sin(fall*PI)-11*fall**6-4*Math.exp(-(horizontal**2)/58)*fall)-1.2*sin(11*angle+fall*3)*fall;
      return [horizontal,height,16*cos(angle)+forward*length*.69+sin(13*angle+fall)*fall];
    });hem.name='Faldones'+tag;
  }else{
    hem=surface(hips,skirt,128,44,(across,along)=>{
      const fall=1-along,angle=across*circle,split=angle+Math.sign(PI-angle)*fall**2*.16;
      const wrinkle=(.6+fall)*sin(11*angle+fall+sin(3*angle))+.4*sin(22*angle-2*fall);
      return [(19+8*fall+wrinkle)*sin(split),9-51*fall+fall**4*(2*sin(angle*5)+.55*cos(angle*21)+4*cos(angle)**8),(16+6*fall+wrinkle)*cos(split)];
    });hem.name='Faldones'+tag;
  }
  ring(hips,leather,0,9,0,21,22,7,.96);box(hips,gold,0,9,21,9,6,1);box(hips,leather,0,9,21.7,7,4,.6);box(hips,gold,1,9,22,5,.55,.6);
  for(let index=-4;index<=4;index++)if(index)gem(hips,gold,21.6*sin(index*.32),9,20.8*cos(index*.32),.58);
  const head=joint(body,'Yelmo',0,53.5,1.2);
  head.scale.set(.94,.94,.97);
  shell(head,steel,[[1,10.8,12],[3,11.6,13],[13,12.6,14.4],[16,12.8,14.5]]);
  ring(head,black,0,17,0,12.55,12.55,3.3,1.14);
  shell(head,steel,[[18.2,12.9,14.7],[24,12.7,14],[28,11.7,13],[29,10,11],[29.5,.01,.01]]);
  for(const [height,radius] of [[2,11.5],[16,12.95],[18.6,13],[27.6,12.1]])ring(head,height===18.6?gold:edge,0,height,0,radius,radius,.68,1.14);
  surface(head,gold,12,24,(across,along)=>{const angle=(across-.5)*(.19+.22*along**7);return [13*sin(angle),1+27*along,(15.2-2.3*(2*along-1)**2)*cos(angle)+.24]});
  for(let index=0;index<20;index++){const angle=index*PI/10;gem(head,gold,12.55*sin(angle),26,13.75*cos(angle),.39)}
  for(const height of [4,14,20,25])gem(head,edge,0,height,15.5-2.3*((height-14)/13)**2,.42);
  for(const sign of [-1,1]){
    for(let row=0;row<3;row++)for(let col=0;col<5;col++){const angle=sign*(.28+.158*col+.075*(row%2)),height=6+row*2.85;gem(head,black,(11.65+height*.084)*sin(angle),height,(13.16+height*.098)*cos(angle),.56,.74,.56)}
    const suffix=sign<0?'R':'L';
    const leg=joint(hips,'Pierna'+suffix,sign*10,0,sign*1.8);
    ring(leg,mail,0,-21,0,10,7.8,42);
    const knee=joint(leg,'Rodilla'+suffix,0,-41,0);
    shell(knee,steel,[[-38,5.6,6],[-31,5.8,6.3],[-16,7.9,8],[-9,7.8,7.9],[-4,7,7]]);
    for(const height of [-31,-12])ring(knee,leather,0,height,0,height===-31?6.3:8.2,height===-31?6.3:8.2,2.4,1.06);
    gem(knee,dark,0,0,0,8.4,9,8.5);gem(knee,steel,0,0,5,8.6,8,6);gem(knee,gold,sign*8,0,5,1.1);
    ring(knee,leather,0,-38,0,6.5,7,10);gem(knee,leather,0,-42,4,7.3,6,13.5);gem(knee,dark,0,-47,5,7.5,2,14);
    for(let layer=0;layer<4;layer++)gem(knee,steel,0,-40-layer*1.28,4+layer*3.1,7.2,5-layer*.45,5.6);
    const arm=joint(body,'Brazo'+suffix,sign*24,44,1);arm.rotation.z=sign*.13;
    ring(arm,mail,0,-16,0,8.9,7.3,32);gem(arm,steel,0,0,0,11,10,13);
    for(let layer=0;layer<3;layer++){
      const radius=11.6-layer*1.05,base=-5-layer*4.3;
      shell(arm,steel,[[base,radius,radius*1.15],[base+3,radius-.4,radius*1.12],[base+6,radius-2,radius]]);
      ring(arm,layer?edge:gold,0,base,0,radius+.15,radius+.15,.65,1.16);
      gem(arm,gold,0,base+2,radius*1.14,.65);
    }
    const elbow=joint(arm,'Codo'+suffix,0,-30,0);elbow.rotation.x=sign<0?-.32:-.85;
    gem(elbow,dark,0,0,0,7.1);gem(elbow,steel,sign*4,0,-2,5,7.8,7);
    shell(elbow,steel,[[-24,5,5],[-17,5.3,5.4],[-6,7.4,7.5],[-3,7,7]]);
    ring(elbow,gold,0,-23,0,5.5,5.5,1.1);gem(elbow,leather,0,-29,0,5.6,7,5.4);
    for(let finger=0;finger<4;finger++)gem(elbow,leather,0,-26-finger*2.45,3,5,1.5,2.6);
    gem(elbow,leather,-sign*4,-28,3,2.6,4,2.6);
  }
  const shield=joint(root.getObjectByName('CodoL'+tag),'Escudo',7,-36,11);shield.rotation.x=.85;shield.rotation.y=.23;shield.scale.setScalar(.91);
  const outline=[[-26,28],[0,34],[26,28],[25,-6],[18,-24],[0,-41],[-18,-24],[-25,-6]];
  for(const [finish,scale,offset] of [[dark,1,0],[gold,.97,3],[linen,.89,4]])plate(shield,finish,0,0,offset,outline.map(pair=>pair.map(value=>value*scale)),offset?1:3);
  cross(shield,2,5.5,18);for(const [left,up] of outline)gem(shield,edge,left*.93,up*.93,4.4,1);
  const sword=joint(root.getObjectByName('CodoR'+tag),'Espada',0,-30,0);sword.rotation.set(-.16,0,-.13);
  ring(sword,leather,0,0,0,2.3,2.3,28);gem(sword,gold,0,15,0,4);box(sword,gold,0,-12,0,25,3,4);
  plate(sword,edge,0,-13,-1,[[-3.6,0],[3.6,0],[2.5,-54],[0,-65],[-2.5,-54]],2);
  plate(sword,steel,0,-13,1.3,[[0,0],[3.3,0],[2.3,-54],[0,-64]],.1,.02);
  shield.traverse(item=>{if(!item.isMesh)return;const position=item.geometry.attributes.position;for(let index=0;index<position.count;index++){const horizontal=position.getX(index)*item.scale.x+item.position.x;position.setZ(index,position.getZ(index)+(3-horizontal**2*.009)/item.scale.z)}item.geometry.computeVertexNormals()});
  function deform(item,offset){
    const geometry=item.geometry,base=geometry.attributes.position,uv=geometry.attributes.uv;
    geometry.morphAttributes.position=[];geometry.morphAttributes.normal=[];
    for(const direction of [-1,1]){
      const altered=base.clone();
      for(let index=0;index<base.count;index++){
        const delta=offset(uv.getX(index),uv.getY(index),direction,base.getX(index),base.getZ(index));
        altered.setXYZ(index,base.getX(index)+delta[0],base.getY(index)+delta[1],base.getZ(index)+delta[2]);
      }
      const temporary=new THREE.BufferGeometry();temporary.setIndex(geometry.index);temporary.setAttribute('position',altered);temporary.computeVertexNormals();
      geometry.morphAttributes.position.push(altered);geometry.morphAttributes.normal.push(temporary.attributes.normal);
    }
    item.updateMorphTargets();
  }
  deform(mantle,(across,along,direction)=>{const fall=1-along;return [direction*fall**2*5,fall**3*(1.6+sin(11*across)),fall**1.7*(direction*5*sin(8*across+along*4)-3)]});
  deform(hem,(across,along,direction,x,z)=>{
    const fall=1-along,side=Math.tanh(x*.26),front=Math.tanh(z*.22),swing=-side*direction;
    return [direction*fall*.75,fall**2*(2+2*swing*front),fall**1.45*(swing*12+front*3+3)];
  });
  deform(chest,(across,along,direction,x,z)=>[direction*x*.009*sin(PI*along),direction*.52*along,direction*.68*sin(PI*along)*Math.max(0,z/16)]);
  if(sentado){
    // Sentado en el tronco, con el escudo y la espada apoyados a los lados.
    hips.position.y=52.3;body.rotation.x=.255;head.rotation.x=.19;
    cape.rotation.x=.13;
    const mantlePos=mantle.geometry.attributes.position;
    for(let index=0;index<mantlePos.count;index++){
      const fall=-mantlePos.getY(index)/112;
      mantlePos.setY(index,-99*fall);mantlePos.setZ(index,mantlePos.getZ(index)-17*Math.exp(-((fall-.64)**2)*16));
    }
    mantle.geometry.computeVertexNormals();
    for(const side of [-1,1]){
      const suffix=side<0?'R':'L',part=name=>root.getObjectByName(name+suffix+tag);
      const thigh=part('Pierna');thigh.position.z=0;thigh.rotation.set(-1.49,side*.29,0,'YXZ');
      part('Rodilla').rotation.x=1.54;
      part('Brazo').rotation.set(-.74,0,side*.025);
      part('Codo').rotation.set(-.69,-side*.53,0,'YXZ');
    }
    root.add(shield,sword);shield.position.set(72,36,15);shield.rotation.set(-.26,.26,-.12);sword.position.set(-59,73,3);sword.rotation.set(-.32,.18,-.19);
  }
  root.traverse(item=>{
    if(!item.isMesh || !item.material.normalMap)return;
    const geometry=item.geometry;
    if(!geometry.index)geometry.setIndex(Array.from({length:geometry.attributes.position.count},(_,index)=>index));
    geometry.computeTangents();
    const {tangent,normal}=geometry.attributes;
    const axis=new THREE.Vector3(),direction=new THREE.Vector3();
    for(let index=0;index<tangent.count;index++){
      if(direction.fromBufferAttribute(tangent,index).lengthSq()>.99)continue;
      axis.fromBufferAttribute(normal,index);
      direction.set(abs(axis.x)<.9?1:0,abs(axis.x)<.9?0:1,0).cross(axis).normalize();
      tangent.setXYZW(index,direction.x,direction.y,direction.z,1);
    }
  });
  return {root,hips,mantle,hem,chest};
  }

  const todo=new THREE.Group();todo.name='Templario';
  const {root:dePie,hips,mantle,hem,chest}=figura(false);
  dePie.rotation.y=-.22;todo.add(dePie);
  const descanso=new THREE.Group();descanso.name='Descanso';descanso.rotation.y=-.45;descanso.visible=false;todo.add(descanso);
  descanso.add(figura(true).root);
  // Cada clip dice cuál de las dos figuras se ve mientras dura.
  const turno=parado=>[new THREE.BooleanKeyframeTrack('DePie.visible',[0],[parado]),new THREE.BooleanKeyframeTrack('Descanso.visible',[0],[!parado])];

  // ── De pie ──
  // Cada animación es un ciclo que vuelve al punto de partida. Las funciones de la pose
  // reciben el seno y el coseno de la fase; las de `lado`, además, el signo del lado
  // (-1 = derecha, la de la espada; 1 = izquierda, la del escudo).
  //   tela:  peso de las deformaciones del manto, los faldones y la sobrevesta (-1 a 1)
  //   giros: rotación [x, y, z] de las articulaciones del eje del cuerpo
  //   lado:  lo mismo para pierna, rodilla, brazo y codo de cada lado
  //   salto: altura extra sobre el piso, en centímetros
  function cycle(name,duration,{tela,giros,lado,salto}){
    const tracks=[],times=Array.from({length:33},(_,index)=>duration*index/32);
    const sample=callback=>times.flatMap(time=>{const phase=time/duration*2*Math.PI;return callback(Math.sin(phase),Math.cos(phase))});
    function clothTrack(item,signal){tracks.push(new THREE.NumberKeyframeTrack(item.name+'.morphTargetInfluences',times,sample((sine,cosine)=>{const weight=signal(sine,cosine);return [Math.max(0,-weight),Math.max(0,weight)]})))}
    clothTrack(mantle,tela.manto);
    clothTrack(hem,tela.faldones);
    clothTrack(chest,tela.sobrevesta);
    function rotate(part,pose){tracks.push(new THREE.QuaternionKeyframeTrack(part+'.quaternion',times,sample((sine,cosine)=>new THREE.Quaternion().setFromEuler(new THREE.Euler(...pose(sine,cosine))).toArray())))}
    tracks.push(new THREE.VectorKeyframeTrack('Pelvis.position',times,sample(()=>[0,90,0])));
    for(const [part,pose] of Object.entries(giros))rotate(part,pose);
    for(const sign of [-1,1])for(const [part,pose] of Object.entries(lado))rotate(part+(sign<0?'R':'L'),(sine,cosine)=>pose(sign,sine,cosine));
    const clip=new THREE.AnimationClip(name,duration,tracks);
    {
      // La altura de la pelvis sale de la pose: el pie más bajo queda apoyado en el piso.
      const mixer=new THREE.AnimationMixer(dePie);
      mixer.clipAction(clip).play();
      const heights=times.map(time=>{
        mixer.setTime(time);dePie.updateMatrixWorld(true);
        return hips.position.y-100*Math.min(...['RodillaL','RodillaR'].map(name=>new THREE.Box3().setFromObject(dePie.getObjectByName(name),true).min.y));
      });
      mixer.stopAllAction();mixer.uncacheRoot(dePie);
      const lift=salto?sample((sine,cosine)=>[salto(sine,cosine)]):null;
      heights.forEach((height,index)=>tracks[3].values[index*3+1]=height+(lift?lift[index]:0));
    }
    clip.tracks.push(...turno(true));
    return clip;
  }
  const quieto={
    Pierna:sign=>[-.046+sign*.045,sign*.105,sign*.035],
    Rodilla:sign=>[.075-sign*.034,0,0],
  };
  const dePieClips=[
    // Algún agente trabajando: marcha en el lugar.
    cycle('working',1,{
      tela:{manto:(sine,cosine)=>.84*cosine-.25*sine,faldones:sine=>sine,sobrevesta:(sine,cosine)=>.25*cosine},
      giros:{
        Torso:(sine,cosine)=>[.045+.012*cosine,.11*sine,.033*cosine],
        Yelmo:(sine,cosine)=>[.044+.015*cosine,-.086*sine,-.015*cosine],
        Capa:(sine,cosine)=>[.32+.052*cosine,.03*sine,.012*cosine],
      },
      lado:{
        Pierna:(sign,sine)=>[sign*.39*sine-.1,sign*.105,sign*.035],
        Rodilla:(sign,sine,cosine)=>[.12+.61*Math.max(0,-sign*cosine),0,0],
        Brazo:(sign,sine)=>[-sign*.19*sine+(sign<0?.05:-.09),sign*.07,sign*(.139+.01*sine)],
        Codo:sign=>[sign<0?-.32:-.85,0,0],
      },
    }),
    // Un agente está bloqueado esperándote: agita la espada y salta.
    cycle('alert',1.1,{
      tela:{manto:(sine,cosine)=>.7*cosine,faldones:sine=>.5*sine,sobrevesta:sine=>sine},
      giros:{
        Torso:(sine,cosine)=>[-.04,.1*sine,.03*cosine],
        Yelmo:sine=>[-.1,-.08*sine,0],
        Capa:(sine,cosine)=>[.26+.06*cosine,.04*sine,0],
      },
      lado:{
        ...quieto,
        Brazo:(sign,sine,cosine)=>sign<0?[-2.6,0,-.1+.35*cosine]:[-.3,.07,.139],
        Codo:(sign,sine)=>[sign<0?-.3+.15*sine:-.95,0,0],
      },
      salto:sine=>12*Math.max(0,sine),
    }),
    // Un agente terminó y todavía no lo viste: espada en alto.
    cycle('cheer',1.8,{
      tela:{manto:(sine,cosine)=>.5*cosine,faldones:sine=>.15*sine,sobrevesta:sine=>sine},
      giros:{
        Torso:sine=>[-.03,0,.05*sine],
        Yelmo:sine=>[-.06,.05*sine,0],
        Capa:sine=>[.2+.02*sine,0,0],
      },
      lado:{
        ...quieto,
        Brazo:(sign,sine)=>sign<0?[-2.75+.08*sine,0,-.2]:[-.6,.07,.139],
        Codo:sign=>[sign<0?-.2:-.95,0,0],
      },
    }),
  ];

  // ── Descanso: sentado en un tronco, junto a la fogata ──
  // Respira (tres veces por ciclo) y, despierto, pasea la mirada; dormido deja caer
  // la cabeza. El resto de la pose es fija.
  function reposo(name,duration,dormido){
    const tracks=[],times=Array.from({length:49},(_,index)=>duration*index/48);
    const sample=callback=>times.flatMap(time=>callback(time/duration*circle));
    const rotate=(part,pose)=>tracks.push(new THREE.QuaternionKeyframeTrack(part+'_s.quaternion',times,sample(phase=>new THREE.Quaternion().setFromEuler(new THREE.Euler(...pose(phase))).toArray())));
    const breath=phase=>sin(3*phase);
    rotate('Torso',phase=>[(dormido?.3:.255)+.009*breath(phase),0,0]);
    rotate('Yelmo',phase=>dormido?[.5+.03*breath(phase),-.1,.09]:[.21+.021*breath(phase)+.024*sin(phase),-.27+.041*sin(phase+1),.034]);
    rotate('Capa',phase=>[.13,0,.008*sin(2*phase)]);
    tracks.push(new THREE.NumberKeyframeTrack('Sobrevesta_s.morphTargetInfluences',times,sample(phase=>[0,.5+.5*breath(phase)])));
    return new THREE.AnimationClip(name,duration,[...tracks,...turno(false)]);
  }

  let chance=410;
  const rand=()=>((chance=Math.imul(1664525,chance)+1013904223>>>0)/4294967296);
  const put=(parent,object,x,y,z)=>{parent.add(object);object.position.set(x,y,z);return object};
  const prop=(parent,geometry,material,x,y,z)=>{const item=put(parent,new THREE.Mesh(geometry,material),x,y,z);item.receiveShadow=true;return item};
  const matte=color=>new THREE.MeshStandardMaterial({color,roughness:.96});
  function canvas(size){const element=document.createElement('canvas');element.width=element.height=size;return element.getContext('2d')}
  function texture(context){const map=new THREE.CanvasTexture(context.canvas);map.colorSpace=THREE.SRGBColorSpace;return map}
  const bark=(()=>{
    const ctx=canvas(256);ctx.fillStyle='#513a2b';ctx.fillRect(0,0,256,256);
    for(let index=0;index<9500;index++){const x=rand()*256,y=rand()*256;ctx.fillStyle=rand()<.52?'rgba(15,10,7,.32)':'rgba(183,151,107,.17)';ctx.fillRect(x,y,rand()*2,rand()*24)}
    const map=texture(ctx);map.wrapS=map.wrapT=THREE.RepeatWrapping;
    return new THREE.MeshStandardMaterial({map,bumpMap:map,bumpScale:.014,roughness:1});
  })();
  const wood=matte(0x967254);
  function log(parent,x,y,z,length,radius,yaw,material=bark){const item=prop(parent,new THREE.CylinderGeometry(radius,radius*1.04,length,22),[material,wood,wood],x,y,z);item.rotation.set(0,yaw,PI/2,'YXZ');item.castShadow=true;return item}
  // El tronco donde está sentado, con los anillos del corte a la vista.
  const seat=1.6;
  log(descanso,0,.205,-.065,seat,.211,0);
  for(let index=1;index<10;index++){const ring=prop(descanso,new THREE.TorusGeometry(.018*index,.0025,4,42),bark,seat/2+.001,.205,-.065);ring.rotation.y=PI/2}

  // La fogata, a su izquierda: piedras, leños carbonizados, brasas, llama y chispas.
  const fogata=put(descanso,new THREE.Group(),1.1,0,-.35);fogata.scale.setScalar(.62);
  const stone=new THREE.DodecahedronGeometry(1,0),stones=[0x474341,0x645e54,0x837971,0x383335].map(matte);
  function rock(x,z,radius){const item=prop(fogata,stone,stones[Math.floor(rand()*4)],x,radius*.31,z);item.scale.set(radius,radius*(.5+rand()*.45),radius*.92);item.rotation.set(rand(),rand()*6,rand());return item}
  for(let index=0;index<14;index++){const angle=index*PI/7;rock(.48*sin(angle),.48*cos(angle),.117+rand()*.039)}
  const charcoal=matte(0x211814);prop(fogata,new THREE.CylinderGeometry(.435,.44,.028,48),charcoal,0,.014,0);
  for(let index=0;index<7;index++){const angle=index*2.4;log(fogata,.12*sin(angle),.065+.023*index,.12*cos(angle),.56,.054,angle,charcoal).castShadow=false}
  const ember=new THREE.MeshBasicMaterial({color:0xff5612});
  for(let index=0;index<40;index++){const angle=rand()*6.28,radius=rand()*.38;const coal=rock(radius*sin(angle),radius*cos(angle),.012+rand()*.036);coal.position.y+=rand()*.098;coal.material=ember}
  const fire=put(fogata,new THREE.PointLight(0xff893d,4,5,1.85),0,.5,0);
  const glowContext=canvas(128),gradient=glowContext.createRadialGradient(64,64,0,64,64,64);gradient.addColorStop(0,'#fff');gradient.addColorStop(.21,'rgba(255,190,92,.47)');gradient.addColorStop(1,'rgba(255,89,22,0)');glowContext.fillStyle=gradient;glowContext.fillRect(0,0,128,128);
  const fuzzy=texture(glowContext);
  const glow=put(fogata,new THREE.Sprite(new THREE.SpriteMaterial({map:fuzzy,color:0xff9140,blending:THREE.NormalBlending,depthWrite:false,opacity:.48})),0,.34,0);glow.scale.set(1.08,.98,1);
  const flame=new THREE.ShaderMaterial({transparent:true,depthWrite:false,blending:THREE.NormalBlending,uniforms:{time:{value:0}},vertexShader:`varying vec2 coord;void main(){coord=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
fragmentShader:`varying vec2 coord;uniform float time;
float hash(vec2 p){return fract(sin(dot(p,vec2(21.23,77.31)))*41683.13);}
float noise(vec2 p){vec2 a=floor(p),b=fract(p);b=b*b*(3.-2.*b);return mix(mix(hash(a),hash(a+vec2(1,0)),b.x),mix(hash(a+vec2(0,1)),hash(a+1.),b.x),b.y);}
void main(){float y=coord.y,x=coord.x-.5;vec2 p=vec2(x*7.,y*4.-time*2.9);float n=noise(p)+.47*noise(2.2*p+time)+.2*noise(5.1*p);x+=y*.105*sin(10.*y-time*4.)+.09*(n-.82);float heat=.81-y-abs(x)*2.15+(n-.86)*.78;float alpha=smoothstep(.0,.23,heat)*smoothstep(.0,.145,y)*(1.-smoothstep(.67,1.,y));vec3 color=mix(vec3(1.,.066,.003),vec3(1.,.56,.045),smoothstep(.08,.53,heat));color+=vec3(.33,.58,.56)*smoothstep(.53,.88,heat);gl_FragColor=vec4(color,alpha);}`});
  // La llama es un plano: se lo gira para que mire siempre a la cámara.
  const blaze=prop(fogata,new THREE.PlaneGeometry(1.18,.98),flame,0,.55,0);blaze.rotation.y=-descanso.rotation.y;blaze.receiveShadow=false;
  const sparks=Array.from({length:24},()=>{const item=put(fogata,new THREE.Sprite(new THREE.SpriteMaterial({map:fuzzy,color:0xffb34e,blending:THREE.NormalBlending,depthWrite:false})),0,0,0);item.scale.set(.019,.048,1);return item});

  // El fuego no es un ciclo: tiembla, y las chispas suben, con el reloj.
  todo.userData.tick=time=>{
    if(!descanso.visible)return;
    const heat=6.2+.66*sin(time*13)+.54*sin(time*7.1)+.24*sin(time*31);
    fire.intensity=heat*.65;fire.position.x=.053*sin(time*8);glow.material.opacity=heat*.068;flame.uniforms.time.value=time;
    sparks.forEach((spark,index)=>{const age=(time*(.32+.12*cos(index))+index*.618)%1;spark.position.set(.18*sin(index*19)+age*(.24+.14*sin(time*2+index)),.19+age*(.56+1.04*sin(index)**2),.18*cos(index*11)+.06*sin(time*2+index));spark.material.opacity=sin(age*PI)**2});
  };

  todo.animations=[
    ...dePieClips,
    // Sesiones abiertas, ninguna trabajando ni esperándote: descansa junto al fuego.
    reposo('idle',13.2,false),
    // Sin sesiones en curso: se duerme sentado.
    reposo('sleep',16,true),
  ];
  todo.userData.escena=mood=>mood==='idle'||mood==='sleep'?'descanso':'dePie';
  return todo;
}
