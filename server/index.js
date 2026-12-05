const { parseBookmarks, serializeBookmarks } = require("../lib/bookmark-formats");
const { getBookmarks, putBookmarks } = require("../lib/nextcloud");

"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const {
  parseBookmarks,
  serializeBookmarks,
} = require("../lib/bookmark-formats");
const {
  getBookmarks,
  putBookmarks,
} = require("../lib/nextcloud");

const HOST = "127.0.0.1";
const PORT = Number.parseInt(process.env.PORT || "43817", 10);
const MAX_BODY_BYTES = 25 * 1024 * 1024;
const MAX_IMPORT_BOOKMARKS = 10_000;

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

function httpError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function sendJson(res, status, value) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(value));
}

function sendDownload(res, filename, contentType, content) {
  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "no-store",
  });
  res.end(content);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    let finished = false;

    req.setEncoding("utf8");

    req.on("data", (chunk) => {
      if (finished) return;

      size += Buffer.byteLength(chunk, "utf8");
      if (size > MAX_BODY_BYTES) {
        finished = true;
        reject(httpError("Request body is too large.", 413));
        req.resume();
        return;
      }

      body += chunk;
    });

    req.on("end", () => {
      if (finished) return;

      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(httpError("Invalid JSON.", 400));
      }
    });

    req.on("error", (error) => {
      if (!finished) reject(error);
    });
  });
}

function cleanBookmark(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw httpError("Each bookmark must be an object.");
  }

  const title = String(input.title || "").trim();
  const rawUrl = String(input.url || "").trim();
  const description = String(input.description || "").trim();

  const tags = Array.isArray(input.tags)
    ? [...new Set(
        input.tags
          .map((tag) => String(tag).trim())
          .filter(Boolean)
      )]
    : [];

  if (!title) {
    throw httpError("Title is required.");
  }

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw httpError("Enter a valid website URL.");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw httpError("Only HTTP and HTTPS URLs are supported.");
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

function getAllBookmarks() {
  return db.prepare(
    "SELECT * FROM bookmarks ORDER BY title COLLATE NOCASE"
  ).all().map(rowToBookmark);
}

function normalizeForMatch(value) {
  try {
    const url = new URL(value);
    url.hash = "";
    url.hostname = url.hostname.toLowerCase();

    if (url.pathname.length > 1) {
      url.pathname = url.pathname.replace(/\/+$/, "");
    }

    return url.href;
  } catch {
    return String(value || "").trim();
  }
}

function validateImported(rows) {
  if (!Array.isArray(rows)) {
    throw httpError("Import data must contain a bookmarks array.");
  }

  if (rows.length > MAX_IMPORT_BOOKMARKS) {
    throw httpError(
      `Import is limited to ${MAX_IMPORT_BOOKMARKS} bookmarks.`,
      413
    );
  }

  return rows.map((row) => {
    const clean = cleanBookmark(row);
    return {
      ...clean,
      tags: JSON.parse(clean.tags),
    };
  });
}

function makePreviewItems(rows) {
  const existingByUrl = new Map(
    getAllBookmarks().map((bookmark) => [
      normalizeForMatch(bookmark.url),
      bookmark,
    ])
  );

  return rows.map((bookmark, index) => {
    const existing = existingByUrl.get(normalizeForMatch(bookmark.url));

    return {
      index,
      bookmark,
      conflict: existing
        ? {
            id: existing.id,
            title: existing.title,
            url: existing.url,
            description: existing.description,
            tags: existing.tags,
          }
        : null,
    };
  });
}

function parseImportBody(body) {
  let rows;

  try {
    rows = parseBookmarks(body.format, body.content);
  } catch (error) {
    throw httpError(error.message || "Could not parse import data.");
  }

  return makePreviewItems(validateImported(rows));
}

