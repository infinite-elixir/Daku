const statuses = new Set(["planning", "watching", "completed", "dropped", "on_hold"]);
const kinds = new Set(["movie", "series", "anime"]);
const idPattern = "[0-9a-f-]{36}";
const titlePath = new RegExp(`^/api/titles/(${idPattern})$`);
const episodesPath = new RegExp(`^/api/titles/(${idPattern})/episodes$`);
const episodePath = new RegExp(`^/api/titles/(${idPattern})/episodes/(${idPattern})$`);
const assets = new Set(["/", "/library.css", "/library.js"]);
const encoder = new TextEncoder();
const pageSize = 50;
const maxBodyBytes = 8_192;

function reply(body, status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      ...headers,
    },
  });
}

function json(body, status = 200) {
  return reply(JSON.stringify(body), status, { "Content-Type": "application/json; charset=utf-8" });
}

async function authorized(request, password) {
  const actual = request.headers.get("Authorization");
  if (!actual?.startsWith("Basic ") || actual.length > 512) return false;
  const expected = `Basic ${btoa(`daku:${password}`)}`;
  const [left, right] = await Promise.all(
    [actual, expected].map(value => crypto.subtle.digest("SHA-256", encoder.encode(value))),
  );
  return crypto.subtle.timingSafeEqual(left, right);
}

