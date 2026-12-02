const labels = {
  movie: "Movie", series: "Series", anime: "Anime",
  planning: "Planning", watching: "Watching", completed: "Completed",
  dropped: "Dropped", on_hold: "On hold", untracked: "Untracked",
};
const byId = id => document.getElementById(id);
const editor = byId("editor");
const heading = byId("editor-heading");
const titleForm = byId("title-form");
const episodeForm = byId("episode-form");
const search = byId("search");
const filter = byId("filter");
const titlesList = byId("titles");
const episodeList = byId("episodes");
let selected = null;
let titleOffset = null;
let episodeOffset = null;
let listRequest;
let editorRequest;
let searchTimer;
let busy = false;

function message(text, error = false) {
  byId("message").textContent = text;
  byId("message").toggleAttribute("data-error", error);
}

async function api(path, { method = "GET", body, signal } = {}) {
  const headers = method === "GET" ? {} : { "X-Daku-Action": "library" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return null;
  if (response.status === 401) throw new Error("Reload the page to sign in again.");
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? "The request failed.");
  return value;
}

function titleLabel(row) {
  return row.year ? `${row.title} (${row.year})` : row.title;
}

function updateSelection() {
  for (const button of titlesList.querySelectorAll("button")) {
    if (button.dataset.id === selected?.id) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
}

async function loadTitles(append = false) {
  listRequest?.abort();
  const controller = new AbortController();
  listRequest = controller;
  byId("more-titles").disabled = true;
  try {
    const query = new URLSearchParams({
      q: search.value, status: filter.value, offset: append ? titleOffset : 0,
    });
    const { items, next_offset } = await api(`/api/titles?${query}`, { signal: controller.signal });
    if (!append) titlesList.replaceChildren();
    for (const row of items) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.className = "title-button";
      button.type = "button";
      button.dataset.id = row.id;
      button.textContent = titleLabel(row);
      const detail = document.createElement("span");
      detail.className = "detail";
      const parts = [labels[row.kind], labels[row.watch_status ?? "untracked"]];
      if (row.episode_count) parts.push(`${row.watched_count}/${row.episode_count} watched`);
      if (row.wanted) parts.push("Wanted");
      detail.textContent = parts.join(" · ");
      button.append(detail);
      button.addEventListener("click", () => openTitle(row.id));
      item.append(button);
      titlesList.append(item);
    }
    updateSelection();
    titleOffset = next_offset;
    byId("more-titles").hidden = titleOffset === null;
    byId("empty").hidden = titlesList.childElementCount > 0;
  } catch (error) {
    if (!controller.signal.aborted) message(error.message, true);
  } finally {
    if (listRequest === controller) byId("more-titles").disabled = false;
  }
}

function episodeItem(row, titleId) {
  const item = document.createElement("li");
  const label = document.createElement("label");
  label.className = "check";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = Boolean(row.watched);
  checkbox.addEventListener("change", async () => {
    const watched = checkbox.checked;
    const saved = await mutate(async () => {
      await api(`/api/titles/${titleId}/episodes/${row.id}`, {
        method: "PATCH", body: { watched },
      });
      await Promise.all([refreshTitle(titleId), loadTitles()]);
    });
    if (!saved) checkbox.checked = !watched;
  });
  const prefix = `S${String(row.season).padStart(2, "0")}E${String(row.episode).padStart(2, "0")}`;
  label.append(checkbox, document.createTextNode(row.name ? `${prefix} · ${row.name}` : prefix));
  item.append(label);
  return item;
}

async function loadEpisodes(titleId, append, signal) {
  const { items, next_offset } = await api(
    `/api/titles/${titleId}/episodes?offset=${append ? episodeOffset : 0}`, { signal },
  );
  if (signal.aborted) return;
  if (!append) episodeList.replaceChildren();
  for (const row of items) episodeList.append(episodeItem(row, titleId));
  episodeOffset = next_offset;
  byId("more-episodes").hidden = episodeOffset === null;
}

function progress(row) {
  byId("episode-progress").textContent = `${row.watched_count} / ${row.episode_count} watched`;
}

function showEditor(row) {
  selected = row;
  titleForm.reset();
  episodeForm.reset();
  byId("episode-details").open = false;
  heading.textContent = row ? titleLabel(row) : "Add title";
  titleForm.elements.title.value = row?.title ?? "";
  titleForm.elements.year.value = row?.year ?? "";
  titleForm.elements.watch_status.value = row?.watch_status ?? "";
  titleForm.elements.wanted.checked = Boolean(row?.wanted);
  byId("kind-field").hidden = row !== null;
  byId("status-field").hidden = row === null;
  byId("wanted-field").hidden = row === null;
  byId("delete-title").hidden = row === null;
  byId("save-title").textContent = row ? "Save changes" : "Add title";
  byId("episode-panel").hidden = !row || row.kind === "movie";
  if (row) progress(row);
  episodeList.replaceChildren();
  episodeOffset = null;
  byId("more-episodes").hidden = true;
  editor.hidden = false;
  updateSelection();
  heading.focus();
}

