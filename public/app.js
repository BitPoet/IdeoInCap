const state = {
  settings: { datasetParent: "" },
  datasets: [],
  activeDataset: null,
  entries: [],
  folder: null,
  promptEntry: null,
  prompt: null,
  selectedElement: null,
  drawing: false,
  drawStart: null,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const elements = {
  datasetList: $("#dataset-list"),
  datasetTitle: $("#dataset-title"),
  storageSummary: $("#storage-summary"),
  emptyState: $("#empty-state"),
  emptyAction: $("#empty-action"),
  datasetView: $("#dataset-view"),
  entryCount: $("#entry-count"),
  tileGrid: $("#tile-grid"),
  settingsButton: $("#settings-button"),
  newDatasetButton: $("#new-dataset-button"),
  addImagesButton: $("#add-images-button"),
  addImagesInput: $("#add-images-input"),
  folderDialog: $("#folder-dialog"),
  driveSelect: $("#drive-select"),
  folderPath: $("#folder-path"),
  folderBrowser: $("#folder-browser"),
  chooseFolderButton: $("#choose-folder-button"),
  datasetDialog: $("#dataset-dialog"),
  datasetForm: $("#dataset-form"),
  datasetNameInput: $("#dataset-name-input"),
  promptDialog: $("#prompt-dialog"),
  promptTitle: $("#prompt-title"),
  promptImage: $("#prompt-image"),
  imageStage: $("#image-stage"),
  bboxLayer: $("#bbox-layer"),
  drawRect: $("#draw-rect"),
  drawButton: $("#draw-bbox-button"),
  canvasHelp: $("#canvas-help"),
  elementList: $("#element-list"),
  referencePreviewDialog: $("#reference-preview-dialog"),
  referencePreviewTitle: $("#reference-preview-title"),
  referencePreviewImage: $("#reference-preview-image"),
};

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function toast(message, type = "") {
  const item = document.createElement("div");
  item.className = `toast ${type}`;
  item.textContent = message;
  $("#toast-region").append(item);
  setTimeout(() => item.remove(), 3200);
}

function showError(error) {
  console.error(error);
  toast(error.message || "Something went wrong.", "error");
}

function basename(value) {
  return value.split(/[\\/]/).filter(Boolean).pop() || value;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function statusLabel(entry) {
  if (entry.status === "complete") return "Reference + prompt ready";
  if (entry.status === "partial") return entry.hasReference ? "Prompt needed" : "Reference needed";
  return "Reference + prompt needed";
}

async function loadApp() {
  state.settings = await api("/api/settings");
  renderSettings();
  if (state.settings.datasetParent) await loadDatasets();
  renderEmptyState();
}

function renderSettings() {
  elements.storageSummary.textContent = state.settings.datasetParent
    ? basename(state.settings.datasetParent)
    : "Not configured";
}

async function loadDatasets(preferredTitle = state.activeDataset) {
  try {
    const data = await api("/api/datasets");
    state.datasets = data.datasets;
    renderDatasets();
    if (preferredTitle && state.datasets.some((dataset) => dataset.title === preferredTitle)) {
      await selectDataset(preferredTitle);
    } else if (state.activeDataset && !state.datasets.some((dataset) => dataset.title === state.activeDataset)) {
      state.activeDataset = null;
      state.entries = [];
    }
    renderEmptyState();
  } catch (error) {
    if (error.message.includes("Choose a dataset parent")) {
      state.datasets = [];
      renderDatasets();
      renderEmptyState();
      return;
    }
    showError(error);
  }
}

function renderDatasets() {
  elements.datasetList.replaceChildren();
  for (const dataset of state.datasets) {
    const button = document.createElement("button");
    button.className = `dataset-link ${dataset.title === state.activeDataset ? "active" : ""}`;
    button.innerHTML = `<strong></strong><small>${dataset.trainingCount}</small>`;
    $("strong", button).textContent = dataset.title;
    button.addEventListener("click", () => selectDataset(dataset.title));
    elements.datasetList.append(button);
  }
}

function renderEmptyState() {
  const configured = Boolean(state.settings.datasetParent);
  const hasActive = Boolean(state.activeDataset);
  elements.emptyState.classList.toggle("hidden", hasActive);
  elements.datasetView.classList.toggle("hidden", !hasActive);
  if (hasActive) return;

  elements.datasetTitle.textContent = configured ? "Choose a dataset" : "Set up your workspace";
  $(".empty-state .eyebrow").textContent = configured ? "No dataset selected" : "Start here";
  $(".empty-state h2").textContent = configured
    ? "Choose a dataset or make a new one."
    : "Build a precise image-pair dataset.";
  $(".empty-state > p:not(.eyebrow)").textContent = configured
    ? "Your datasets live as ordinary folders and files inside the selected storage location."
    : "Choose a storage folder, create a dataset, then drop in your first PNG.";
  elements.emptyAction.textContent = configured ? "Create dataset" : "Choose storage folder";
}

async function selectDataset(title) {
  state.activeDataset = title;
  elements.datasetTitle.textContent = title;
  renderDatasets();
  renderEmptyState();
  await loadEntries();
}

async function loadEntries() {
  if (!state.activeDataset) return;
  const data = await api(`/api/datasets/${encodeURIComponent(state.activeDataset)}/entries`);
  state.entries = data.entries;
  const current = state.datasets.find((dataset) => dataset.title === state.activeDataset);
  if (current) current.trainingCount = state.entries.length;
  renderDatasets();
  renderTiles();
}

function renderTiles() {
  elements.entryCount.textContent = `${state.entries.length} ${state.entries.length === 1 ? "entry" : "entries"}`;
  elements.tileGrid.replaceChildren();

  for (const entry of state.entries) {
    const fragment = $("#tile-template").content.cloneNode(true);
    const tile = $(".image-tile", fragment);
    tile.dataset.status = entry.status;
    $(".tile-image", tile).src = `${entry.imageUrl}?v=${Date.now()}`;
    $(".tile-image", tile).alt = `Training image ${entry.id}`;
    $(".tile-number", tile).textContent = String(entry.id).padStart(3, "0");
    $(".tile-filename", tile).textContent = `${entry.id}.png`;
    $(".tile-status", tile).textContent = statusLabel(entry);
    $(".edit-prompt-button", tile).addEventListener("click", () => openPromptEditor(entry));

    if (entry.hasReference) {
      const thumbnail = $(".reference-thumbnail", tile);
      const thumbnailImage = $("img", thumbnail);
      thumbnail.classList.remove("hidden");
      thumbnailImage.src = `${entry.referenceUrl}?v=${Date.now()}`;
      thumbnailImage.alt = `Reference image ${entry.id}`;
      thumbnail.addEventListener("click", (event) => {
        event.stopPropagation();
        openReferencePreview(entry);
      });
      thumbnail.addEventListener("dragover", (event) => event.stopPropagation());
      thumbnail.addEventListener("drop", (event) => event.stopPropagation());
    }

    for (const target of $$(".drop-target", tile)) {
      target.addEventListener("click", () => chooseTileFile(entry, target.dataset.upload));
      target.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.stopPropagation();
        target.classList.add("drag-over");
      });
      target.addEventListener("dragleave", () => target.classList.remove("drag-over"));
      target.addEventListener("drop", (event) => {
        event.preventDefault();
        event.stopPropagation();
        target.classList.remove("drag-over");
        handleTileFile(entry, target.dataset.upload, event.dataTransfer.files[0]);
      });
    }

    const wrap = $(".tile-image-wrap", tile);
    wrap.addEventListener("dragover", (event) => {
      event.preventDefault();
      const file = event.dataTransfer.files[0];
      const item = event.dataTransfer.items?.[0];
      const isPng =
        file?.type === "image/png" ||
        file?.name.toLowerCase().endsWith(".png") ||
        item?.type === "image/png";
      if (isPng) {
        event.dataTransfer.dropEffect = "copy";
        wrap.classList.add("training-drag");
      }
    });
    wrap.addEventListener("dragleave", (event) => {
      if (!wrap.contains(event.relatedTarget)) wrap.classList.remove("training-drag");
    });
    wrap.addEventListener("drop", (event) => {
      event.preventDefault();
      wrap.classList.remove("training-drag");
      handleTileFile(entry, "training", event.dataTransfer.files[0]);
    });
    elements.tileGrid.append(fragment);
  }

  const newTile = document.createElement("button");
  newTile.className = "new-tile";
  newTile.innerHTML = `<span class="plus">+</span><strong>Add training PNG</strong><span>Click or drop one or more images</span>`;
  newTile.addEventListener("click", () => elements.addImagesInput.click());
  newTile.addEventListener("dragover", (event) => {
    event.preventDefault();
    newTile.classList.add("drag-over");
  });
  newTile.addEventListener("dragleave", () => newTile.classList.remove("drag-over"));
  newTile.addEventListener("drop", (event) => {
    event.preventDefault();
    newTile.classList.remove("drag-over");
    uploadTrainingImages([...event.dataTransfer.files]);
  });
  elements.tileGrid.append(newTile);
}