async function requestObject(request) {
  if (request.headers.get("Content-Type") !== "application/json" || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxBodyBytes) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
    const value = JSON.parse(body + decoder.decode());
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function offsetFrom(url) {
  const raw = url.searchParams.get("offset") ?? "0";
  return /^\d{1,7}$/.test(raw) ? Number(raw) : 0;
}

function page(results, offset) {
  return json({
    items: results.slice(0, pageSize),
    next_offset: results.length > pageSize ? offset + pageSize : null,
  });
}

const titleColumns = `
  id, title, kind, year, wanted, watch_status,
  (SELECT COUNT(*) FROM episodes WHERE title_id = titles.id AND season > 0) AS episode_count,
  (SELECT COUNT(*) FROM episodes WHERE title_id = titles.id AND season > 0 AND watched = 1)
    AS watched_count
`;

async function listTitles(db, url) {
  const query = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
  const status = url.searchParams.get("status") ?? "";
  const offset = offsetFrom(url);
  if (status && status !== "untracked" && !statuses.has(status)) {
    return json({ error: "Invalid watch status." }, 400);
  }
  const escaped = query.replace(/[~%_]/g, value => `~${value}`);
  const { results } = await db.prepare(`
    SELECT ${titleColumns} FROM titles
    WHERE title LIKE ? ESCAPE '~' AND (? = '' OR COALESCE(watch_status, 'untracked') = ?)
    ORDER BY title COLLATE NOCASE, id LIMIT ? OFFSET ?
  `).bind(`%${escaped}%`, status, status, pageSize + 1, offset).all();
  return page(results, offset);
}

async function listEpisodes(db, url, titleId) {
  const offset = offsetFrom(url);
  const { results } = await db.prepare(`
    SELECT id, season, episode, name, air_date, watched FROM episodes
    WHERE title_id = ? ORDER BY season, episode, id LIMIT ? OFFSET ?
  `).bind(titleId, pageSize + 1, offset).all();
  return page(results, offset);
}

function validTitle(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 500;
}

function validYear(value) {
  return value === null || (Number.isInteger(value) && value >= 1800 && value <= 2200);
}

async function addTitle(db, body) {
  if (!validTitle(body.title) || !kinds.has(body.kind) || !validYear(body.year)) {
    return json({ error: "Enter a title, type and valid year." }, 400);
  }
  const id = crypto.randomUUID();
  await db.prepare(`
    INSERT INTO titles (id, title, kind, year, added_at, wanted)
    VALUES (?, ?, ?, ?, ?, 0)
  `).bind(id, body.title.trim(), body.kind, body.year, new Date().toISOString()).run();
  return json({ id }, 201);
}

async function editTitle(db, titleId, body) {
  const changes = [];
  const values = [];
  const now = new Date().toISOString();
  for (const field of Object.keys(body)) {
    const value = body[field];
    if (field === "title" && validTitle(value)) {
      changes.push("title = ?");
      values.push(value.trim());
    } else if (field === "year" && validYear(value)) {
      changes.push("year = ?");
      values.push(value);
    } else if (field === "wanted" && typeof value === "boolean") {
      changes.push("wanted = ?", "wanted_at = ?");
      values.push(Number(value), value ? now : null);
    } else if (field === "watch_status" && (value === null || statuses.has(value))) {
      changes.push("watch_status = ?", "status_changed_at = ?");
      values.push(value, now);
    } else {
      return json({ error: "Check the title, year and watch status." }, 400);
    }
  }
  if (!changes.length) return reply(null, 204);

  const updates = [
    db.prepare(`UPDATE titles SET ${changes.join(", ")} WHERE id = ?`).bind(...values, titleId),
  ];
  if (body.watch_status === "completed") {
    updates.push(db.prepare(`
      UPDATE episodes SET watched = 1, watched_at = ?
      WHERE title_id = ? AND season > 0 AND watched = 0
    `).bind(now, titleId));
  }
  const [result] = await db.batch(updates);
  return result.meta.changes ? reply(null, 204) : json({ error: "Title not found." }, 404);
}

async function addEpisode(db, titleId, body) {
  const { season, episode, name } = body;
  if (!Number.isInteger(season) || season < 0 || season > 999 ||
      !Number.isInteger(episode) || episode < 1 || episode > 99999 ||
      typeof name !== "string" || name.length > 500) {
    return json({ error: "Enter a valid season and episode number." }, 400);
  }
  const id = crypto.randomUUID();
  const result = await db.prepare(`
    INSERT INTO episodes (id, title_id, season, episode, name, watched)
    SELECT ?, id, ?, ?, ?, 0 FROM titles
    WHERE id = ? AND kind != 'movie' AND NOT EXISTS (
      SELECT 1 FROM episodes WHERE title_id = ? AND season = ? AND episode = ?
    )
  `).bind(id, season, episode, name.trim() || null, titleId, titleId, season, episode).run();
  return result.meta.changes ? json({ id }, 201) :
    json({ error: "This episode already exists or the title cannot have episodes." }, 409);
}

async function watchEpisode(db, titleId, episodeId, body) {
  if (typeof body.watched !== "boolean") return json({ error: "Choose a watched state." }, 400);
  const now = new Date().toISOString();
  const [episode] = await db.batch([
    db.prepare(`UPDATE episodes SET watched = ?, watched_at = ? WHERE title_id = ? AND id = ?`)
      .bind(Number(body.watched), body.watched ? now : null, titleId, episodeId),
    db.prepare(`
      UPDATE titles SET status_changed_at = ?, watch_status = CASE
        WHEN NOT EXISTS (SELECT 1 FROM episodes WHERE title_id = titles.id AND season > 0 AND watched = 0)
        THEN 'completed' ELSE 'watching' END
      WHERE id = ? AND EXISTS (SELECT 1 FROM episodes WHERE title_id = titles.id AND id = ?)
        AND (watch_status IS NULL OR watch_status IN ('planning', 'watching'))
        AND EXISTS (SELECT 1 FROM episodes WHERE title_id = titles.id AND season > 0 AND watched = 1)
        AND (watch_status IS NOT 'watching' OR NOT EXISTS (
          SELECT 1 FROM episodes WHERE title_id = titles.id AND season > 0 AND watched = 0
        ))
    `).bind(now, titleId, episodeId),
  ]);
  return episode.meta.changes ? reply(null, 204) : json({ error: "Episode not found." }, 404);
}

async function dispatch(request, env, url) {
  const { pathname } = url;
  const { method } = request;
  const db = env.LIBRARY;
  const title = pathname.match(titlePath);
  const episodes = pathname.match(episodesPath);
  const episode = pathname.match(episodePath);

  if (method === "GET") {
    if (pathname === "/api/titles") return listTitles(db, url);
    if (title) {
      const row = await db.prepare(`SELECT ${titleColumns} FROM titles WHERE id = ?`)
        .bind(title[1]).first();
      return row ? json(row) : json({ error: "Title not found." }, 404);
    }
    if (episodes) return listEpisodes(db, url, episodes[1]);
    if (assets.has(pathname)) {
      const asset = await env.ASSETS.fetch(new Request(url));
      return reply(asset.body, asset.status, {
        "Content-Type": asset.headers.get("Content-Type") ?? "application/octet-stream",
      });
    }
  }

  if (["POST", "PATCH", "DELETE"].includes(method)) {
    // Browsers cannot submit this header cross-origin without a successful CORS preflight.
    if (request.headers.get("X-Daku-Action") !== "library") {
      return json({ error: "Missing library action header." }, 403);
    }
    if (method === "DELETE" && title) {
      const result = await db.prepare("DELETE FROM titles WHERE id = ?").bind(title[1]).run();
      return result.meta.changes ? reply(null, 204) : json({ error: "Title not found." }, 404);
    }
    const body = await requestObject(request);
    if (!body) return json({ error: "Invalid or oversized JSON." }, 400);
    if (method === "POST" && pathname === "/api/titles") return addTitle(db, body);
    if (method === "POST" && episodes) return addEpisode(db, episodes[1], body);
    if (method === "PATCH" && title) return editTitle(db, title[1], body);
    if (method === "PATCH" && episode) return watchEpisode(db, episode[1], episode[2], body);
  }
  return json({ error: "Not found." }, 404);
}

export default {
  async fetch(request, env) {
    if (!/^[\x21-\x7e]{32,128}$/.test(env.LIBRARY_PASSWORD ?? "")) {
      return reply("Library sign-in is unavailable.", 503);
    }
    if (!await authorized(request, env.LIBRARY_PASSWORD)) {
      return reply("Sign in to your Daku library.", 401, {
        "WWW-Authenticate": 'Basic realm="Daku Library"',
      });
    }
    try {
      return await dispatch(request, env, new URL(request.url));
    } catch {
      return json({ error: "The library is temporarily unavailable. Try again." }, 500);
    }
  },
};
