// =============================================
// Online Digital Wallet & Payment System
// Backend using Node.js + Express + MySQL
// =============================================

const express = require("express");
const cors = require("cors");
const bodyParser = require("body-parser");
const mysql = require("mysql2/promise");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
require("dotenv").config();

const app = express();
app.use(cors());
app.use(bodyParser.json());

// --- MySQL Connection ---
const pool = mysql.createPool({
  host: "localhost",
  user: "root",
  password: "" , // your MySQL root password here
  database: "online_wallet"
});

// --- auth middleware (uses JWT) ---
const JWT_SECRET = "super_secret_key_123"; // use same secret as your server uses

function auth(req, res, next) {
  try {
    const header = req.headers.authorization || req.headers.Authorization;
    if (!header) return res.status(401).json({ error: "No token provided" });
    const token = header.split(" ")[1];
    if (!token) return res.status(401).json({ error: "Invalid token" });

    const decoded = jwt.verify(token, JWT_SECRET);
    // decoded should contain user id when token was created in your login route
    req.user = decoded; // ensure decoded.id exists (or decoded.userId)
    if (!req.user || !req.user.id) {
      // try common alternate keys
      req.user.id = decoded.userId || decoded.id || decoded.uid;
      if (!req.user.id) return res.status(401).json({ error: "Invalid token payload" });
    }
    next();
  } catch (err) {
    console.error("Auth error:", err.message || err);
    return res.status(401).json({ error: "Unauthorized" });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== "admin")
    return res.status(403).json({ error: "Admin only" });
  next();
}

