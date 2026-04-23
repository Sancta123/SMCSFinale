// db/database.js
// Connects to MySQL (XAMPP) and sets up all the tables we need.
// Also seeds demo users if the users table is empty.

const mysql  = require('mysql2/promise');
const bcrypt = require('bcryptjs');

// ── 1. Create a connection pool ───────────────────────────────────────────────
// A pool keeps a few connections open and reuses them — faster than
// opening a new connection for every query.
const pool = mysql.createPool({
  host:     process.env.DB_HOST || 'localhost',
  user:     process.env.DB_USER || 'root',
  password: process.env.DB_PASS || '',
  database: process.env.DB_NAME || 'smcsend',
  waitForConnections: true,
  connectionLimit: 10,
});

// ── 2. Create all tables if they don't already exist ─────────────────────────
async function createTables() {
  // users table — stores every registered account
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id         VARCHAR(36)  NOT NULL PRIMARY KEY,
      name       VARCHAR(100) NOT NULL,
      username   VARCHAR(50)  NOT NULL UNIQUE,
      email      VARCHAR(100) NOT NULL UNIQUE,
      password   VARCHAR(100) NOT NULL,
      role       VARCHAR(20)  NOT NULL DEFAULT 'soldier',
      unit       VARCHAR(100) DEFAULT '',
      avatar     VARCHAR(255) DEFAULT '',
      bio        TEXT         DEFAULT '',
      phone      VARCHAR(50)  DEFAULT '',
      status     VARCHAR(20)  DEFAULT 'offline',
      settings   JSON,
      created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // messages table — every sent message between two users
  await pool.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id         VARCHAR(36)  NOT NULL PRIMARY KEY,
      \`from\`   VARCHAR(36)  NOT NULL,
      \`to\`     VARCHAR(36)  NOT NULL,
      text       TEXT         NOT NULL,
      timestamp  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      is_read    TINYINT(1)   NOT NULL DEFAULT 0
    )
  `);

  // offline_queue — messages sent while the recipient was offline
  // (We move them here instead of RAM so they survive a restart)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS offline_queue (
      id         VARCHAR(36) NOT NULL PRIMARY KEY,
      \`from\`   VARCHAR(36) NOT NULL,
      \`to\`     VARCHAR(36) NOT NULL,
      msg_json   JSON        NOT NULL,
      created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // missions table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS missions (
      id               VARCHAR(36)  NOT NULL PRIMARY KEY,
      title            VARCHAR(200) NOT NULL,
      location         VARCHAR(200) NOT NULL,
      priority         VARCHAR(20)  DEFAULT 'medium',
      status           VARCHAR(20)  DEFAULT 'pending',
      description      TEXT         DEFAULT '',
      created_by       VARCHAR(36)  NOT NULL,
      created_by_name  VARCHAR(100) NOT NULL,
      created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // mission_updates — progress notes added to a mission
  await pool.query(`
    CREATE TABLE IF NOT EXISTS mission_updates (
      id         VARCHAR(36)  NOT NULL PRIMARY KEY,
      mission_id VARCHAR(36)  NOT NULL,
      text       TEXT         NOT NULL,
      by_name    VARCHAR(100) NOT NULL,
      created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
    )
  `);

  // sos_alerts table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sos_alerts (
      id          VARCHAR(36)  NOT NULL PRIMARY KEY,
      from_id     VARCHAR(36)  NOT NULL,
      sender_name VARCHAR(100) NOT NULL,
      sender_unit VARCHAR(100) DEFAULT '',
      location    VARCHAR(200) DEFAULT '',
      message     TEXT         NOT NULL,
      timestamp   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      resolved    TINYINT(1)   NOT NULL DEFAULT 0,
      resolved_by VARCHAR(100) DEFAULT NULL,
      resolved_at DATETIME     DEFAULT NULL
    )
  `);

  // notifications table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id         VARCHAR(36)  NOT NULL PRIMARY KEY,
      user_id    VARCHAR(36)  NOT NULL,
      title      VARCHAR(200) NOT NULL,
      body       TEXT         NOT NULL,
      type       VARCHAR(50)  DEFAULT 'info',
      href       VARCHAR(200) DEFAULT NULL,
      is_read    TINYINT(1)   NOT NULL DEFAULT 0,
      created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // reset_tokens — temporary 6-digit codes for forgot-password
  await pool.query(`
    CREATE TABLE IF NOT EXISTS reset_tokens (
      id         VARCHAR(36)  NOT NULL PRIMARY KEY,
      user_id    VARCHAR(36)  NOT NULL,
      token      VARCHAR(10)  NOT NULL,
      expires_at BIGINT       NOT NULL,
      created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

// ── 3. Seed demo users only if the table is empty ────────────────────────────
async function seedUsers() {
  const [rows] = await pool.query('SELECT COUNT(*) AS total FROM users');
  if (rows[0].total > 0) return; // Already has users — skip seeding

  console.log('📦 Seeding demo users into MySQL...');

  const defaultPassword = bcrypt.hashSync('password123', 10);
  const defaultSettings = JSON.stringify({
    theme: 'light', notifications: true, sounds: true, language: 'en'
  });

  const demoUsers = [
    { id:'u1', name:'Sgt. James Carter',    username:'soldier1',   email:'soldier1@smcs.mil',   role:'soldier',   unit:'Alpha Squad',  avatar:'JC', bio:'Serving since 2018. Alpha Squad point man.',             phone:'+1-555-0101' },
    { id:'u2', name:'Lt. Sarah Mitchell',   username:'soldier2',   email:'soldier2@smcs.mil',   role:'soldier',   unit:'Bravo Squad',  avatar:'SM', bio:'Combat medic. Bravo Squad.',                            phone:'+1-555-0102' },
    { id:'u3', name:'Col. David Harris',    username:'commander1', email:'commander1@smcs.mil', role:'commander', unit:'Command HQ',   avatar:'DH', bio:'Commanding Officer, 20 years of service.',              phone:'+1-555-0201' },
    { id:'u4', name:'Maj. Linda Torres',    username:'commander2', email:'commander2@smcs.mil', role:'commander', unit:'Field Command', avatar:'LT', bio:'Field Commander. Specialises in logistics.',           phone:'+1-555-0202' },
    { id:'u5', name:'Emily Carter',         username:'family1',    email:'emily@example.com',   role:'family',    unit:'',             avatar:'EC', bio:'Wife of Sgt. James Carter.',                            phone:'+1-555-0301' },
    { id:'u6', name:'Michael Mitchell',     username:'family2',    email:'michael@example.com', role:'family',    unit:'',             avatar:'MM', bio:'Husband of Lt. Sarah Mitchell.',                       phone:'+1-555-0302' },
    { id:'u7', name:'System Administrator', username:'admin',      email:'admin@smcs.mil',      role:'admin',     unit:'HQ',           avatar:'SA', bio:'Platform administrator.',                               phone:'+1-555-0001' },
  ];

  for (const u of demoUsers) {
    await pool.query(
      `INSERT INTO users (id, name, username, email, password, role, unit, avatar, bio, phone, status, settings)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'offline', ?)`,
      [u.id, u.name, u.username, u.email, defaultPassword, u.role, u.unit, u.avatar, u.bio, u.phone, defaultSettings]
    );
  }

  // Seed a couple of demo messages
  const { v4: uuidv4 } = require('uuid');
  await pool.query(
    `INSERT INTO messages (id, \`from\`, \`to\`, text, is_read) VALUES
     (?, 'u1', 'u5', 'Hi Emily, everything is fine here. Stay safe back home.', 1),
     (?, 'u5', 'u1', 'Miss you James! The kids are asking about you ❤️', 1),
     (?, 'u3', 'u1', 'Sgt. Carter, report your position at 1800 hours.', 0)`,
    [uuidv4(), uuidv4(), uuidv4()]
  );

  // Seed demo missions
  const m1 = uuidv4();
  const m2 = uuidv4();
  const m3 = uuidv4();
  await pool.query(
    `INSERT INTO missions (id, title, location, priority, status, description, created_by, created_by_name) VALUES
     (?, 'Operation Desert Shield', 'Northern Sector',  'high',   'active',    'Secure the northern perimeter. Report any movement.', 'u3', 'Col. David Harris'),
     (?, 'Supply Route Bravo',      'Eastern Corridor', 'medium', 'pending',   'Escort supply convoy through eastern corridor safely.','u3', 'Col. David Harris'),
     (?, 'Recon Mission Echo',      'Southern Hills',   'low',    'completed', 'Reconnaissance of southern hills completed.',          'u4', 'Maj. Linda Torres')`,
    [m1, m2, m3]
  );

  // Add updates for mission 1 and 3
  await pool.query(
    `INSERT INTO mission_updates (id, mission_id, text, by_name) VALUES
     (?, ?, 'Units deployed at 0600. Perimeter established.',        'Col. David Harris'),
     (?, ?, 'Checkpoint Alpha secured. No enemy contact reported.', 'Sgt. James Carter'),
     (?, ?, 'Mission completed. All units accounted for.',           'Maj. Linda Torres')`,
    [uuidv4(), m1, uuidv4(), m1, uuidv4(), m3]
  );

  console.log('✅ Demo users and data seeded successfully.');
}

// ── 4. Run setup and export the pool ─────────────────────────────────────────
async function setup() {
  try {
    await createTables();
    await seedUsers();
    console.log('✅ MySQL connected and tables ready.');
  } catch (err) {
    console.error('❌ Database setup failed:', err.message);
    console.error('   Make sure XAMPP MySQL is running and the "smcsend" database exists.');
    process.exit(1); // Stop the server — no point running without a DB
  }
}

setup();

module.exports = pool;