function openReferencePreview(entry) {
  elements.referencePreviewTitle.textContent = `${state.activeDataset} · ${entry.id}.reference.png`;
  elements.referencePreviewImage.src = `${entry.referenceUrl}?v=${Date.now()}`;
  elements.referencePreviewDialog.showModal();
}

function chooseTileFile(entry, kind) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = kind === "reference" ? "image/png" : "application/json,.json";
  input.addEventListener("change", () => handleTileFile(entry, kind, input.files[0]), { once: true });
  input.click();
}

async function handleTileFile(entry, kind, file) {
  if (!file) return;
  try {
    if (kind === "training") {
      if (file.type !== "image/png" && !file.name.toLowerCase().endsWith(".png")) {
        throw new Error("Training images must be PNG files.");
      }
      await api(
        `/api/datasets/${encodeURIComponent(state.activeDataset)}/entries/${entry.id}/training`,
        { method: "PUT", body: JSON.stringify({ file: await fileToDataUrl(file) }) },
      );
      toast(`Training image ${entry.id}.png replaced`);
    } else if (kind === "reference") {
      if (file.type !== "image/png" && !file.name.toLowerCase().endsWith(".png")) {
        throw new Error("Reference images must be PNG files.");
      }
      await api(
        `/api/datasets/${encodeURIComponent(state.activeDataset)}/entries/${entry.id}/reference`,
        { method: "PUT", body: JSON.stringify({ file: await fileToDataUrl(file) }) },
      );
      toast(`Reference added to ${entry.id}.png`);
    } else {
      const prompt = JSON.parse(await file.text());
      await api(`/api/datasets/${encodeURIComponent(state.activeDataset)}/entries/${entry.id}/prompt`, {
        method: "PUT",
        body: JSON.stringify({ prompt }),
      });
      toast(`Prompt added to ${entry.id}.png`);
    }
    await loadEntries();
  } catch (error) {
    showError(error instanceof SyntaxError ? new Error("The prompt file is not valid JSON.") : error);
  }
}

