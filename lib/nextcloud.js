"use strict";

function makeWebDavUrl({ serverUrl, username, remotePath }) {
  const base = new URL(serverUrl);
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(base.hostname);

  if (base.protocol !== "https:" && !(base.protocol === "http:" && localHost)) {
    throw new Error("Nextcloud must use HTTPS, except for localhost testing.");
  }

  if (base.username || base.password) {
    throw new Error("Enter the server URL without embedded credentials.");
  }

  const cleanPath = String(remotePath || "Bookmark-Manager/bookmarks.json")
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");

  const cleanUser = encodeURIComponent(username);
  const root = base.href.replace(/\/+$/, "");
  return `${root}/remote.php/dav/files/${cleanUser}/${cleanPath}`;
}

function authHeader(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

async function putBookmarks(options, bookmarks) {
  const url = makeWebDavUrl(options);
  const response = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: authHeader(options.username, options.password),
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({ version: 1, bookmarks }, null, 2),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`Nextcloud upload failed (HTTP ${response.status}). Check the URL, credentials, and remote folder.`);
  }

  return { ok: true };
}

async function getBookmarks(options) {
  const url = makeWebDavUrl(options);
  const response = await fetch(url, {
    headers: { Authorization: authHeader(options.username, options.password) },
    signal: AbortSignal.timeout(30_000),
  });

  if (response.status === 404) {
    throw new Error("The remote bookmark file was not found. Upload bookmarks first or check the remote path.");
  }
  if (!response.ok) {
    throw new Error(`Nextcloud download failed (HTTP ${response.status}). Check the URL and credentials.`);
  }

  const value = await response.json();
  const bookmarks = Array.isArray(value) ? value : value.bookmarks;
  if (!Array.isArray(bookmarks)) {
    throw new Error("The remote file is not a supported bookmark JSON file.");
  }
  return bookmarks;
}

module.exports = { getBookmarks, putBookmarks };
