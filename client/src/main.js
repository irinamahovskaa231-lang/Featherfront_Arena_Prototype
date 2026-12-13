import './style.css';
import * as THREE from 'three';
import { io } from 'socket.io-client';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';
const app = document.querySelector('#app');
let socket, scene, camera, renderer, clock, localChicken, players = new Map();
let playing = false, yaw = 0, pitch = 0, keys = {}, move = {x:0,z:0};
let myId = null, roomId = null, mode = 'sandbox', lastSend = 0;
let touchLook = false, lastTouch = null;

app.innerHTML = `
  <div id="menu" class="screen">
    <div class="topbar"><div class="brand"><span class="brandmark">✦</span><div><b>FEATHERFRONT</b><small>ARENA</small></div></div><div class="profile"><span id="nickLabel">Игрок</span><span class="coin">◆ 250</span></div></div>
    <div class="hero"><div class="hero-copy"><p class="eyebrow">ОНЛАЙН-АРЕНА · CROSS-PLATFORM</p><h1>ТВОЯ АРЕНА.<br><em>ТВОИ ПРАВИЛА.</em></h1><p class="muted">Исследуй мир, собирай команду и создавай собственные матчи.</p><div class="actions"><button id="quickPlay" class="primary">БЫСТРАЯ ИГРА</button><button id="showServers" class="secondary">СПИСОК КОМНАТ</button></div></div><div class="hero-art"><div class="glow"></div><div class="chicken-emoji">🐔</div><div class="float-tag">SEASON 01</div></div></div>
    <div class="menu-grid"><button data-mode="sandbox" class="tile selected"><b>01 / SANDBOX</b><span>Свободное исследование</span></button><button data-mode="battle" class="tile"><b>02 / BATTLE</b><span>Красные против синих</span></button><button data-mode="royale" class="tile"><b>03 / ROYALE</b><span>Каждый сам за себя</span></button></div>
    <div class="bottomnav"><button id="createRoom">＋ СОЗДАТЬ КОМНАТУ</button><button id="settings">⚙ НАСТРОЙКИ</button><span id="onlineCount">Подключение...</span></div>
  </div>
  <div id="servers" class="modal hidden"><div class="panel"><button class="close" data-close>×</button><p class="eyebrow">MULTIPLAYER</p><h2>Список комнат</h2><div id="roomList" class="room-list">Загрузка...</div><button id="refreshRooms" class="secondary wide">ОБНОВИТЬ</button></div></div>
  <div id="create" class="modal hidden"><div class="panel"><button class="close" data-close>×</button><p class="eyebrow">HOST MATCH</p><h2>Создать комнату</h2><label>Название<input id="roomName" maxlength="24" value="Новая арена"></label><label>Режим<select id="roomMode"><option value="sandbox">Sandbox</option><option value="battle">Battle</option><option value="royale">Battle Royale (прототип)</option></select></label><label>Карта<select id="roomMap"><option>Chicken Village</option><option>Desert City</option><option>Snow Island</option></select></label><label>Максимум игроков<select id="roomMax"><option>8</option><option>12</option><option>16</option></select></label><button id="confirmCreate" class="primary wide">СОЗДАТЬ И ВОЙТИ</button></div></div>
  <div id="game" class="hidden"><div class="hud"><div class="hud-left"><b id="roomTitle">ARENA</b><small id="roomMeta">SANDBOX</small></div><div class="hud-right"><span id="playerCount">1 игрок</span><button id="leave">ВЫЙТИ</button></div></div><div id="crosshair">＋</div><div id="hint">WASD — движение · мышь — обзор · ESC — курсор</div><div class="touch-ui"><div id="stick" class="stick"><div id="stickKnob"></div></div><div class="touch-buttons"><button id="jumpBtn">↑</button><button id="runBtn">RUN</button></div></div></div>
`;
const $ = s => document.querySelector(s);
function connect() {
  socket = io(SERVER_URL, { transports: ['websocket','polling'], reconnection: true });
  socket.on('connect', () => { myId = socket.id; $('#onlineCount').textContent = '● Онлайн: подключено'; socket.emit('rooms:list'); });
  socket.on('disconnect', () => $('#onlineCount').textContent = 'Нет соединения с сервером');
  socket.on('stats', s => $('#onlineCount').textContent = `● ${s.players} игроков онлайн`);
  socket.on('rooms:list', rooms => {
    $('#roomList').innerHTML = rooms.length ? rooms.map(r => `<div class="room"><div><b>${escapeHtml(r.name)}</b><small>${escapeHtml(r.mode.toUpperCase())} · ${escapeHtml(r.map)}</small></div><span>${r.players}/${r.maxPlayers}</span><button data-join="${r.id}" ${r.players>=r.maxPlayers?'disabled':''}>ВОЙТИ</button></div>`).join('') : '<p class="muted">Пока нет открытых комнат. Создай первую!</p>';
    document.querySelectorAll('[data-join]').forEach(b => b.onclick = () => joinRoom(b.dataset.join));
  });
  socket.on('room:joined', data => { roomId=data.room.id; mode=data.room.mode; startGame(data); });
  socket.on('room:error', msg => alert(msg));
  socket.on('player:joined', p => addRemote(p));
  socket.on('player:left', id => removeRemote(id));
  socket.on('players:state', list => list.forEach(p => { if(p.id!==myId) updateRemote(p); }));
  socket.on('player:state', p => { if(p.id!==myId) updateRemote(p); });
  socket.on('chat:message', m => console.log('chat',m));
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function joinRoom(id){ if(socket?.connected) socket.emit('room:join',{roomId:id,nick:$('#nickLabel').textContent}); }
function refreshRooms(){socket?.emit('rooms:list');}
$('#showServers').onclick=()=>{$('#servers').classList.remove('hidden');refreshRooms();};
$('#refreshRooms').onclick=refreshRooms;
$('#createRoom').onclick=()=>$('#create').classList.remove('hidden');
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('.modal').classList.add('hidden'));
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-mode]').forEach(x=>x.classList.remove('selected'));b.classList.add('selected');mode=b.dataset.mode;});
$('#confirmCreate').onclick=()=>{ if(!socket?.connected)return alert('Нет подключения к игровому серверу.'); socket.emit('room:create',{name:$('#roomName').value,mode:$('#roomMode').value,map:$('#roomMap').value,maxPlayers:Number($('#roomMax').value),nick:$('#nickLabel').textContent}); $('#create').classList.add('hidden'); };
$('#quickPlay').onclick=()=>{if(!socket?.connected)return alert('Сервер пока недоступен. Запусти backend.');socket.emit('room:quick',{mode,nick:$('#nickLabel').textContent});};
$('#leave').onclick=()=>{socket.emit('room:leave');roomId=null;playing=false;$('#game').classList.add('hidden');$('#menu').classList.remove('hidden');disposeGame();refreshRooms();};
$('#settings').onclick=()=>alert('Настройки графики и звука будут добавлены следующим этапом прототипа.');