async function uploadTrainingImages(files) {
  const pngs = files.filter((file) => file.type === "image/png" || file.name.toLowerCase().endsWith(".png"));
  if (!pngs.length) return showError(new Error("Training images must be PNG files."));
  try {
    for (const file of pngs) {
      await api(`/api/datasets/${encodeURIComponent(state.activeDataset)}/entries`, {
        method: "POST",
        body: JSON.stringify({ file: await fileToDataUrl(file) }),
      });
    }
    toast(`${pngs.length} training ${pngs.length === 1 ? "image" : "images"} added`);
    await loadEntries();
  } catch (error) {
    showError(error);
  }
}

async function openFolderDialog(path) {
  try {
    const data = await api(`/api/folders${path ? `?path=${encodeURIComponent(path)}` : ""}`);
    state.folder = data;
    renderFolderDialog();
    if (!elements.folderDialog.open) elements.folderDialog.showModal();
  } catch (error) {
    showError(error);
  }
}

function renderFolderDialog() {
  const currentDrive = getPathRoot(state.folder.path);
  const availableDrives = state.folder.drives?.length ? state.folder.drives : [currentDrive];
  elements.driveSelect.replaceChildren();
  for (const drive of availableDrives) {
    const option = document.createElement("option");
    option.value = drive;
    option.textContent = drive;
    option.selected = drive.toLowerCase() === currentDrive.toLowerCase();
    elements.driveSelect.append(option);
  }
  elements.folderPath.textContent = state.folder.path;
  elements.folderBrowser.replaceChildren();
  if (state.folder.parent) {
    const up = folderRow("↰", "Parent folder");
    up.addEventListener("click", () => openFolderDialog(state.folder.parent));
    elements.folderBrowser.append(up);
  }
  for (const name of state.folder.directories) {
    const row = folderRow("▱", name);
    row.addEventListener("click", () => openFolderDialog(joinPath(state.folder.path, name)));
    elements.folderBrowser.append(row);
  }
  if (!state.folder.parent && !state.folder.directories.length) {
    elements.folderBrowser.innerHTML = `<div class="folder-empty">No subfolders here.</div>`;
  }
}