async function openTitle(id, savedMessage = "") {
  if (busy && !savedMessage) return;
  editorRequest?.abort();
  const controller = new AbortController();
  editorRequest = controller;
  message("");
  try {
    const row = await api(`/api/titles/${id}`, { signal: controller.signal });
    if (controller.signal.aborted) return;
    showEditor(row);
    if (row.kind !== "movie") await loadEpisodes(id, false, controller.signal);
    if (!controller.signal.aborted && savedMessage) message(savedMessage);
  } catch (error) {
    if (!controller.signal.aborted) message(error.message, true);
  }
}

async function refreshTitle(id) {
  const row = await api(`/api/titles/${id}`);
  // Keep unsaved title form edits and the loaded episode page while toggling an episode.
  if (titleForm.elements.watch_status.value === (selected.watch_status ?? "")) {
    titleForm.elements.watch_status.value = row.watch_status ?? "";
  }
  selected = row;
  progress(row);
}

function closeEditor() {
  editorRequest?.abort();
  const button = [...titlesList.querySelectorAll("button")].find(
    item => item.dataset.id === selected?.id,
  );
  selected = null;
  editor.hidden = true;
  updateSelection();
  (button ?? byId("new-title")).focus();
}

function lockEditor(locked) {
  busy = locked;
  for (const control of editor.querySelectorAll("fieldset, #episodes input, #more-episodes, #close-editor")) {
    control.disabled = locked;
  }
  byId("new-title").disabled = locked;
}

async function mutate(action) {
  if (busy) return false;
  lockEditor(true);
  message("");
  try {
    await action();
    return true;
  } catch (error) {
    message(error.message, true);
    return false;
  } finally {
    lockEditor(false);
  }
}

search.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadTitles, 220);
});
filter.addEventListener("change", () => {
  clearTimeout(searchTimer);
  void loadTitles();
});
byId("more-titles").addEventListener("click", () => loadTitles(true));
byId("more-episodes").addEventListener("click", async () => {
  const button = byId("more-episodes");
  button.disabled = true;
  try {
    await loadEpisodes(selected.id, true, editorRequest.signal);
  } catch (error) {
    if (error.name !== "AbortError") message(error.message, true);
  } finally {
    button.disabled = busy;
  }
});
byId("new-title").addEventListener("click", () => {
  editorRequest?.abort();
  message("");
  showEditor(null);
});
byId("close-editor").addEventListener("click", closeEditor);
byId("delete-title").addEventListener("click", () => {
  if (!confirm(`Remove “${selected.title}” and its episode history from the hosted library?`)) return;
  void mutate(async () => {
    await api(`/api/titles/${selected.id}`, { method: "DELETE" });
    closeEditor();
    await loadTitles();
    message("Title removed.");
  });
});

titleForm.addEventListener("submit", event => {
  event.preventDefault();
  const data = new FormData(titleForm);
  const title = data.get("title").trim();
  const year = data.get("year") ? Number(data.get("year")) : null;
  const previous = selected;
  if (previous) {
    const fields = { title, year, wanted: data.has("wanted"), watch_status: data.get("watch_status") || null };
    const changes = Object.fromEntries(Object.entries(fields).filter(
      ([key, value]) => value !== (key === "wanted" ? Boolean(previous.wanted) : previous[key]),
    ));
    if (!Object.keys(changes).length) return;
    void mutate(async () => {
      await api(`/api/titles/${previous.id}`, { method: "PATCH", body: changes });
      await Promise.all([loadTitles(), openTitle(previous.id, "Changes saved.")]);
    });
  } else {
    void mutate(async () => {
      await api("/api/titles", {
        method: "POST", body: { title, year, kind: data.get("kind") },
      });
      closeEditor();
      await loadTitles();
      message("Title added.");
    });
  }
});

episodeForm.addEventListener("submit", event => {
  event.preventDefault();
  const titleId = selected.id;
  const data = new FormData(episodeForm);
  void mutate(async () => {
    await api(`/api/titles/${titleId}/episodes`, {
      method: "POST",
      body: { season: Number(data.get("season")), episode: Number(data.get("episode")), name: data.get("name") },
    });
    episodeForm.reset();
    byId("episode-details").open = false;
    await Promise.all([refreshTitle(titleId), loadEpisodes(titleId, false, editorRequest.signal), loadTitles()]);
    message("Episode added.");
  });
});

void loadTitles();
