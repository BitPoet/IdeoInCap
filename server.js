const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { URL } = require("node:url");

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "127.0.0.1";
const APP_DIR = __dirname;
const PUBLIC_DIR = path.join(APP_DIR, "public");
const DATA_DIR = path.join(APP_DIR, ".app-data");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_UPLOAD_BYTES) {
      const error = new Error("Request is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.status = 400;
    throw error;
  }
}

async function readSettings() {
  try {
    return JSON.parse(await fs.readFile(SETTINGS_FILE, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return { datasetParent: "" };
    throw error;
  }
}

async function writeSettings(settings) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(SETTINGS_FILE, `${JSON.stringify(settings, null, 2)}\n`);
}

function assertDatasetName(name) {
  if (typeof name !== "string" || !name.trim()) {
    throw Object.assign(new Error("Dataset title is required."), { status: 400 });
  }
  const title = name.trim();
  if (
    title === "." ||
    title === ".." ||
    /[<>:"/\\|?*\u0000-\u001f]/.test(title) ||
    /[. ]$/.test(title)
  ) {
    throw Object.assign(new Error("Dataset title contains characters that cannot be used in a folder name."), {
      status: 400,
    });
  }
  return title;
}

async function getDatasetParent() {
  const settings = await readSettings();
  if (!settings.datasetParent) {
    throw Object.assign(new Error("Choose a dataset parent folder first."), { status: 409 });
  }
  return path.resolve(settings.datasetParent);
}

async function getDatasetPath(name) {
  const parent = await getDatasetParent();
  const title = assertDatasetName(name);
  const datasetPath = path.resolve(parent, title);
  if (path.dirname(datasetPath).toLowerCase() !== parent.toLowerCase()) {
    throw Object.assign(new Error("Invalid dataset path."), { status: 400 });
  }
  return datasetPath;
}

async function assertDirectory(directoryPath) {
  const resolved = path.resolve(directoryPath);
  const stat = await fs.stat(resolved);
  if (!stat.isDirectory()) {
    throw Object.assign(new Error("The selected path is not a directory."), { status: 400 });
  }
  return resolved;
}

function parseDataUrl(dataUrl, expectedMime) {
  if (typeof dataUrl !== "string") {
    throw Object.assign(new Error("A file is required."), { status: 400 });
  }
  const match = /^data:([^;,]+);base64,([a-zA-Z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match || (expectedMime && match[1] !== expectedMime)) {
    throw Object.assign(new Error(`Expected a ${expectedMime || "base64"} file.`), { status: 400 });
  }
  return Buffer.from(match[2], "base64");
}

function isPng(buffer) {
  return (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  );
}

async function writePng(targetPath, dataUrl) {
  const buffer = parseDataUrl(dataUrl, "image/png");
  if (!isPng(buffer)) {
    throw Object.assign(new Error("The uploaded file is not a valid PNG image."), { status: 400 });
  }
  await fs.writeFile(targetPath, buffer);
}

async function listDatasets() {
  const parent = await getDatasetParent();
  await fs.mkdir(parent, { recursive: true });
  const entries = await fs.readdir(parent, { withFileTypes: true });
  const datasets = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const datasetPath = path.join(parent, entry.name);
    const files = await fs.readdir(datasetPath);
    const trainingCount = files.filter((file) => /^\d+\.png$/i.test(file)).length;
    datasets.push({ title: entry.name, trainingCount });
  }
  return datasets.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
}

async function listEntries(datasetName) {
  const datasetPath = await getDatasetPath(datasetName);
  const files = await fs.readdir(datasetPath);
  const entries = [];
  for (const file of files) {
    const match = /^(\d+)\.png$/i.exec(file);
    if (!match) continue;
    const id = Number(match[1]);
    const base = String(id);
    const hasPrompt = files.includes(`${base}.json`);
    let hasReference = false;
    try {
      await fs.access(path.join(datasetPath, "_controls", `${base}.reference.png`));
      hasReference = true;
    } catch {}
    entries.push({
      id,
      hasTraining: true,
      hasReference,
      hasPrompt,
      status: hasReference && hasPrompt ? "complete" : hasReference || hasPrompt ? "partial" : "missing",
      imageUrl: `/api/datasets/${encodeURIComponent(datasetName)}/entries/${id}/training`,
      referenceUrl: hasReference
        ? `/api/datasets/${encodeURIComponent(datasetName)}/entries/${id}/reference`
        : null,
    });
  }
  return entries.sort((a, b) => a.id - b.id);
}

async function nextEntryId(datasetPath) {
  const files = await fs.readdir(datasetPath);
  const ids = files
    .map((file) => /^(\d+)\.png$/i.exec(file))
    .filter(Boolean)
    .map((match) => Number(match[1]));
  return ids.length ? Math.max(...ids) + 1 : 1;
}

async function sendFile(res, filePath, contentType) {
  try {
    const body = await fs.readFile(filePath);
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": body.length,
      "Cache-Control": "no-store",
    });
    res.end(body);
  } catch (error) {
    if (error.code === "ENOENT") return sendError(res, 404, "File not found.");
    throw error;
  }
}