function getPathRoot(value) {
  const windowsRoot = /^[a-z]:[\\/]/i.exec(value);
  if (windowsRoot) return `${value.slice(0, 2)}\\`;
  return "/";
}

function folderRow(icon, label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "folder-row";
  button.innerHTML = `<span>${icon}</span><span></span>`;
  $("span:last-child", button).textContent = label;
  return button;
}

function joinPath(parent, child) {
  const separator = parent.includes("\\") ? "\\" : "/";
  return `${parent.replace(/[\\/]$/, "")}${separator}${child}`;
}

function openDatasetDialog() {
  if (!state.settings.datasetParent) return openFolderDialog();
  elements.datasetNameInput.value = "";
  elements.datasetDialog.showModal();
  requestAnimationFrame(() => elements.datasetNameInput.focus());
}

async function createDataset() {
  const title = elements.datasetNameInput.value.trim();
  if (!title) return showError(new Error("Enter a dataset title."));
  try {
    const data = await api("/api/datasets", { method: "POST", body: JSON.stringify({ title }) });
    elements.datasetDialog.close();
    await loadDatasets(data.title);
    toast(`Dataset “${data.title}” created`);
  } catch (error) {
    showError(error);
  }
}

function emptyPrompt() {
  return {
    high_level_description: "",
    style_description: {
      aesthetics: "",
      lighting: "",
      photo: "",
      medium: "",
    },
    compositional_deconstruction: {
      background: "",
      elements: [],
    },
  };
}

function normalizePrompt(prompt) {
  const base = emptyPrompt();
  if (!prompt) return base;
  const oldStyle = prompt.style || {};
  const style = prompt.style_description || {};
  const background = prompt.compositional_deconstruction?.background;
  return {
    high_level_description: prompt.high_level_description || "",
    style_description: {
      aesthetics: style.aesthetics ?? oldStyle.label ?? "",
      lighting: style.lighting ?? oldStyle.lighting ?? "",
      photo: style.photo ?? oldStyle.photo ?? oldStyle.perspective ?? "",
      medium: style.medium ?? oldStyle.medium ?? oldStyle.texture ?? "",
    },
    compositional_deconstruction: {
      background: typeof background === "object" ? background.description || "" : background || "",
      elements: (prompt.compositional_deconstruction?.elements || []).map((element) => ({
        type: element.type === "text" ? "text" : "obj",
        desc: element.desc || element.description || element.text || "",
        bbox: Array.isArray(element.bbox) ? element.bbox.map(Number) : null,
      })),
    },
  };
}

