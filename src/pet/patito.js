// Patito de goma: la tercera mascota. El cuerpo es una sola superficie (una función de
// distancia pasada por "marching cubes"), así que no tiene partes que mover: se anima
// entero, flotando, saltando o sacudiéndose, y con los ojos. Cumple el mismo contrato
// que las otras (ver templario.js), sin clips: todo pasa en `userData.tick`.
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js";

export function crearPatito(T) {
  const {sin,cos,PI,sqrt,abs,max,min}=Math;
  // El modelo está en sus propias unidades, centrado, con la base en y = -1,011. `root`
  // lo lleva a la escala de la ventana; `pivot` queda en el piso (para aplastarlo y
  // hacerlo saltar desde ahí) y `duck` es el patito, apoyado sobre él.
  const root=new T.Group();root.name='Patito';root.scale.setScalar(.5);root.rotation.y=-.7;root.position.set(.12,0,0);
  const pivot=new T.Group(),duck=new T.Group(),pupils=[];root.add(pivot);pivot.add(duck);
  let seed=52;
  const grain=new Uint8Array(256*256);
  for(let index=0;index<grain.length;index++)grain[index]=(seed=Math.imul(1664525,seed)+1013904223>>>0)>>>24;
  const texture=new T.DataTexture(grain,256,256,T.RedFormat);texture.wrapS=texture.wrapT=T.RepeatWrapping;texture.repeat.set(9,9);texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter;texture.generateMipmaps=true;texture.needsUpdate=true;
  function vinyl(color,roughness){return new T.MeshPhysicalMaterial({color,roughness,clearcoat:.085,clearcoatRoughness:.42,ior:1.47,bumpMap:texture,bumpScale:.00085})}
  const yellow=vinyl(0xffbf0a,.427),orange=vinyl(0xff6008,.375),lower=vinyl(0xf85507,.4),mouth=vinyl(0xb63205,.48),eye=new T.MeshPhysicalMaterial({color:0x100b09,roughness:.235,clearcoat:.19,clearcoatRoughness:.14});
  function mesh(geometry,material){const item=new T.Mesh(geometry,material);item.castShadow=true;duck.add(item);return item}
  function oval(material,x,y,z,w,h,d){const item=mesh(new T.SphereGeometry(1,64,40),material);item.scale.set(w,h,d);item.position.set(x,y,z);return item}
  function blend(first,second,soft){const ratio=max(soft-abs(first-second),0);return min(first,second)-ratio*ratio/(4*soft)}
  const resolution=112,scale=1.65,body=new MarchingCubes(resolution,yellow,true,false,145000);body.isolation=0;body.scale.setScalar(scale);body.castShadow=true;duck.add(body);
  function field(x,y,z){
   const lateral=abs(x),back=-z-.77,tailY=y+.37;
   const belly=(sqrt((x/.91)**2+((y+.485)/.71)**2+((z+.107)/1.2)**2)-1)*.81;
   const crown=(sqrt((x/.725)**2+((y-.52)/.739)**2+((z-.465)/.756)**2)-1)*.72;
   const cheeks=(sqrt((x/.699)**2+((y-.32)/.472)**2+((z-.525)/.69)**2)-1)*.54;
   const tail=(sqrt((x/(.42-.26*back))**2+((.72*tailY-.694*back)/.292)**2+((.694*tailY+.72*back)/.85)**2)-1)*.32;
   let base=blend(blend(belly,tail,.195),blend(crown,cheeks,.117),.136);
   const along=-z-.11,up=y+.468-.155*along;
   const wing=(sqrt(((lateral-.717+.235*along*along)/.239)**2+(up/(.365-.134*along))**2+(along/.705)**2)-1)*.285;
   base=blend(base,wing,.054);
   return blend(-base,y+1.011,.086);
  }
  for(let layer=0;layer<resolution;layer++)for(let row=0;row<resolution;row++)for(let col=0;col<resolution;col++)body.field[col+resolution*(row+resolution*layer)]=field((2*col/resolution-1)*scale,(2*row/resolution-1)*scale,(2*layer/resolution-1)*scale);
  body.update();
  for(const sign of [-1,1]){
   const pupil=oval(eye,sign*.455,.589,1.044,.099,.108,.022);pupil.rotation.set(-.10,sign*.696,0,'YXZ');pupils.push(pupil);
  }
  function bill(material,width,thickness,offset,depth){
   const geo=new T.SphereGeometry(1,112,64),position=geo.attributes.position;
   for(let index=0;index<position.count;index++){
    const x=position.getX(index),y=position.getY(index),z=position.getZ(index),curve=.101*x*x+.043*z*z-.022*z;
    position.setXYZ(index,x*width*(1-.11*z),.301+curve+offset+y*thickness*(1-.36*z),1.196+z*depth-.042*x*x);
   }
   geo.computeVertexNormals();return mesh(geo,material);
  }
  bill(lower,.436,.085,-.043,.367);bill(mouth,.437,.016,-.015,.369);bill(orange,.452,.119,.051,.386);
  for(const sign of [-1,1]){const nostril=oval(mouth,sign*.137,.446,1.302,.023,.009,.034);nostril.rotation.z=sign*.14;nostril.rotation.x=.17}

  // Cuánto pesa cada gesto, de 0 a 1. Cada ánimo fija a dónde tienden; el cambio de
  // uno a otro es gradual, así no hay saltos.
  const gestos={trabaja:0,duerme:0,festeja:0,alerta:0};
  const metas={working:{trabaja:1},idle:{},sleep:{duerme:1},cheer:{festeja:1},alert:{alerta:1}};
  let previous=null;
  root.userData.tick=(time,mood)=>{
    const delta=previous===null?1:min(.1,time-previous);previous=time;
    const meta=metas[mood]??metas.idle,rate=min(1,delta*5);
    for(const name in gestos)gestos[name]+=((meta[name]??0)-gestos[name])*rate;
    const {trabaja,duerme,festeja,alerta}=gestos,despierto=1-duerme;
    // Siempre flota un poco, como en el agua; dormido, apenas.
    const flota=.3+.7*despierto;
    duck.position.y=1.011+.034*sin(time*1.93)*flota;
    duck.rotation.set(.036*sin(time*1.93)*flota+.2*duerme,.047*sin(time*.965)*flota,.029*sin(time*1.93+.55)*flota);
    // Trabajando nada de un lado a otro, meneándose; festejando salta; avisando salta
    // más corto y se sacude.
    const salto=.5*festeja*abs(sin(time*5))+.16*alerta*abs(sin(time*9));
    pivot.position.y=salto+.03*trabaja*abs(sin(time*6));
    pivot.rotation.set(.05*trabaja*sin(time*12),.3*trabaja*sin(time*1.3)+.3*festeja*sin(time*2.5)+.2*alerta*sin(time*22),.09*trabaja*sin(time*6)+.07*alerta*sin(time*19));
    // Se estira al subir y se aplasta al caer; dormido, respira.
    const alto=1+.1*festeja*sin(time*10+1.2)+.06*alerta*sin(time*18)+.025*duerme*sin(time*1.4);
    pivot.scale.set(1/sqrt(alto),alto,1/sqrt(alto));
    // Ojos: parpadea, los cierra al dormir y los abre grandes al avisar.
    const parpadeo=1-.92*Math.pow(max(0,cos(time*1.77+2)),130),abierto=parpadeo*(1-.9*duerme)*(1+.25*alerta);
    for(const pupil of pupils)pupil.scale.set(.099*(1+.2*alerta),.108*abierto,.022);
  };
  root.animations=[];
  return root;
}