let driveCache = { expiresAt: 0, drives: [] };

async function listDrives() {
  if (driveCache.expiresAt > Date.now()) return driveCache.drives;

  let drives;
  if (process.platform === "win32") {
    const candidates = Array.from({ length: 26 }, (_, index) =>
      `${String.fromCharCode(65 + index)}:\\`,
    );
    const available = await Promise.all(
      candidates.map(async (root) => {
        try {
          const stat = await fs.stat(root);
          return stat.isDirectory() ? root : null;
        } catch {
          return null;
        }
      }),
    );
    drives = available.filter(Boolean);
  } else {
    drives = [path.parse(os.homedir()).root || "/"];
  }

  driveCache = { expiresAt: Date.now() + 10_000, drives };
  return drives;
}

async function listFolder(directoryPath) {
  const resolved = await assertDirectory(directoryPath);
  const entries = await fs.readdir(resolved, { withFileTypes: true });
  return {
    path: resolved,
    parent: path.dirname(resolved) === resolved ? null : path.dirname(resolved),
    drives: await listDrives(),
    directories: entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => !name.startsWith("."))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  };
}

function validatePrompt(prompt) {
  if (!prompt || typeof prompt !== "object" || Array.isArray(prompt)) {
    throw Object.assign(new Error("Prompt must be a JSON object."), { status: 400 });
  }
  if (typeof prompt.high_level_description !== "string") {
    throw Object.assign(new Error("high_level_description must be a string."), { status: 400 });
  }
  const style = prompt.style_description;
  if (
    !style ||
    typeof style !== "object" ||
    ["aesthetics", "lighting", "photo", "medium"].some((key) => typeof style[key] !== "string")
  ) {
    throw Object.assign(
      new Error("style_description must contain aesthetics, lighting, photo, and medium strings."),
      { status: 400 },
    );
  }
  const composition = prompt.compositional_deconstruction;
  if (!composition || typeof composition.background !== "string") {
    throw Object.assign(new Error("compositional_deconstruction.background must be a string."), {
      status: 400,
    });
  }
  const elements = composition.elements;
  if (!Array.isArray(elements)) {
    throw Object.assign(new Error("Prompt elements must be an array."), { status: 400 });
  }
  for (const element of elements) {
    if (!["obj", "text"].includes(element.type)) {
      throw Object.assign(new Error("Every element must have type obj or text."), { status: 400 });
    }
    if (typeof element.desc !== "string") {
      throw Object.assign(new Error("Every element must have a desc string."), { status: 400 });
    }
    if (element.bbox !== undefined) {
      if (
        !Array.isArray(element.bbox) ||
        element.bbox.length !== 4 ||
        element.bbox.some((value) => !Number.isInteger(value) || value < 0 || value > 1000) ||
        element.bbox[0] >= element.bbox[2] ||
        element.bbox[1] >= element.bbox[3]
      ) {
        throw Object.assign(
          new Error("Bounding boxes must be [y_min, x_min, y_max, x_max] integers from 0 to 1000."),
          { status: 400 },
        );
      }
    }
  }
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);

  if (req.method === "GET" && url.pathname === "/api/settings") {
    return sendJson(res, 200, await readSettings());
  }

  if (req.method === "PUT" && url.pathname === "/api/settings") {
    const body = await readJsonBody(req);
    const datasetParent = await assertDirectory(body.datasetParent);
    await writeSettings({ datasetParent });
    return sendJson(res, 200, { datasetParent });
  }

  if (req.method === "GET" && url.pathname === "/api/folders") {
    const requestedPath = url.searchParams.get("path");
    const startPath = requestedPath || (await readSettings()).datasetParent || os.homedir();
    return sendJson(res, 200, await listFolder(startPath));
  }

  if (req.method === "GET" && url.pathname === "/api/datasets") {
    return sendJson(res, 200, { datasets: await listDatasets() });
  }

  if (req.method === "POST" && url.pathname === "/api/datasets") {
    const body = await readJsonBody(req);
    const title = assertDatasetName(body.title);
    const parent = await getDatasetParent();
    const datasetPath = path.join(parent, title);
    try {
      await fs.mkdir(datasetPath);
    } catch (error) {
      if (error.code === "EEXIST") {
        throw Object.assign(new Error("A dataset with this title already exists."), { status: 409 });
      }
      throw error;
    }
    await fs.mkdir(path.join(datasetPath, "_controls"));
    return sendJson(res, 201, { title });
  }

  if (parts[0] === "api" && parts[1] === "datasets" && parts[2]) {
    const datasetName = parts[2];
    const datasetPath = await getDatasetPath(datasetName);

    if (req.method === "GET" && parts.length === 4 && parts[3] === "entries") {
      return sendJson(res, 200, { entries: await listEntries(datasetName) });
    }

    if (req.method === "POST" && parts.length === 4 && parts[3] === "entries") {
      const body = await readJsonBody(req);
      const id = await nextEntryId(datasetPath);
      await writePng(path.join(datasetPath, `${id}.png`), body.file);
      return sendJson(res, 201, { id });
    }

    if (parts[3] === "entries" && parts[4]) {
      const id = Number(parts[4]);
      if (!Number.isSafeInteger(id) || id < 1) return sendError(res, 400, "Invalid entry number.");
      const base = String(id);

      if (req.method === "GET" && parts[5] === "training") {
        return sendFile(res, path.join(datasetPath, `${base}.png`), "image/png");
      }
      if (req.method === "PUT" && parts[5] === "training") {
        const body = await readJsonBody(req);
        await fs.access(path.join(datasetPath, `${base}.png`));
        await writePng(path.join(datasetPath, `${base}.png`), body.file);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === "GET" && parts[5] === "reference") {
        return sendFile(res, path.join(datasetPath, "_controls", `${base}.reference.png`), "image/png");
      }
      if (req.method === "PUT" && parts[5] === "reference") {
        const body = await readJsonBody(req);
        await fs.access(path.join(datasetPath, `${base}.png`));
        await fs.mkdir(path.join(datasetPath, "_controls"), { recursive: true });
        await writePng(path.join(datasetPath, "_controls", `${base}.reference.png`), body.file);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === "GET" && parts[5] === "prompt") {
        try {
          const prompt = JSON.parse(await fs.readFile(path.join(datasetPath, `${base}.json`), "utf8"));
          return sendJson(res, 200, { prompt });
        } catch (error) {
          if (error.code === "ENOENT") return sendJson(res, 200, { prompt: null });
          throw error;
        }
      }
      if (req.method === "PUT" && parts[5] === "prompt") {
        const body = await readJsonBody(req);
        await fs.access(path.join(datasetPath, `${base}.png`));
        validatePrompt(body.prompt);
        await fs.writeFile(
          path.join(datasetPath, `${base}.json`),
          `${JSON.stringify(body.prompt, null, 2)}\n`,
        );
        return sendJson(res, 200, { ok: true });
      }
    }
  }

  return sendError(res, 404, "API route not found.");
}

async function handleStatic(res, url) {
  const requested = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const filePath = path.resolve(PUBLIC_DIR, requested);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    return sendError(res, 403, "Forbidden.");
  }
  return sendFile(res, filePath, MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream");
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
    } else {
      await handleStatic(res, url);
    }
  } catch (error) {
    console.error(error);
    sendError(res, error.status || (error.code === "ENOENT" ? 404 : 500), error.message || "Unexpected error.");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Ideogram Inpaint Tagger running at http://${HOST}:${PORT}`);
});