async function openPromptEditor(entry) {
  try {
    const data = await api(
      `/api/datasets/${encodeURIComponent(state.activeDataset)}/entries/${entry.id}/prompt`,
    );
    state.promptEntry = entry;
    state.prompt = normalizePrompt(data.prompt);
    state.selectedElement = state.prompt.compositional_deconstruction.elements.length ? 0 : null;
    state.drawing = false;
    elements.promptTitle.textContent = `${state.activeDataset} · ${entry.id}.png`;
    elements.promptImage.src = `${entry.imageUrl}?v=${Date.now()}`;
    populatePromptFields();
    renderElements();
    elements.promptDialog.showModal();
    elements.promptImage.addEventListener("load", syncBboxLayer, { once: true });
    requestAnimationFrame(syncBboxLayer);
  } catch (error) {
    showError(error);
  }
}

function populatePromptFields() {
  $("#prompt-description").value = state.prompt.high_level_description;
  $("#style-aesthetics").value = state.prompt.style_description.aesthetics;
  $("#style-lighting").value = state.prompt.style_description.lighting;
  $("#style-photo").value = state.prompt.style_description.photo;
  $("#style-medium").value = state.prompt.style_description.medium;
  $("#background-description").value = state.prompt.compositional_deconstruction.background;
}

function collectPromptFields() {
  return {
    high_level_description: $("#prompt-description").value.trim(),
    style_description: {
      aesthetics: $("#style-aesthetics").value.trim(),
      lighting: $("#style-lighting").value.trim(),
      photo: $("#style-photo").value.trim(),
      medium: $("#style-medium").value.trim(),
    },
    compositional_deconstruction: {
      background: $("#background-description").value.trim(),
      elements: state.prompt.compositional_deconstruction.elements.map((element) => ({
        type: element.type,
        ...(element.bbox ? { bbox: element.bbox.map(Number) } : {}),
        desc: element.desc.trim(),
      })),
    },
  };
}

function addElement() {
  const items = state.prompt.compositional_deconstruction.elements;
  items.push({ type: "obj", desc: "", bbox: null });
  state.selectedElement = items.length - 1;
  renderElements();
}

function renderElements() {
  const items = state.prompt.compositional_deconstruction.elements;
  elements.elementList.replaceChildren();
  if (!items.length) {
    elements.elementList.innerHTML = `<div class="empty-elements">No elements yet. Add one, then draw its box on the image.</div>`;
    renderBboxes();
    return;
  }

  items.forEach((item, index) => {
    const fragment = $("#element-template").content.cloneNode(true);
    const card = $(".element-card", fragment);
    card.dataset.index = index;
    card.classList.toggle("open", index === state.selectedElement);
    card.classList.toggle("selected", index === state.selectedElement);
    $(".element-index", card).textContent = String(index + 1).padStart(2, "0");
    $(".element-title", card).textContent = item.desc || "Untitled element";
    $(".element-subtitle", card).textContent = item.bbox ? `bbox · ${item.bbox.join(", ")}` : "No bounding box";

    const summary = $(".element-summary", card);
    summary.addEventListener("click", () => {
      state.selectedElement = index;
      renderElements();
    });

    for (const typeButton of $$(".segmented button", card)) {
      typeButton.classList.toggle("active", typeButton.dataset.type === item.type);
      typeButton.addEventListener("click", () => {
        item.type = typeButton.dataset.type;
        renderElements();
      });
    }

    const description = $(".element-description-field textarea", card);
    description.value = item.desc;
    description.addEventListener("input", () => {
      item.desc = description.value;
      $(".element-title", card).textContent = item.desc || "Untitled element";
      renderBboxes();
    });

    const textField = $(".element-text-field", card);
    textField.classList.add("hidden");
    const textInput = $("input", textField);
    textInput.value = "";

    const coordInputs = $$(".coord-grid input", card);
    coordInputs.forEach((input, coordIndex) => {
      input.value = item.bbox?.[coordIndex] ?? "";
      input.addEventListener("input", () => {
        const values = coordInputs.map((coordInput) =>
          coordInput.value === "" ? null : Math.max(0, Math.min(1000, Number(coordInput.value))),
        );
        item.bbox = values.every((value) => value !== null) ? values : null;
        $(".element-subtitle", card).textContent = item.bbox ? `bbox · ${item.bbox.join(", ")}` : "No bounding box";
        renderBboxes();
      });
    });

    $(".draw-for-element", card).addEventListener("click", () => startDrawing(index));
    $(".delete-element", card).addEventListener("click", () => {
      items.splice(index, 1);
      state.selectedElement = items.length ? Math.min(index, items.length - 1) : null;
      renderElements();
    });
    elements.elementList.append(fragment);
  });
  renderBboxes();
}