function makeChicken(color=0xffc64b){
  const g=new THREE.Group(), mat=new THREE.MeshStandardMaterial({color,roughness:.8});
  const body=new THREE.Mesh(new THREE.SphereGeometry(.55,16,12),mat); body.scale.set(.8,1,1);body.position.y=.95;g.add(body);
  const head=new THREE.Mesh(new THREE.SphereGeometry(.38,16,12),mat);head.position.set(0,1.65,.12);g.add(head);
  const beak=new THREE.Mesh(new THREE.ConeGeometry(.15,.35,5),new THREE.MeshStandardMaterial({color:0xff7b27}));beak.rotation.x=Math.PI/2;beak.position.set(0,1.55,.52);g.add(beak);
  for(const x of [-.14,.14]){const eye=new THREE.Mesh(new THREE.SphereGeometry(.055,8,8),new THREE.MeshBasicMaterial({color:0x171717}));eye.position.set(x,1.72,.45);g.add(eye);}
  const comb=new THREE.Mesh(new THREE.SphereGeometry(.12,8,8),new THREE.MeshStandardMaterial({color:0xf04c52}));comb.position.set(0,2.02,.08);g.add(comb);
  for(const x of [-.22,.22]){const leg=new THREE.Mesh(new THREE.CylinderGeometry(.045,.055,.35,7),new THREE.MeshStandardMaterial({color:0xf18a32}));leg.position.set(x,.22,0);g.add(leg);}
  return g;
}
function buildMap(){
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(100,100),new THREE.MeshStandardMaterial({color:0x6a9c62,roughness:1}));ground.rotation.x=-Math.PI/2;ground.position.y=-.02;scene.add(ground);
  const grid=new THREE.GridHelper(100,50,0x557c50,0x7aaa68);grid.position.y=.005;scene.add(grid);
  const mat=new THREE.MeshStandardMaterial({color:0xd9a66a});
  for(let i=0;i<18;i++){const h=2+Math.random()*3;const b=new THREE.Mesh(new THREE.BoxGeometry(3,h,3),mat);b.position.set((Math.random()-.5)*45,h/2,(Math.random()-.5)*45);scene.add(b);}
  const trunkMat=new THREE.MeshStandardMaterial({color:0x79502f}),leafMat=new THREE.MeshStandardMaterial({color:0x347a46});
  for(let i=0;i<24;i++){let x=(Math.random()-.5)*80,z=(Math.random()-.5)*80;const t=new THREE.Mesh(new THREE.CylinderGeometry(.18,.25,1.6,7),trunkMat);t.position.set(x,.8,z);scene.add(t);const l=new THREE.Mesh(new THREE.SphereGeometry(1.05,8,7),leafMat);l.position.set(x,2,z);scene.add(l);}
}
function startGame(data){
  $('#menu').classList.add('hidden');$('#servers').classList.add('hidden');$('#game').classList.remove('hidden');
  $('#roomTitle').textContent=data.room.name;$('#roomMeta').textContent=data.room.mode.toUpperCase()+' · '+data.room.map;
  $('#playerCount').textContent=`${data.players.length} игрок(ов)`;
  initThree(); data.players.forEach(p=>{if(p.id!==myId)addRemote(p);});
}
function initThree(){
  scene=new THREE.Scene();scene.background=new THREE.Color(0x9bc8e8);scene.fog=new THREE.Fog(0x9bc8e8,35,100);
  camera=new THREE.PerspectiveCamera(72,innerWidth/innerHeight,.1,180);
  renderer=new THREE.WebGLRenderer({antialias:false,powerPreference:'high-performance'});renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.setSize(innerWidth,innerHeight);renderer.shadowMap.enabled=false;$('#game').prepend(renderer.domElement);
  scene.add(new THREE.HemisphereLight(0xffffff,0x66805c,2));const sun=new THREE.DirectionalLight(0xffffff,2);sun.position.set(20,35,15);scene.add(sun);
  buildMap();localChicken=makeChicken();scene.add(localChicken);localChicken.position.set(0,0,4);clock=new THREE.Clock();playing=true;animate();
}
function addRemote(p){if(!scene||players.has(p.id)||p.id===myId)return;const m=makeChicken(p.team==='blue'?0x5ca8ff:p.team==='red'?0xff6666:0xffc64b);m.position.set(p.x||0,0,p.z||0);scene.add(m);players.set(p.id,m);}
function updateRemote(p){let m=players.get(p.id);if(!m){addRemote(p);m=players.get(p.id);}if(m){m.position.x=THREE.MathUtils.lerp(m.position.x,p.x,.45);m.position.z=THREE.MathUtils.lerp(m.position.z,p.z,.45);m.rotation.y=p.yaw||0;}}
function removeRemote(id){const m=players.get(id);if(m){scene.remove(m);players.delete(id);}}
function animate(){
  if(!playing)return;requestAnimationFrame(animate);const dt=Math.min(clock.getDelta(),.05);
  let forward=(keys.KeyW?1:0)-(keys.KeyS?1:0)-move.z,side=(keys.KeyD?1:0)-(keys.KeyA?1:0)+move.x;
  const len=Math.hypot(forward,side)||1;forward/=len;side/=len;
  const speed=keys.ShiftLeft?9:5;const dx=(side*Math.cos(yaw)-forward*Math.sin(yaw))*speed*dt,dz=(side*Math.sin(yaw)+forward*Math.cos(yaw))*speed*dt;
  localChicken.position.x=THREE.MathUtils.clamp(localChicken.position.x+dx,-47,47);localChicken.position.z=THREE.MathUtils.clamp(localChicken.position.z+dz,-47,47);
  localChicken.rotation.y=yaw;camera.position.set(localChicken.position.x+Math.sin(yaw)*6,localChicken.position.y+4.5,localChicken.position.z+Math.cos(yaw)*6);camera.lookAt(localChicken.position.x,1.2,localChicken.position.z);
  if(socket?.connected && Date.now()-lastSend>50){lastSend=Date.now();socket.emit('player:move',{x:localChicken.position.x,z:localChicken.position.z,yaw});}
  renderer.render(scene,camera);
}
window.addEventListener('keydown',e=>{keys[e.code]=true;if(e.code==='Escape'&&renderer?.domElement)document.exitPointerLock?.();});
window.addEventListener('keyup',e=>keys[e.code]=false);
function bindLook(el){
  el.addEventListener('click',()=>{if(innerWidth>800)renderer?.domElement.requestPointerLock?.();});
  document.addEventListener('mousemove',e=>{if(document.pointerLockElement===renderer?.domElement){yaw-=e.movementX*.0035;}});
  el.addEventListener('touchstart',e=>{if(e.touches.length){touchLook=true;lastTouch={x:e.touches[0].clientX,y:e.touches[0].clientY};}},{passive:true});
  el.addEventListener('touchmove',e=>{if(touchLook&&lastTouch&&e.touches.length){let t=e.touches[0];yaw-=(t.clientX-lastTouch.x)*.006;lastTouch={x:t.clientX,y:t.clientY};}},{passive:true});
  el.addEventListener('touchend',()=>{touchLook=false;lastTouch=null;});
}
$('#game').addEventListener('click',e=>{if(e.target.tagName==='CANVAS')bindLookOnce();});
let lookBound=false;function bindLookOnce(){if(!lookBound&&renderer){lookBound=true;bindLook(renderer.domElement);}}
const stick=$('#stick'),knob=$('#stickKnob');stick.addEventListener('touchmove',e=>{const r=stick.getBoundingClientRect(),t=e.touches[0],cx=r.left+r.width/2,cy=r.top+r.height/2;let x=t.clientX-cx,y=t.clientY-cy,l=Math.hypot(x,y),max=35;if(l>max){x=x/l*max;y=y/l*max;}knob.style.transform=`translate(${x}px,${y}px)`;move={x:x/max,z:y/max};},{passive:true});
stick.addEventListener('touchend',()=>{move={x:0,z:0};knob.style.transform='translate(0,0)';});
$('#runBtn').ontouchstart=()=>keys.ShiftLeft=true;$('#runBtn').ontouchend=()=>keys.ShiftLeft=false;
$('#jumpBtn').onclick=()=>{if(localChicken)localChicken.position.y=.25;setTimeout(()=>{if(localChicken)localChicken.position.y=0;},220);};
function disposeGame(){if(renderer){renderer.dispose();renderer.domElement.remove();}scene=null;camera=null;renderer=null;players.clear();localChicken=null;lookBound=false;}
window.addEventListener('resize',()=>{if(camera&&renderer){camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);}});
connect();
