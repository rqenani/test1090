
# 📚 Bibloteka (Lite) – Express + SQLite

Variant "Lite" me **SQLite** (file `data/bibloteka.db`) — ideal për testim të shpejtë dhe edhe për Railway duke përdorur **Persistent Volume**.

## 🚀 Deploy në Railway (SQLite me Volume)

1. Krijo projekt në https://railway.app
2. Deploy këtë repo (GitHub).
3. Te **Settings → Volumes**: shto një **Volume** (p.sh. 1GB) dhe montoje në shtegun **/data**.
4. Te **Variables** vendos:
   - `DB_FILE=/data/bibloteka.db`
   - `PORT=3000` (Railway e cakton vetë, por është ok)
5. Deploy. Vizito URL-n: frontend + API janë bashkë.

> Pa Volume, SQLite nuk do ruajë të dhënat pas redeploy (filesystem-i është ephemeral).


## 🧪 Lokalisht

```bash
npm install
npm start
# Hape http://localhost:3000
```

## 📡 API-t kryesore

- `GET /api/health`
- `GET /api/books?q=term`
- `POST /api/books` — shton libër + inventar + njoftim "sell"
- `GET /api/inventory` — inventari i bashkangjitur me librat
- `GET /api/books/:id` — detaje + inventar
- `GET /api/comments/:book_id` — komente të librit
- `POST /api/comments` — shto koment
- `POST /api/notify/buy` — njoftim "buy" (kërkesë për libër)
- `GET /api/notifications` — për ticker