function syncBboxLayer() {
  const imageRect = elements.promptImage.getBoundingClientRect();
  const stageRect = elements.imageStage.getBoundingClientRect();
  Object.assign(elements.bboxLayer.style, {
    left: `${imageRect.left - stageRect.left}px`,
    top: `${imageRect.top - stageRect.top}px`,
    width: `${imageRect.width}px`,
    height: `${imageRect.height}px`,
  });
  renderBboxes();
}

function renderBboxes() {
  elements.bboxLayer.replaceChildren();
  const items = state.prompt?.compositional_deconstruction?.elements || [];
  items.forEach((item, index) => {
    if (!item.bbox) return;
    const [yMin, xMin, yMax, xMax] = item.bbox;
    const box = document.createElement("div");
    box.className = `bbox ${index === state.selectedElement ? "" : "inactive"}`;
    Object.assign(box.style, {
      top: `${yMin / 10}%`,
      left: `${xMin / 10}%`,
      width: `${(xMax - xMin) / 10}%`,
      height: `${(yMax - yMin) / 10}%`,
    });
    const label = document.createElement("span");
    label.textContent = `${index + 1} · ${item.desc || item.type}`;
    box.append(label);
    elements.bboxLayer.append(box);
  });
}

function startDrawing(index = state.selectedElement) {
  if (index === null || index === undefined) {
    addElement();
    index = state.selectedElement;
  }
  state.selectedElement = index;
  state.drawing = true;
  elements.drawButton.classList.add("active");
  elements.drawButton.textContent = "Crosshair active";
  elements.imageStage.style.cursor = "crosshair";
  elements.canvasHelp.textContent = "Drag across the image to place the selected element.";
  renderElements();
}

function stopDrawing() {
  state.drawing = false;
  state.drawStart = null;
  elements.drawButton.classList.remove("active");
  elements.drawButton.textContent = "＋ Draw bbox";
  elements.imageStage.style.cursor = "";
  elements.drawRect.classList.add("hidden");
  elements.canvasHelp.textContent = "Select an element to show its bounding box.";
}

function imagePoint(event) {
  const rect = elements.promptImage.getBoundingClientRect();
  const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
  const y = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
  return { x, y, rect };
}

function beginBox(event) {
  if (!state.drawing || event.button !== 0) return;
  const point = imagePoint(event);
  if (
    event.clientX < point.rect.left ||
    event.clientX > point.rect.right ||
    event.clientY < point.rect.top ||
    event.clientY > point.rect.bottom
  ) return;
  state.drawStart = point;
  elements.imageStage.setPointerCapture(event.pointerId);
  elements.drawRect.classList.remove("hidden");
  updateDrawRect(point, point);
}

function moveBox(event) {
  if (!state.drawStart) return;
  updateDrawRect(state.drawStart, imagePoint(event));
}

