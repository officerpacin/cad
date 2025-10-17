// server.js
require('dotenv').config();
const express = require('express');
const path = require('path');
const session = require('express-session');
const passport = require('passport');
const DiscordStrategy = require('passport-discord').Strategy;
const cookieParser = require('cookie-parser');
const http = require('http');
const { v4: uuidv4 } = require('uuid');
const ioLib = require('socket.io');

const storage = require('./storage');

const {
  DISCORD_CLIENT_ID,
  DISCORD_CLIENT_SECRET,
  BASE_URL = 'http://localhost:3000',
  SESSION_SECRET = 'dev_secret',
  ADMIN_IDS = ''
} = process.env;

const app = express();
const server = http.createServer(app);
const io = new ioLib.Server(server);

// middleware
app.use(express.json());
app.use(cookieParser());
app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false
}));
app.use(passport.initialize());
app.use(passport.session());
app.use(express.static(path.join(__dirname, 'public')));

// passport
passport.serializeUser((user, done) => done(null, user.discord_id));
passport.deserializeUser((discordId, done) => {
  const user = storage.getUserByDiscordId(discordId);
  done(null, user || null);
});

passport.use(new DiscordStrategy({
  clientID: DISCORD_CLIENT_ID,
  clientSecret: DISCORD_CLIENT_SECRET,
  callbackURL: `${BASE_URL}/auth/discord/callback`,
  scope: ['identify', 'email']
}, (accessToken, refreshToken, profile, done) => {
  let user = storage.getUserByDiscordId(profile.id);
  const isAdmin = (ADMIN_IDS || '').split(',').map(s=>s.trim()).includes(String(profile.id));
  if (!user) {
    user = storage.createUser({
      discord_id: profile.id,
      username: `${profile.username}#${profile.discriminator}`,
      display_name: profile.username,
      email: profile.email || null,
      role: isAdmin ? 'admin' : 'dispatcher'
    });
  } else {
    storage.updateUserProfile(user.id, {
      username: `${profile.username}#${profile.discriminator}`,
      display_name: profile.username,
      email: profile.email || null,
      role: user.role
    });
    user = storage.getUserByDiscordId(profile.id);
  }
  return done(null, user);
}));

// auth routes
app.get('/auth/discord', passport.authenticate('discord'));
app.get('/auth/discord/callback',
  passport.authenticate('discord', { failureRedirect: '/' }),
  (req, res) => {
    res.redirect('/');
  }
);

app.get('/api/me', (req, res) => {
  if (!req.user) return res.json({ loggedIn: false });
  res.json({ loggedIn: true, user: req.user });
});

// auth helpers
function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'unauthenticated' });
  next();
}
function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'unauthenticated' });
    if (req.user.role === 'admin' || req.user.role === role) return next();
    return res.status(403).json({ error: 'forbidden' });
  };
}

// API: departments & identifier rules (admin)
app.get('/api/departments', requireAuth, (req,res)=> res.json(storage.listDepartments()));
app.post('/api/departments', requireAuth, requireRole('admin'), (req,res)=>{
  const d = storage.createDepartment(req.body.name);
  io.emit('departments:update', d);
  res.json(d);
});
app.put('/api/departments/:id', requireAuth, requireRole('admin'), (req,res)=>{
  const d = storage.updateDepartment(req.params.id, req.body.name);
  io.emit('departments:update', d);
  res.json(d);
});
app.delete('/api/departments/:id', requireAuth, requireRole('admin'), (req,res)=>{
  storage.deleteDepartment(req.params.id);
  io.emit('departments:deleted', { id: req.params.id });
  res.json({ ok:true });
});

app.get('/api/identifier-rules', requireAuth, (req,res)=> res.json(storage.listIdentifierRules()));
app.post('/api/identifier-rules', requireAuth, requireRole('admin'), (req,res)=>{
  const r = storage.createIdentifierRule(req.body);
  res.json(r);
});
app.delete('/api/identifier-rules/:id', requireAuth, requireRole('admin'), (req,res)=>{
  storage.deleteIdentifierRule(req.params.id);
  res.json({ ok:true });
});

// Units CRUD
app.get('/api/units', requireAuth, (req,res)=> res.json(storage.listUnits()));
app.post('/api/units', requireAuth, requireRole('admin'), (req,res)=>{
  const u = storage.createUnit(req.body);
  io.emit('units:new', u);
  res.json(u);
});
app.put('/api/units/:id', requireAuth, requireRole('admin'), (req,res)=>{
  const u = storage.updateUnit(req.params.id, req.body);
  io.emit('units:update', u);
  res.json(u);
});
app.delete('/api/units/:id', requireAuth, requireRole('admin'), (req,res)=>{
  storage.deleteUnit(req.params.id);
  io.emit('units:deleted', { id: req.params.id });
  res.json({ ok:true });
});

// Calls CRUD
app.get('/api/calls', requireAuth, (req,res)=> res.json(storage.listCalls()));
app.post('/api/calls', requireAuth, (req,res)=>{
  const c = storage.createCall({...req.body, created_by: req.user.id});
  io.emit('calls:new', c);
  res.json(c);
});
app.put('/api/calls/:id', requireAuth, (req,res)=>{
  const c = storage.updateCall(req.params.id, req.body);
  io.emit('calls:update', c);
  res.json(c);
});
app.delete('/api/calls/:id', requireAuth, requireRole('admin'), (req,res)=>{
  storage.deleteCall(req.params.id);
  io.emit('calls:deleted', { id: req.params.id });
  res.json({ ok:true });
});

// Assign / unassign
app.post('/api/calls/:id/assign', requireAuth, (req,res)=>{
  const callId = req.params.id;
  const unitId = req.body.unitId;
  const a = storage.assignUnitToCall(callId, unitId);
  const assignments = storage.getAssignmentsForCall(callId);
  io.emit('calls:assign', { callId, assignments });
  res.json({ ok:true, assignments });
});
app.post('/api/calls/:id/unassign', requireAuth, (req,res)=>{
  const callId = req.params.id;
  const unitId = req.body.unitId;
  storage.unassignUnitFromCall(callId, unitId);
  const assignments = storage.getAssignmentsForCall(callId);
  io.emit('calls:assign', { callId, assignments });
  res.json({ ok:true, assignments });
});

// serve index for any other route (SPA)
app.get('*', (req,res)=> {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Socket.IO: simple presence + events
io.on('connection', socket => {
  console.log('socket connected', socket.id);
  socket.on('hello', (payload) => {
    // client can send { userId } optionally after login
    socket.userId = payload && payload.userId;
  });

  // allow clients to broadcast unit status changes via socket
  socket.on('unit:status', (data) => {
    if (!data || !data.unitId) return;
    storage.updateUnit(data.unitId, { status: data.status });
    const u = storage.listUnits().find(x=>x.id === data.unitId);
    io.emit('units:update', u);
  });

  socket.on('disconnect', () => {});
});

const port = process.env.PORT || 3000;
server.listen(port, ()=> {
  console.log('Server listening on', port);
});