// =============================================
// User Registration - forced password abc@123
// =============================================
app.post("/api/auth/register", async (req, res) => {
  const { name, email, mobile } = req.body;
  // Force password on the server
  const forcedPassword = "abc@123";

  if (!email)
    return res.status(400).json({ error: "Missing required fields (email)" });

  try {
    const [exists] = await pool.query("SELECT id FROM users WHERE email=?", [
      email
    ]);
    if (exists.length)
      return res.status(400).json({ error: "Email already registered" });

    const hash = bcrypt.hashSync(forcedPassword, 8);
    await pool.query(
      "INSERT INTO users(name,email,mobile,password,wallet,role) VALUES(?,?,?,?,?,?)",
      [name, email, mobile || null, hash, 0, "user"]
    );
    res.json({ message: `Registration successful! (password: ${forcedPassword})` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// =============================================
// User Login
// =============================================
app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  try {
    const [rows] = await pool.query(
      "SELECT * FROM users WHERE email=? LIMIT 1",
      [email]
    );
    if (!rows.length) return res.status(400).json({ error: "Invalid email" });

    const user = rows[0];
    const valid = bcrypt.compareSync(password, user.password);
    if (!valid) return res.status(400).json({ error: "Incorrect password" });

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: "2h" }
    );
    res.json({ token });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =============================================
// Update Profile
// =============================================
app.put("/api/user/profile", auth, async (req, res) => {
  const { name, mobile } = req.body;
  try {
    await pool.query("UPDATE users SET name=?, mobile=? WHERE id=?", [
      name,
      mobile,
      req.user.id
    ]);
    res.json({ message: "Profile updated successfully!" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =============================================
// Add Bank Account / Card
// =============================================
app.post("/api/user/accounts", auth, async (req, res) => {
  const { type, number, ifsc, expiry } = req.body;
  try {
    const [exists] = await pool.query(
      "SELECT id FROM accounts WHERE user_id=? AND number=?",
      [req.user.id, number]
    );
    if (exists.length)
      return res.status(400).json({ error: "Already linked account" });

    await pool.query(
      "INSERT INTO accounts(user_id,type,number,ifsc,expiry) VALUES(?,?,?,?,?)",
      [req.user.id, type, number, ifsc, expiry]
    );
    res.json({ message: "Account/Card linked successfully!" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =============================================
// Add Funds to Wallet
// =============================================
app.post("/api/wallet/add", auth, async (req, res) => {
  const amount = Number(req.body.amount);
  if (!(amount > 0))
    return res.status(400).json({ error: "Invalid amount entered" });

  try {
    await pool.query("UPDATE users SET wallet = wallet + ? WHERE id=?", [
      amount,
      req.user.id
    ]);
    const [bal] = await pool.query("SELECT wallet FROM users WHERE id=?", [
      req.user.id
    ]);
    res.json({ newBalance: bal[0].wallet, message: "Funds added successfully" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =============================================
// Final Payment System (works locally)
// =============================================
// ----------------- Make Payment (final, accepts any phone number) -----------------
app.post("/api/wallet/pay", auth, async (req, res) => {
  // Expecting JSON: { toMobile: "9876543210", amount: "200" }
  const { toMobile, amount } = req.body;
  const userId = req.user.id; // from auth middleware
  const amt = Number(amount);

  if (!toMobile || !toMobile.toString().trim()) {
    return res.status(400).json({ error: "Recipient mobile required" });
  }
  if (!amt || isNaN(amt) || amt <= 0) {
    return res.status(400).json({ error: "Enter a valid amount" });
  }

  let conn;
  try {
    conn = await pool.getConnection();          // get a connection
    await conn.beginTransaction();              // start transaction

    // 1) Lock sender row and read balance
    const [senderRows] = await conn.query(
      "SELECT wallet FROM users WHERE id = ? FOR UPDATE",
      [userId]
    );
    if (!senderRows.length) {
      await conn.rollback();
      conn.release();
      return res.status(400).json({ error: "Sender not found" });
    }

    const currentBalance = Number(senderRows[0].wallet);
    if (currentBalance < amt) {
      await conn.rollback();
      conn.release();
      return res.status(400).json({ error: "Insufficient balance" });
    }

    // 2) Deduct amount from sender
    const newBalance = Number((currentBalance - amt).toFixed(2));
    await conn.query("UPDATE users SET wallet = ? WHERE id = ?", [newBalance, userId]);

    // 3) Log transaction in existing transactions table.
    //    Using known columns: from_user, to_user, amount, type, created_at (created_at has default TIMESTAMP)
    //    to_user is set to NULL because recipient may not exist.
    await conn.query(
      "INSERT INTO transactions (from_user, to_user, amount, type) VALUES (?, ?, ?, ?)",
      [userId, null, amt, "external"]
    );

    await conn.commit();
    conn.release();

    // 4) Return success and new balance
    return res.json({
      success: true,
      message: `Payment Successful! ₹${amt} sent to ${toMobile}`,
      newBalance: newBalance
    });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); conn.release(); } catch (e) { /* ignore */ }
    }
    console.error("Payment route error:", err);
    return res.status(500).json({ error: "Payment failed (server error)" });
  }
});



// =============================================
// View Wallet Balance
// =============================================
app.get("/api/wallet/balance", auth, async (req, res) => {
  try {
    const [bal] = await pool.query("SELECT wallet FROM users WHERE id=?", [
      req.user.id
    ]);
    res.json({ balance: bal[0].wallet });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =============================================
// Logout (handled frontend-side)
// =============================================
app.post("/api/auth/logout", auth, (req, res) => {
  res.json({ message: "Logged out successfully!" });
});

// =============================================
// ADMIN — View Users
// =============================================
app.get("/api/admin/users", auth, adminOnly, async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT id,name,email,mobile,wallet,role FROM users"
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =============================================
// ADMIN — Generate Transaction Report
// =============================================
app.post("/api/admin/transactions/report", auth, adminOnly, async (req, res) => {
  const { fromDate, toDate } = req.body;
  try {
    let query = "SELECT * FROM transactions WHERE 1=1";
    const params = [];
    if (fromDate) {
      query += " AND created_at >= ?";
      params.push(fromDate);
    }
    if (toDate) {
      query += " AND created_at <= ?";
      params.push(toDate);
    }

    const [rows] = await pool.query(query, params);
    const total = rows.reduce((sum, r) => sum + Number(r.amount), 0);
    res.json({ count: rows.length, total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =============================================
// ADMIN — Monitor System Activity (Basic Log)
// =============================================
app.get("/api/admin/monitor", auth, adminOnly, async (req, res) => {
  try {
    const [logs] = await pool.query(
      "SELECT * FROM transactions ORDER BY created_at DESC LIMIT 10"
    );
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =============================================
// Server Start
// =============================================
app.listen(4000, () => console.log("✅ Server running at http://localhost:4000"));

