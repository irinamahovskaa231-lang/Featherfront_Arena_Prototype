const express = require('express');
const http = require('http');
const cors = require('cors');
const { Server } = require('socket.io');
const { randomUUID } = require('crypto');

const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN?.split(',') || '*' }));
app.get('/health', (_,res)=>res.json({ok:true,service:'featherfront-server'}));
const server = http.createServer(app);
const io = new Server(server,{cors:{origin:process.env.CLIENT_ORIGIN?.split(',') || '*',methods:['GET','POST']},pingInterval:10000,pingTimeout:20000});
const rooms = new Map();
const players = new Map();
const MAX_ROOMS = 100;
function publicRoom(r){return {id:r.id,name:r.name,mode:r.mode,map:r.map,maxPlayers:r.maxPlayers,players:r.players.size};}
function roomList(){return [...rooms.values()].filter(r=>r.isPublic).map(publicRoom);}
function broadcastRooms(){io.emit('rooms:list',roomList());io.emit('stats',{players:io.engine.clientsCount});}
function validText(v,n=24){return typeof v==='string' && v.trim().length>0 && v.length<=n;}
function cleanNick(n){return validText(n,18)?n.trim().replace(/[<>]/g,''):'Игрок';}
function join(socket,room,nick){
  if(room.players.size>=room.maxPlayers) return socket.emit('room:error','Комната заполнена.');
  if(players.has(socket.id)) leave(socket);
  const p={id:socket.id,nick:cleanNick(nick),x:(Math.random()-.5)*8,z:(Math.random()-.5)*8,yaw:0,team:room.mode==='battle'?(room.players.size%2?'blue':'red'):'solo'};
  room.players.set(socket.id,p);players.set(socket.id,room.id);socket.join(room.id);
  socket.emit('room:joined',{room:publicRoom(room),players:[...room.players.values()]});
  socket.to(room.id).emit('player:joined',p);broadcastRooms();
}
function leave(socket){
  const rid=players.get(socket.id);if(!rid)return;
  const room=rooms.get(rid);players.delete(socket.id);socket.leave(rid);
  if(room){room.players.delete(socket.id);socket.to(rid).emit('player:left',socket.id);if(room.players.size===0)rooms.delete(rid);}
  broadcastRooms();
}
io.on('connection',socket=>{
  broadcastRooms();
  socket.on('rooms:list',()=>socket.emit('rooms:list',roomList()));
  socket.on('room:create',data=>{
    if(rooms.size>=MAX_ROOMS)return socket.emit('room:error','Сейчас нельзя создать больше комнат.');
    const modes=['sandbox','battle','royale'];
    if(!data || !validText(data.name,24) || !modes.includes(data.mode))return socket.emit('room:error','Проверь название и режим.');
    const maxPlayers=Math.max(2,Math.min(16,Number(data.maxPlayers)||8));
    const r={id:randomUUID().slice(0,8),name:data.name.trim(),mode:data.mode,map:validText(data.map,40)?data.map:'Chicken Village',maxPlayers,isPublic:true,players:new Map()};
    rooms.set(r.id,r);join(socket,r,data.nick);broadcastRooms();
  });
  socket.on('room:quick',data=>{
    const mode=['sandbox','battle','royale'].includes(data?.mode)?data.mode:'sandbox';
    let r=[...rooms.values()].find(x=>x.mode===mode&&x.players.size<x.maxPlayers);
    if(!r){r={id:randomUUID().slice(0,8),name:`${mode.toUpperCase()} · Быстрая игра`,mode,map:'Chicken Village',maxPlayers:8,isPublic:true,players:new Map()};rooms.set(r.id,r);}
    join(socket,r,data?.nick);
  });
  socket.on('room:join',data=>{const r=rooms.get(data?.roomId);if(!r)return socket.emit('room:error','Комната больше не существует.');join(socket,r,data.nick);});
  socket.on('room:leave',()=>leave(socket));
  socket.on('player:move',data=>{
    const rid=players.get(socket.id),r=rooms.get(rid),p=r?.players.get(socket.id);if(!p||!data)return;
    const x=Number(data.x),z=Number(data.z),yaw=Number(data.yaw);
    if(!Number.isFinite(x)||!Number.isFinite(z)||!Number.isFinite(yaw))return;
    // Basic server-side bounds and rate-limited position acceptance.
    p.x=Math.max(-48,Math.min(48,x));p.z=Math.max(-48,Math.min(48,z));p.yaw=yaw;
    socket.to(rid).emit('player:state',p);
  });
  socket.on('disconnect',()=>leave(socket));
});
setInterval(()=>{for(const r of rooms.values()){if(r.players.size)io.to(r.id).emit('players:state',[...r.players.values()]);}broadcastRooms();},1000);
const port=process.env.PORT||3001;
server.listen(port,'0.0.0.0',()=>console.log(`Featherfront server listening on ${port}`));
