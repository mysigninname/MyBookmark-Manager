"use strict";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

function escapeCsv(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell.length === 0) {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  if (quoted) throw new Error("CSV has an unclosed quoted field.");
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }

  if (!rows.length) return [];

  const headers = rows.shift().map((value) => value.trim().toLowerCase());
  const index = (name) => headers.indexOf(name);

  if (index("url") < 0) throw new Error('CSV must include a "url" column.');

  return rows
    .filter((values) => values.some((value) => value.trim()))
    .map((values) => ({
      title: values[index("title")] || values[index("name")] || values[index("url")] || "",
      url: values[index("url")] || "",
      description: values[index("description")] || "",
      tags: (values[index("tags")] || "")
        .split(/[;,]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    }));
}

function decodeHtml(value) {
  return String(value ?? "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCodePoint(Number.parseInt(code, 16)));
}

function parseFirefoxHtml(text) {
  const bookmarks = [];
  const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let match;

  while ((match = anchorPattern.exec(text))) {
    const attrs = match[1];
    const href = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!href) continue;

    const title = decodeHtml(match[2].replace(/<[^>]*>/g, "").trim());
    const tagsMatch = attrs.match(/\btags\s*=\s*(?:"([^"]*)"|'([^']*)')/i);

    bookmarks.push({
      title: title || decodeHtml(href[1] || href[2] || href[3]),
      url: decodeHtml(href[1] || href[2] || href[3]),
      description: "",
      tags: tagsMatch
        ? decodeHtml(tagsMatch[1] || tagsMatch[2]).split(",").map((tag) => tag.trim()).filter(Boolean)
        : [],
    });
  }

  return bookmarks;
}

function parseBookmarks(format, content) {
  if (typeof content !== "string") {
    throw new Error("Import content must be text.");
  }

  if (format === "json") {
    const value = JSON.parse(content);
    const rows = Array.isArray(value) ? value : value.bookmarks;
    if (!Array.isArray(rows)) {
      throw new Error("JSON must be an array of bookmarks or an object with a bookmarks array.");
    }
    return rows;
  }

  if (format === "csv") return parseCsv(content);
  if (format === "html") return parseFirefoxHtml(content);

  throw new Error("Format must be json, csv, or html.");
}

function serializeBookmarks(format, bookmarks) {
  if (format === "json") {
    return JSON.stringify({ version: 1, bookmarks }, null, 2);
  }

  if (format === "csv") {
    const lines = [
      ["title", "url", "description", "tags"].map(escapeCsv).join(","),
      ...bookmarks.map((bookmark) => [
        bookmark.title,
        bookmark.url,
        bookmark.description,
        (bookmark.tags || []).join(";"),
      ].map(escapeCsv).join(",")),
    ];
    return lines.join("\r\n");
  }

  if (format === "html") {
    const entries = bookmarks.map((bookmark) =>
      `    <DT><A HREF="${escapeHtml(bookmark.url)}" TAGS="${escapeHtml((bookmark.tags || []).join(","))}">${escapeHtml(bookmark.title)}</A>`
    ).join("\n");

    return `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
${entries}
</DL><p>
`;
  }

  throw new Error("Format must be json, csv, or html.");
}

module.exports = { parseBookmarks, serializeBookmarks };
