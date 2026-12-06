import "./style.css";

const app = document.querySelector("#app");
const API = "/api";

let bookmarks = [];
let editingId = null;
let importItems = [];

const escapeHtml = (value = "") =>
  String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);

async function request(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function showMessage(message, isError = false) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.className = `toast visible${isError ? " error" : ""}`;
  clearTimeout(showMessage.timer);
  showMessage.timer = setTimeout(() => {
    toast.className = "toast";
  }, 3500);
}

function render(bookmarkList) {
  bookmarks = bookmarkList;
  const list = document.querySelector("#bookmark-list");
  document.querySelector("#count").textContent =
    `${bookmarks.length} bookmark${bookmarks.length === 1 ? "" : "s"}`;

  if (!bookmarks.length) {
    list.innerHTML = `<div class="empty">
      <h2>No bookmarks found</h2>
      <p>Add a bookmark, or try a different search.</p>
    </div>`;
    return;
  }

  list.innerHTML = bookmarks.map((bookmark) => `
    <article class="bookmark-card">
      <div class="bookmark-content">
        <h2><a href="${escapeHtml(bookmark.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(bookmark.title)}</a></h2>
        <a class="bookmark-url" href="${escapeHtml(bookmark.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(bookmark.url)}</a>
        ${bookmark.description ? `<p>${escapeHtml(bookmark.description)}</p>` : ""}
        ${(bookmark.tags || []).length
          ? `<div class="tags">${bookmark.tags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}</div>`
          : ""}
      </div>
      <div class="card-actions">
        <button class="button secondary" data-edit="${bookmark.id}">Edit</button>
        <button class="button danger" data-delete="${bookmark.id}">Delete</button>
      </div>
    </article>
  `).join("");
}

async function loadBookmarks(query = "") {
  try {
    const data = await request(`/bookmarks${query ? `?q=${encodeURIComponent(query)}` : ""}`);
    render(data);
  } catch (error) {
    showMessage(error.message, true);
  }
}

app.innerHTML = `
  <header class="topbar">
    <div>
      <p class="eyebrow">LOCAL BOOKMARK LIBRARY</p>
      <h1>Bookmark Manager</h1>
    </div>
    <span class="status"><span class="status-dot"></span> Running locally</span>
  </header>

  <main>
    <section class="toolbar">
      <input id="search" type="search" placeholder="Search titles, URLs, descriptions, or tags…" aria-label="Search bookmarks">
      <button class="button primary" id="add-bookmark">＋ Add bookmark</button>
    </section>

    <section class="section-heading">
      <h2>Your bookmarks</h2>
      <span id="count" class="muted"></span>
    </section>

    <section id="bookmark-list" class="bookmark-list" aria-live="polite"></section>

    <section class="utility-panel">
      <div>
        <h2>Import or export</h2>
        <p class="muted">Import JSON, CSV, or Firefox bookmarks HTML. Review conflicts before committing.</p>
      </div>
      <div class="utility-actions">
        <label class="button secondary file-button">
          Import file
          <input id="import-file" type="file" accept=".json,.csv,.html,.htm">
        </label>
        <select id="export-format" aria-label="Export format">
          <option value="json">JSON</option>
          <option value="csv">CSV</option>
          <option value="html">Firefox HTML</option>
        </select>
        <button class="button secondary" id="export-button">Export</button>
      </div>
    </section>
  </main>

  <dialog id="bookmark-dialog">
    <form id="bookmark-form" method="dialog">
      <div class="dialog-heading">
        <div>
          <p class="eyebrow">BOOKMARK DETAILS</p>
          <h2 id="form-title">Add bookmark</h2>
        </div>
        <button type="button" class="icon-button" data-close="bookmark-dialog" aria-label="Close">×</button>
      </div>
      <label>Title<input name="title" required maxlength="500"></label>
      <label>Website URL<input name="url" type="url" required placeholder="https://example.com"></label>
      <label>Description<textarea name="description" rows="3"></textarea></label>
      <label>Tags<input name="tags" placeholder="work, reading, recipes"></label>
      <div class="dialog-actions">
        <button type="button" class="button secondary" data-close="bookmark-dialog">Cancel</button>
        <button class="button primary" type="submit">Save bookmark</button>
      </div>
    </form>
  </dialog>

  <dialog id="import-dialog">
    <div class="dialog-heading">
      <div>
        <p class="eyebrow">IMPORT REVIEW</p>
        <h2>Preview import</h2>
      </div>
      <button type="button" class="icon-button" data-close="import-dialog" aria-label="Close">×</button>
    </div>
    <p id="import-summary" class="muted"></p>
    <div id="import-preview" class="import-preview"></div>
    <div class="dialog-actions">
      <button class="button secondary" data-close="import-dialog">Cancel</button>
      <button class="button primary" id="commit-import">Import bookmarks</button>
    </div>
  </dialog>

  <div id="toast" class="toast" role="status"></div>
`;