function commitImport(items, choices = {}) {
  if (!Array.isArray(items)) {
    throw httpError("Import items must be an array.");
  }

  if (items.length > MAX_IMPORT_BOOKMARKS) {
    throw httpError(
      `Import is limited to ${MAX_IMPORT_BOOKMARKS} bookmarks.`,
      413
    );
  }

  if (!choices || typeof choices !== "object" || Array.isArray(choices)) {
    throw httpError("Import choices must be an object.");
  }

  const insert = db.prepare(`
    INSERT INTO bookmarks (title, url, description, tags)
    VALUES (?, ?, ?, ?)
  `);

  const update = db.prepare(`
    UPDATE bookmarks
    SET title = ?, url = ?, description = ?, tags = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `);

  let added = 0;
  let updated = 0;
  let skipped = 0;

  db.exec("BEGIN");

  try {
    for (const item of items) {
      if (!item || !Number.isInteger(item.index)) {
        throw httpError("An import item is missing its index.");
      }

      const bookmark = cleanBookmark(item.bookmark);

      // Look up the current matching record at commit time rather than
      // trusting a potentially stale ID from the preview response.
      const current = db.prepare(`
        SELECT id FROM bookmarks
        WHERE url = ?
        LIMIT 1
      `).get(bookmark.url);

      if (!current) {
        insert.run(
          bookmark.title,
          bookmark.url,
          bookmark.description,
          bookmark.tags
        );
        added += 1;
        continue;
      }

      const choice = choices[String(item.index)] || "skip";

      if (choice === "replace") {
        update.run(
          bookmark.title,
          bookmark.url,
          bookmark.description,
          bookmark.tags,
          current.id
        );
        updated += 1;
      } else if (choice === "skip") {
        skipped += 1;
      } else {
        throw httpError(
          `Invalid conflict choice for item ${item.index}; use "replace" or "skip".`
        );
      }
    }

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return { added, updated, skipped };
}

function requireNextcloudCredentials(body) {
  if (
    !body ||
    typeof body.serverUrl !== "string" ||
    typeof body.username !== "string" ||
    typeof body.password !== "string" ||
    !body.serverUrl.trim() ||
    !body.username.trim() ||
    !body.password
  ) {
    throw httpError("serverUrl, username, and password are required.");
  }

  return {
    serverUrl: body.serverUrl.trim(),
    username: body.username.trim(),
    password: body.password,
    remotePath:
      typeof body.remotePath === "string" && body.remotePath.trim()
        ? body.remotePath.trim()
        : "Bookmark-Manager/bookmarks.json",
  };
}

const server = http.createServer(async (req, res) => {
  let requestUrl;

  try {
    requestUrl = new URL(req.url, `http://${HOST}:${PORT}`);
  } catch {
    return sendJson(res, 400, { error: "Invalid request URL." });
  }

  const pathname = requestUrl.pathname;

  try {
    // Download current bookmarks as JSON, CSV, or Firefox/Netscape HTML.
    if (pathname === "/api/export" && req.method === "GET") {
      const format = requestUrl.searchParams.get("format") || "json";
      const extensions = {
        json: "json",
        csv: "csv",
        html: "html",
      };
      const contentTypes = {
        json: "application/json; charset=utf-8",
        csv: "text/csv; charset=utf-8",
        html: "text/html; charset=utf-8",
      };

      if (!extensions[format]) {
        return sendJson(res, 400, {
          error: "Format must be json, csv, or html.",
        });
      }

      const content = serializeBookmarks(format, getAllBookmarks());

      return sendDownload(
        res,
        `bookmarks.${extensions[format]}`,
        contentTypes[format],
        content
      );
    }

    // Parse and validate an import without modifying the database.
    if (pathname === "/api/import/preview" && req.method === "POST") {
      const body = await readJson(req);
      const items = parseImportBody(body);

      return sendJson(res, 200, {
        items,
        conflicts: items.filter((item) => item.conflict).length,
      });
    }

    // Apply the choices made for a prior import preview.
    if (pathname === "/api/import/commit" && req.method === "POST") {
      const body = await readJson(req);
      return sendJson(res, 200, commitImport(body.items, body.choices));
    }

    // Upload all local bookmarks to the configured WebDAV JSON file.
    if (pathname === "/api/nextcloud/push" && req.method === "POST") {
      const body = await readJson(req);
      const credentials = requireNextcloudCredentials(body);

      await putBookmarks(credentials, getAllBookmarks());
      return sendJson(res, 200, { ok: true });
    }

    // Download the remote JSON file and preview its conflicts.
    if (
      pathname === "/api/nextcloud/pull/preview" &&
      req.method === "POST"
    ) {
      const body = await readJson(req);
      const credentials = requireNextcloudCredentials(body);

      let remoteRows;
      try {
        remoteRows = await getBookmarks(credentials);
      } catch (error) {
        throw httpError(error.message || "Could not download Nextcloud bookmarks.");
      }

      const rows = validateImported(remoteRows);
      const items = makePreviewItems(rows);

      return sendJson(res, 200, {
        items,
        conflicts: items.filter((item) => item.conflict).length,
      });
    }

    // Apply the choices made for a prior Nextcloud pull preview.
    if (
      pathname === "/api/nextcloud/pull/commit" &&
      req.method === "POST"
    ) {
      const body = await readJson(req);
      return sendJson(res, 200, commitImport(body.items, body.choices));
    }

    if (pathname === "/api/bookmarks" && req.method === "GET") {
      const query = (requestUrl.searchParams.get("q") || "").trim();

      const rows = query
        ? db.prepare(`
            SELECT * FROM bookmarks
            WHERE title LIKE ?
               OR url LIKE ?
               OR description LIKE ?
               OR tags LIKE ?
            ORDER BY title COLLATE NOCASE
          `).all(`%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`)
        : db.prepare(
            "SELECT * FROM bookmarks ORDER BY title COLLATE NOCASE"
          ).all();

      return sendJson(res, 200, rows.map(rowToBookmark));
    }

    if (pathname === "/api/bookmarks" && req.method === "POST") {
      const bookmark = cleanBookmark(await readJson(req));

      const result = db.prepare(`
        INSERT INTO bookmarks (title, url, description, tags)
        VALUES (?, ?, ?, ?)
      `).run(
        bookmark.title,
        bookmark.url,
        bookmark.description,
        bookmark.tags
      );

      const created = db.prepare(
        "SELECT * FROM bookmarks WHERE id = ?"
      ).get(Number(result.lastInsertRowid));

      return sendJson(res, 201, rowToBookmark(created));
    }

    const match = pathname.match(/^\/api\/bookmarks\/(\d+)$/);

    if (match && req.method === "PUT") {
      const id = Number(match[1]);
      const bookmark = cleanBookmark(await readJson(req));

      const result = db.prepare(`
        UPDATE bookmarks
        SET title = ?, url = ?, description = ?, tags = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        bookmark.title,
        bookmark.url,
        bookmark.description,
        bookmark.tags,
        id
      );

      if (result.changes === 0) {
        return sendJson(res, 404, { error: "Bookmark not found." });
      }

      const updated = db.prepare(
        "SELECT * FROM bookmarks WHERE id = ?"
      ).get(id);

      return sendJson(res, 200, rowToBookmark(updated));
    }

    if (match && req.method === "DELETE") {
      const result = db.prepare(
        "DELETE FROM bookmarks WHERE id = ?"
      ).run(Number(match[1]));

      if (result.changes === 0) {
        return sendJson(res, 404, { error: "Bookmark not found." });
      }

      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith("/api/")) {
      return sendJson(res, 404, { error: "API route not found." });
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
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

    if (
      filePath !== webRoot &&
      !filePath.startsWith(webRoot + path.sep)
    ) {
      res.writeHead(403);
      return res.end("Forbidden");
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      filePath = path.join(webRoot, "index.html");
    }

    res.writeHead(200, {
      "Content-Type":
        mimeTypes[path.extname(filePath).toLowerCase()] ||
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
