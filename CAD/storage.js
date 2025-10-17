// storage.js — simple SQLite storage using better-sqlite3
const Database = require('better-sqlite3');
const path = require('path');
const db = new Database(path.join(__dirname, 'cad.db'));

function init() {
  db.exec(`PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    discord_id TEXT UNIQUE,
    username TEXT,
    display_name TEXT,
    email TEXT,
    role TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS departments (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS identifier_rules (
    id TEXT PRIMARY KEY,
    dept_id TEXT,
    pattern TEXT,
    description TEXT,
    FOREIGN KEY(dept_id) REFERENCES departments(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS units (
    id TEXT PRIMARY KEY,
    callsign TEXT,
    dept_id TEXT,
    status TEXT,
    meta TEXT,
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(dept_id) REFERENCES departments(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS calls (
    id TEXT PRIMARY KEY,
    code TEXT,
    type TEXT,
    address TEXT,
    lat REAL,
    lon REAL,
    priority INTEGER,
    status TEXT,
    description TEXT,
    created_by TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS assignments (
    id TEXT PRIMARY KEY,
    call_id TEXT,
    unit_id TEXT,
    assigned_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(call_id) REFERENCES calls(id) ON DELETE CASCADE,
    FOREIGN KEY(unit_id) REFERENCES units(id) ON DELETE CASCADE
  );`);
}

const { v4: uuidv4 } = require('uuid');

init();

module.exports = {
  // users
  getUserByDiscordId: (discordId) => {
    return db.prepare('SELECT * FROM users WHERE discord_id = ?').get(discordId);
  },
  getUserById: (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id),
  createUser: ({ discord_id, username, display_name, email, role }) => {
    const id = uuidv4();
    db.prepare('INSERT INTO users (id, discord_id, username, display_name, email, role) VALUES (?,?,?,?,?,?)')
      .run(id, discord_id, username, display_name, email, role || 'dispatcher');
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  },
  updateUserProfile: (id, { username, display_name, email, role }) => {
    db.prepare('UPDATE users SET username = ?, display_name = ?, email = ?, role = ? WHERE id = ?')
      .run(username, display_name, email, role, id);
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  },

  // departments
  listDepartments: () => db.prepare('SELECT * FROM departments ORDER BY name').all(),
  createDepartment: (name) => {
    const id = uuidv4();
    db.prepare('INSERT INTO departments (id,name) VALUES (?,?)').run(id, name);
    return db.prepare('SELECT * FROM departments WHERE id = ?').get(id);
  },
  updateDepartment: (id, name) => {
    db.prepare('UPDATE departments SET name = ? WHERE id = ?').run(name, id);
    return db.prepare('SELECT * FROM departments WHERE id = ?').get(id);
  },
  deleteDepartment: (id) => db.prepare('DELETE FROM departments WHERE id = ?').run(id),

  // identifier rules
  listIdentifierRules: () => db.prepare('SELECT * FROM identifier_rules').all(),
  createIdentifierRule: ({ dept_id, pattern, description }) => {
    const id = uuidv4();
    db.prepare('INSERT INTO identifier_rules (id,dept_id,pattern,description) VALUES (?,?,?,?)').run(id, dept_id, pattern, description);
    return db.prepare('SELECT * FROM identifier_rules WHERE id = ?').get(id);
  },
  deleteIdentifierRule: (id) => db.prepare('DELETE FROM identifier_rules WHERE id = ?').run(id),

  // units
  listUnits: () => db.prepare('SELECT * FROM units ORDER BY callsign').all(),
  createUnit: ({ callsign, dept_id, status }) => {
    const id = uuidv4();
    db.prepare('INSERT INTO units (id,callsign,dept_id,status) VALUES (?,?,?,?)').run(id, callsign, dept_id, status || 'available');
    return db.prepare('SELECT * FROM units WHERE id = ?').get(id);
  },
  updateUnit: (id, patch) => {
    const u = db.prepare('SELECT * FROM units WHERE id = ?').get(id);
    if (!u) return null;
    const callsign = patch.callsign || u.callsign;
    const status = patch.status || u.status;
    const meta = patch.meta ? JSON.stringify(patch.meta) : u.meta;
    db.prepare('UPDATE units SET callsign = ?, status = ?, meta = ?, updated_at = datetime(\'now\') WHERE id = ?').run(callsign, status, meta, id);
    return db.prepare('SELECT * FROM units WHERE id = ?').get(id);
  },
  deleteUnit: (id) => db.prepare('DELETE FROM units WHERE id = ?').run(id),

  // calls
  listCalls: () => db.prepare('SELECT * FROM calls ORDER BY created_at DESC').all(),
  getCall: (id) => db.prepare('SELECT * FROM calls WHERE id = ?').get(id),
  createCall: ({ code, type, address, lat, lon, priority, description, created_by }) => {
    const id = uuidv4();
    db.prepare(`INSERT INTO calls (id,code,type,address,lat,lon,priority,status,description,created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, code || null, type || 'police', address || 'Unknown', lat || null, lon || null, priority || 2, 'pending', description || '', created_by || null);
    return db.prepare('SELECT * FROM calls WHERE id = ?').get(id);
  },
  updateCall: (id, patch) => {
    const c = db.prepare('SELECT * FROM calls WHERE id = ?').get(id);
    if (!c) return null;
    const address = patch.address || c.address;
    const priority = patch.priority || c.priority;
    const status = patch.status || c.status;
    const description = (typeof patch.description !== 'undefined') ? patch.description : c.description;
    db.prepare('UPDATE calls SET address=?, priority=?, status=?, description=? WHERE id=?').run(address, priority, status, description, id);
    return db.prepare('SELECT * FROM calls WHERE id = ?').get(id);
  },
  deleteCall: (id) => db.prepare('DELETE FROM calls WHERE id = ?').run(id),

  // assignments
  assignUnitToCall: (callId, unitId) => {
    const id = uuidv4();
    db.prepare('INSERT INTO assignments (id,call_id,unit_id) VALUES (?,?,?)').run(id, callId, unitId);
    return db.prepare('SELECT a.*, u.callsign FROM assignments a LEFT JOIN units u ON u.id = a.unit_id WHERE a.id = ?').get(id);
  },
  unassignUnitFromCall: (callId, unitId) => {
    db.prepare('DELETE FROM assignments WHERE call_id = ? AND unit_id = ?').run(callId, unitId);
  },
  getAssignmentsForCall: (callId) => db.prepare('SELECT a.*, u.callsign, u.status FROM assignments a JOIN units u ON u.id = a.unit_id WHERE a.call_id = ?').all(callId),

  // admin info
  raw: db
};
