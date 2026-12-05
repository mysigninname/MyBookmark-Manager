const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const HOST = "127.0.0.1";
const PORT = Number.parseInt(process.env.PORT || "43817", 10);
const MAX_BODY_BYTES = 1024 * 1024;

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`Invalid PORT: ${process.env.PORT}`);
  process.exit(1);
}

const dataDir =
  process.env.BOOKMARK_MANAGER_DATA_DIR ||
  path.resolve(__dirname, "../db");

fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, "bookmarks.sqlite"));

db.exec(`
  CREATE TABLE IF NOT EXISTS bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);

const webCandidates = [
  path.resolve(__dirname, "../resources/web"),
  path.resolve(__dirname, "../dist"),
];
const webRoot = webCandidates.find((dir) =>
  fs.existsSync(path.join(dir, "index.html"))
);

if (!webRoot) {
  console.error("Could not find frontend index.html in resources/web or dist.");
  process.exit(1);
}

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function sendJson(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;

    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Request body is too large."), { status: 413 }));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON."), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function cleanBookmark(input) {
  const title = String(input.title || "").trim();
  const rawUrl = String(input.url || "").trim();
  const description = String(input.description || "").trim();
  const tags = Array.isArray(input.tags)
    ? [...new Set(input.tags.map((tag) => String(tag).trim()).filter(Boolean))]
    : [];

  if (!title) {
    throw Object.assign(new Error("Title is required."), { status: 400 });
  }

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw Object.assign(new Error("Enter a valid website URL."), { status: 400 });
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw Object.assign(new Error("Only HTTP and HTTPS URLs are supported."), {
      status: 400,
    });
  }

  return {
    title,
    url: url.href,
    description,
    tags: JSON.stringify(tags),
  };
}

function rowToBookmark(row) {
  return {
    ...row,
    tags: JSON.parse(row.tags || "[]"),
  };
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, `http://${HOST}:${PORT}`);
  const pathname = requestUrl.pathname;

  try {
    if (pathname === "/api/bookmarks" && req.method === "GET") {
      const query = (requestUrl.searchParams.get("q") || "").trim();
      const rows = query
        ? db.prepare(`
            SELECT * FROM bookmarks
            WHERE title LIKE ? OR url LIKE ? OR description LIKE ? OR tags LIKE ?
            ORDER BY title COLLATE NOCASE
          `).all(`%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`)
        : db.prepare("SELECT * FROM bookmarks ORDER BY title COLLATE NOCASE").all();

      return sendJson(res, 200, rows.map(rowToBookmark));
    }

    if (pathname === "/api/bookmarks" && req.method === "POST") {
      const bookmark = cleanBookmark(await readJson(req));
      const result = db.prepare(`
        INSERT INTO bookmarks (title, url, description, tags)
        VALUES (?, ?, ?, ?)
      `).run(bookmark.title, bookmark.url, bookmark.description, bookmark.tags);

      const created = db.prepare("SELECT * FROM bookmarks WHERE id = ?")
        .get(Number(result.lastInsertRowid));
      return sendJson(res, 201, rowToBookmark(created));
    }

    const match = pathname.match(/^\/api\/bookmarks\/(\d+)$/);
    if (match && req.method === "PUT") {
      const id = Number(match[1]);
      const bookmark = cleanBookmark(await readJson(req));
      const result = db.prepare(`
        UPDATE bookmarks
        SET title = ?, url = ?, description = ?, tags = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(bookmark.title, bookmark.url, bookmark.description, bookmark.tags, id);

      if (result.changes === 0) {
        return sendJson(res, 404, { error: "Bookmark not found." });
      }

      const updated = db.prepare("SELECT * FROM bookmarks WHERE id = ?").get(id);
      return sendJson(res, 200, rowToBookmark(updated));
    }

    if (match && req.method === "DELETE") {
      const result = db.prepare("DELETE FROM bookmarks WHERE id = ?")
        .run(Number(match[1]));
      if (result.changes === 0) {
        return sendJson(res, 404, { error: "Bookmark not found." });
      }
      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith("/api/")) {
      return sendJson(res, 404, { error: "API route not found." });
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405);
      return res.end("Method not allowed");
    }

    let relativePath;
    try {
      relativePath = decodeURIComponent(pathname).replace(/^\/+/, "");
    } catch {
      res.writeHead(400);
      return res.end("Bad request");
    }

    let filePath = path.resolve(webRoot, relativePath || "index.html");
    if (filePath !== webRoot && !filePath.startsWith(webRoot + path.sep)) {
      res.writeHead(403);
      return res.end("Forbidden");
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      filePath = path.join(webRoot, "index.html");
    }

    res.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(filePath).toLowerCase()] ||
        "application/octet-stream",
    });

    if (req.method === "HEAD") return res.end();
    fs.createReadStream(filePath).pipe(res);
  } catch (error) {
    if (!res.headersSent) {
      sendJson(res, error.status || 500, {
        error: error.status ? error.message : "Internal server error.",
      });
    }
    if (!error.status) console.error(error);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Bookmark Manager: http://${HOST}:${PORT}`);
  console.log(`Database: ${path.join(dataDir, "bookmarks.sqlite")}`);
});

server.on("error", (error) => {
  console.error(`Could not start server: ${error.message}`);
  process.exit(1);
});
