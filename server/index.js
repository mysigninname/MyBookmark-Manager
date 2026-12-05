const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const packagedWeb = path.resolve(__dirname, "../resources/web");
const developmentWeb = path.resolve(__dirname, "../dist");
const webRoot = fs.existsSync(path.join(packagedWeb, "index.html"))
  ? packagedWeb
  : developmentWeb;

const port = Number.parseInt(process.env.PORT || "43817", 10);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`Invalid PORT: ${process.env.PORT}`);
  process.exit(1);
}

if (!fs.existsSync(path.join(webRoot, "index.html"))) {
  console.error(`Frontend index.html not found in ${webRoot}`);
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

const server = http.createServer((req, res) => {
  let pathname;

  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch {
    res.writeHead(400);
    res.end("Bad request");
    return;
  }

  const relativePath = pathname.replace(/^\/+/, "");
  let filePath = path.resolve(webRoot, relativePath || "index.html");

  if (filePath !== webRoot && !filePath.startsWith(webRoot + path.sep)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    // Support client-side routes by falling back to the frontend entry page.
    filePath = path.join(webRoot, "index.html");
  }

  res.writeHead(200, {
    "Content-Type": mimeTypes[path.extname(filePath).toLowerCase()] ||
      "application/octet-stream",
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Bookmark Manager UI: http://127.0.0.1:${port}`);
});

server.on("error", (error) => {
  console.error(`Could not start server: ${error.message}`);
  process.exit(1);
});