const bookmarkDialog = document.querySelector("#bookmark-dialog");
const bookmarkForm = document.querySelector("#bookmark-form");
const importDialog = document.querySelector("#import-dialog");

document.querySelector("#add-bookmark").addEventListener("click", () => {
  editingId = null;
  bookmarkForm.reset();
  document.querySelector("#form-title").textContent = "Add bookmark";
  bookmarkDialog.showModal();
});

document.querySelector("#search").addEventListener("input", (event) => {
  clearTimeout(loadBookmarks.timer);
  loadBookmarks.timer = setTimeout(() => loadBookmarks(event.target.value.trim()), 200);
});

bookmarkForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(bookmarkForm);
  const payload = {
    title: form.get("title"),
    url: form.get("url"),
    description: form.get("description"),
    tags: form.get("tags").split(",").map((tag) => tag.trim()).filter(Boolean),
  };

  try {
    await request(editingId ? `/bookmarks/${editingId}` : "/bookmarks", {
      method: editingId ? "PUT" : "POST",
      body: JSON.stringify(payload),
    });
    bookmarkDialog.close();
    showMessage(editingId ? "Bookmark updated." : "Bookmark added.");
    await loadBookmarks(document.querySelector("#search").value.trim());
  } catch (error) {
    showMessage(error.message, true);
  }
});

document.querySelector("#bookmark-list").addEventListener("click", async (event) => {
  const editButton = event.target.closest("[data-edit]");
  const deleteButton = event.target.closest("[data-delete]");

  if (editButton) {
    const bookmark = bookmarks.find((item) => item.id === Number(editButton.dataset.edit));
    if (!bookmark) return;
    editingId = bookmark.id;
    bookmarkForm.elements.title.value = bookmark.title;
    bookmarkForm.elements.url.value = bookmark.url;
    bookmarkForm.elements.description.value = bookmark.description || "";
    bookmarkForm.elements.tags.value = (bookmark.tags || []).join(", ");
    document.querySelector("#form-title").textContent = "Edit bookmark";
    bookmarkDialog.showModal();
  }

  if (deleteButton) {
    const id = Number(deleteButton.dataset.delete);
    if (!confirm("Delete this bookmark?")) return;
    try {
      await request(`/bookmarks/${id}`, { method: "DELETE" });
      showMessage("Bookmark deleted.");
      await loadBookmarks(document.querySelector("#search").value.trim());
    } catch (error) {
      showMessage(error.message, true);
    }
  }
});

document.querySelector("#export-button").addEventListener("click", () => {
  const format = document.querySelector("#export-format").value;
  window.location.href = `${API}/export?format=${encodeURIComponent(format)}`;
});

document.querySelector("#import-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;

  const extension = file.name.split(".").pop().toLowerCase();
  const format = extension === "htm" ? "html" : extension;
  if (!["json", "csv", "html"].includes(format)) {
    showMessage("Choose a JSON, CSV, or HTML bookmarks file.", true);
    event.target.value = "";
    return;
  }

  try {
    const result = await request("/import/preview", {
      method: "POST",
      body: JSON.stringify({ format, content: await file.text() }),
    });

    importItems = result.items;
    document.querySelector("#import-summary").textContent =
      `${importItems.length} bookmark(s) found; ${result.conflicts} conflict(s) with existing bookmarks.`;

    document.querySelector("#import-preview").innerHTML = importItems.map((item) => `
      <div class="preview-row">
        <div>
          <strong>${escapeHtml(item.bookmark.title)}</strong>
          <div class="bookmark-url">${escapeHtml(item.bookmark.url)}</div>
          ${item.conflict ? `<small>Matches existing: ${escapeHtml(item.conflict.title)}</small>` : `<small class="new-item">New bookmark</small>`}
        </div>
        ${item.conflict ? `
          <label class="choice-label">Conflict
            <select data-choice="${item.index}">
              <option value="skip">Keep existing</option>
              <option value="replace">Replace with imported</option>
            </select>
          </label>` : ""}
      </div>
    `).join("") || `<p class="muted">No bookmarks found in this file.</p>`;

    importDialog.showModal();
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    event.target.value = "";
  }
});

document.querySelector("#commit-import").addEventListener("click", async () => {
  const choices = {};
  document.querySelectorAll("[data-choice]").forEach((select) => {
    choices[select.dataset.choice] = select.value;
  });

  try {
    const result = await request("/import/commit", {
      method: "POST",
      body: JSON.stringify({ items: importItems, choices }),
    });
    importDialog.close();
    showMessage(`Import complete: ${result.added} added, ${result.updated} replaced, ${result.skipped} skipped.`);
    await loadBookmarks(document.querySelector("#search").value.trim());
  } catch (error) {
    showMessage(error.message, true);
  }
});

document.addEventListener("click", (event) => {
  const closeButton = event.target.closest("[data-close]");
  if (closeButton) document.querySelector(`#${closeButton.dataset.close}`).close();
});

loadBookmarks();
