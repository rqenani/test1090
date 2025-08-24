
import fs from "fs";
import path from "path";
import express from "express";
import cors from "cors";
import Database from "better-sqlite3";

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("public"));

const DB_FILE = process.env.DB_FILE || path.join("data", "bibloteka.db");
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const db = new Database(DB_FILE);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// Schema (idempotent)
db.exec(`
CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  author TEXT,
  cover_url TEXT,
  description TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  price REAL,
  owner_name TEXT NOT NULL,
  owner_phone TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(book_id) REFERENCES books(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL,
  user_name TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(book_id) REFERENCES books(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT CHECK (type IN ('sell','buy')),
  book_id INTEGER,
  message TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(book_id) REFERENCES books(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_books_title ON books(title);
CREATE INDEX IF NOT EXISTS idx_books_author ON books(author);
CREATE INDEX IF NOT EXISTS idx_inventory_book ON inventory(book_id);
CREATE INDEX IF NOT EXISTS idx_comments_book ON comments(book_id);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);
`);

// Health
app.get("/api/health", (_req, res) => {
  try {
    db.prepare("SELECT 1").get();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Search books
app.get("/api/books", (req, res) => {
  try {
    const q = (req.query.q || "").toString().trim();
    if (q) {
      const like = `%${q}%`;
      const rows = db.prepare(
        "SELECT * FROM books WHERE title LIKE ? OR author LIKE ? ORDER BY created_at DESC"
      ).all(like, like);
      return res.json(rows);
    }
    const rows = db.prepare("SELECT * FROM books ORDER BY created_at DESC").all();
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Add book + initial inventory + sell notification
app.post("/api/books", (req, res) => {
  try {
    const { title, author, cover_url, description, quantity, price, owner_name, owner_phone, owner_email } = req.body;
    if (!title || !owner_name || !owner_phone || !owner_email) {
      return res.status(400).json({ error: "Titulli dhe të dhënat e pronarit janë të detyrueshme." });
    }
    const insertBook = db.prepare("INSERT INTO books (title, author, cover_url, description) VALUES (?, ?, ?, ?)");
    const insertInv  = db.prepare("INSERT INTO inventory (book_id, quantity, price, owner_name, owner_phone, owner_email) VALUES (?, ?, ?, ?, ?, ?)");
    const insertNotif= db.prepare("INSERT INTO notifications (type, book_id, message) VALUES (?, ?, ?)");

    const trx = db.transaction(() => {
      const info = insertBook.run(title, author || null, cover_url || null, description || null);
      const bookId = info.lastInsertRowid;
      if ((quantity ?? 0) || (price ?? 0)) {
        insertInv.run(bookId, Number(quantity)||0, price?Number(price):null, owner_name, owner_phone, owner_email);
        insertNotif.run("sell", bookId, `${owner_name} ofroi librin '${title}' për ${price||0} lekë (${quantity||0} copë)`);
      }
      return db.prepare("SELECT * FROM books WHERE id=?").get(bookId);
    });

    const book = trx();
    res.json(book);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Add inventory (extra stock/offer) for existing book
app.post("/api/inventory", (req, res) => {
  try {
    const { book_id, quantity, price, owner_name, owner_phone, owner_email } = req.body;
    if (!book_id || !owner_name || !owner_phone || !owner_email) {
      return res.status(400).json({ error: "book_id dhe të dhënat e pronarit janë të detyrueshme." });
    }
    const book = db.prepare("SELECT title FROM books WHERE id=?").get(Number(book_id));
    if (!book) return res.status(404).json({ error: "Libri nuk u gjet." });

    const info = db.prepare(
      "INSERT INTO inventory (book_id, quantity, price, owner_name, owner_phone, owner_email) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(Number(book_id), Number(quantity)||0, price?Number(price):null, owner_name, owner_phone, owner_email);

    db.prepare("INSERT INTO notifications (type, book_id, message) VALUES (?, ?, ?)").run(
      "sell", Number(book_id), `${owner_name} rifreskoi ofertën për '${book.title}' (${quantity||0} copë, ${price||0} lekë)`
    );
    const row = db.prepare("SELECT * FROM inventory WHERE id=?").get(info.lastInsertRowid);
    res.json(row);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Inventory list (joined with books)
app.get("/api/inventory", (_req, res) => {
  try {
    const rows = db.prepare(`
      SELECT i.*, b.title, b.author, b.cover_url
      FROM inventory i
      JOIN books b ON i.book_id = b.id
      ORDER BY i.created_at DESC
    `).all();
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Book details
app.get("/api/books/:id", (req, res) => {
  try {
    const id = Number(req.params.id);
    const book = db.prepare("SELECT * FROM books WHERE id=?").get(id);
    if (!book) return res.status(404).json({ error: "Not found" });
    const stock = db.prepare("SELECT * FROM inventory WHERE book_id=? ORDER BY created_at DESC").all(id);
    res.json({ book, inventory: stock });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Comments
app.get("/api/comments/:book_id", (req, res) => {
  try {
    const { book_id } = req.params;
    const rows = db.prepare(
      "SELECT * FROM comments WHERE book_id = ? ORDER BY created_at DESC"
    ).all(Number(book_id));
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/comments", (req, res) => {
  try {
    const { book_id, user_name, content } = req.body;
    if (!book_id || !user_name || !content) return res.status(400).json({ error: "Të gjitha fushat janë të detyrueshme." });
    const info = db.prepare(
      "INSERT INTO comments (book_id, user_name, content) VALUES (?, ?, ?)"
    ).run(Number(book_id), user_name, content);
    const row = db.prepare("SELECT * FROM comments WHERE id=?").get(info.lastInsertRowid);
    res.json(row);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Buy request (reader asking for a book) -> notification
app.post("/api/notify/buy", (req, res) => {
  try {
    const { book_id, title, requester_name } = req.body;
    if (!requester_name || (!book_id && !title)) {
      return res.status(400).json({ error: "Kërkuesi dhe (book_id ose title) janë të detyrueshme." });
    }
    let effectiveTitle = title;
    if (book_id) {
      const b = db.prepare("SELECT title FROM books WHERE id=?").get(Number(book_id));
      if (b) effectiveTitle = b.title;
    }
    const info = db.prepare(
      "INSERT INTO notifications (type, book_id, message) VALUES (?, ?, ?)"
    ).run("buy", book_id?Number(book_id):null, `${requester_name} po kërkon librin '${effectiveTitle || "i panjohur"}'`);
    const row = db.prepare("SELECT * FROM notifications WHERE id=?").get(info.lastInsertRowid);
    res.json(row);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
app.listen(PORT, () => console.log(`🚀 Bibloteka (Lite/SQLite) running on http://0.0.0.0:${PORT} — DB_FILE=${DB_FILE}`));