function updateDrawRect(start, end) {
  const stageRect = elements.imageStage.getBoundingClientRect();
  const left = Math.min(start.x, end.x) + start.rect.left - stageRect.left;
  const top = Math.min(start.y, end.y) + start.rect.top - stageRect.top;
  Object.assign(elements.drawRect.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${Math.abs(end.x - start.x)}px`,
    height: `${Math.abs(end.y - start.y)}px`,
  });
}

function finishBox(event) {
  if (!state.drawStart) return;
  const end = imagePoint(event);
  const start = state.drawStart;
  const xMin = Math.round((Math.min(start.x, end.x) / start.rect.width) * 1000);
  const xMax = Math.round((Math.max(start.x, end.x) / start.rect.width) * 1000);
  const yMin = Math.round((Math.min(start.y, end.y) / start.rect.height) * 1000);
  const yMax = Math.round((Math.max(start.y, end.y) / start.rect.height) * 1000);
  if (xMax - xMin >= 2 && yMax - yMin >= 2) {
    state.prompt.compositional_deconstruction.elements[state.selectedElement].bbox = [yMin, xMin, yMax, xMax];
  }
  stopDrawing();
  renderElements();
}

async function savePrompt() {
  try {
    const prompt = collectPromptFields();
    await api(
      `/api/datasets/${encodeURIComponent(state.activeDataset)}/entries/${state.promptEntry.id}/prompt`,
      { method: "PUT", body: JSON.stringify({ prompt }) },
    );
    elements.promptDialog.close();
    stopDrawing();
    toast(`Prompt saved for ${state.promptEntry.id}.png`);
    await loadEntries();
  } catch (error) {
    showError(error);
  }
}

elements.settingsButton.addEventListener("click", () => openFolderDialog(state.settings.datasetParent));
elements.driveSelect.addEventListener("change", () => openFolderDialog(elements.driveSelect.value));
elements.emptyAction.addEventListener("click", () =>
  state.settings.datasetParent ? openDatasetDialog() : openFolderDialog(),
);
elements.newDatasetButton.addEventListener("click", openDatasetDialog);
elements.chooseFolderButton.addEventListener("click", async (event) => {
  event.preventDefault();
  try {
    state.settings = await api("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ datasetParent: state.folder.path }),
    });
    state.activeDataset = null;
    state.entries = [];
    elements.folderDialog.close();
    renderSettings();
    await loadDatasets();
    toast("Storage folder updated");
  } catch (error) {
    showError(error);
  }
});
elements.datasetForm.addEventListener("submit", (event) => {
  event.preventDefault();
  createDataset();
});
$("#create-dataset-button").addEventListener("click", (event) => {
  event.preventDefault();
  createDataset();
});
elements.addImagesButton.addEventListener("click", () => elements.addImagesInput.click());
elements.addImagesInput.addEventListener("change", () => {
  uploadTrainingImages([...elements.addImagesInput.files]);
  elements.addImagesInput.value = "";
});
$("#add-element-button").addEventListener("click", addElement);
elements.drawButton.addEventListener("click", () => (state.drawing ? stopDrawing() : startDrawing()));
elements.imageStage.addEventListener("pointerdown", beginBox);
elements.imageStage.addEventListener("pointermove", moveBox);
elements.imageStage.addEventListener("pointerup", finishBox);
$("#close-prompt-button").addEventListener("click", () => {
  stopDrawing();
  elements.promptDialog.close();
});
$("#save-prompt-button").addEventListener("click", savePrompt);
$("#close-reference-preview").addEventListener("click", () => elements.referencePreviewDialog.close());
elements.referencePreviewDialog.addEventListener("click", (event) => {
  if (event.target === elements.referencePreviewDialog) elements.referencePreviewDialog.close();
});
window.addEventListener("resize", () => {
  if (elements.promptDialog.open) syncBboxLayer();
});

loadApp().catch(showError);
