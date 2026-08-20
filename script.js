"use strict";

const GenerationMode = Object.freeze({
  PROCEDURAL: "procedural",
  PRE_RENDERED: "pre-rendered"
});

const SIZE = 16;
const PIXEL_COUNT = SIZE * SIZE;
const NX = 8.5;
const NY = 7.5;
const SCALE_X = 0.3;
const SCALE_Y = SCALE_X * 0.5;
const FRAME_COUNT = 32;
const FRAME_SIZE_DEG = 360 / FRAME_COUNT;
const SAMPLE_STEP = 0.01;
const TRANSPARENT = 0x00000000;
const RED = 0xff1414ff;
const GREY = 0x646464ff;

const state = {
  mode: GenerationMode.PROCEDURAL,
  requestedAngle: 127.36,
  proceduralDatabase: null,
  frames: [],
  currentTexture: new Uint32Array(PIXEL_COUNT),
  editorTexture: new Uint32Array(PIXEL_COUNT),
  editorTool: "red",
  drawing: false,
  pendingImage: null,
  ready: false
};

const elements = {};

function normalizeAngle(angle) {
  return ((angle % 360) + 360) % 360;
}

function textureSignature(texture) {
  return texture.join(",");
}

function pixelIndex(x, y) {
  return y * SIZE + x;
}

function generateProceduralCompass(angle, includePoints = false) {
  const texture = new Uint32Array(PIXEL_COUNT);
  const normalized = normalizeAngle(angle);
  const radians = normalized * Math.PI / 180;
  const rx = Math.sin(radians);
  const ry = Math.cos(radians);
  const horizontal = [];
  const needle = [];

  for (let i = -4; i <= 4; i += 1) {
    const x = Math.trunc(NX + ry * i * SCALE_X);
    const y = Math.trunc(NY - rx * i * SCALE_Y);
    texture[pixelIndex(x, y)] = GREY;
    if (includePoints) horizontal.push({ i, x, y, color: "grey" });
  }

  for (let i = -8; i <= 16; i += 1) {
    const x = Math.trunc(NX + rx * i * SCALE_X);
    const y = Math.trunc(NY + ry * i * SCALE_Y);
    const color = i >= 0 ? RED : GREY;
    texture[pixelIndex(x, y)] = color;
    if (includePoints) needle.push({ i, x, y, color: i >= 0 ? "red" : "grey" });
  }

  return { texture, normalized, radians, horizontal, needle };
}

function refineTransition(leftAngle, rightAngle, leftSignature) {
  let low = leftAngle;
  let high = rightAngle;
  for (let iteration = 0; iteration < 48; iteration += 1) {
    const middle = (low + high) / 2;
    const signature = textureSignature(generateProceduralCompass(middle).texture);
    if (signature === leftSignature) low = middle;
    else high = middle;
  }
  return high;
}

function intervalWidth(interval) {
  return interval.wraps
    ? (360 - interval.start) + interval.end
    : interval.end - interval.start;
}

function intervalMidpoint(interval) {
  return normalizeAngle(interval.start + intervalWidth(interval) / 2);
}

function buildProceduralTextureDatabase() {
  const bySignature = new Map();
  const segments = [];
  let previousSignature = null;

  for (let sample = 0; sample < Math.round(360 / SAMPLE_STEP); sample += 1) {
    const angle = sample * SAMPLE_STEP;
    const generated = generateProceduralCompass(angle);
    const signature = textureSignature(generated.texture);

    if (!bySignature.has(signature)) {
      bySignature.set(signature, {
        id: bySignature.size,
        signature,
        texture: generated.texture,
        intervals: [],
        representativeAngle: angle
      });
    }

    if (signature !== previousSignature) {
      segments.push({ signature, sampleStart: angle, start: angle, end: 360 });
      previousSignature = signature;
    }
  }

  for (let index = 1; index < segments.length; index += 1) {
    const current = segments[index];
    const previous = segments[index - 1];
    const boundary = refineTransition(
      Math.max(0, current.sampleStart - SAMPLE_STEP),
      current.sampleStart,
      previous.signature
    );
    previous.end = boundary;
    current.start = boundary;
  }

  const first = segments[0];
  const last = segments[segments.length - 1];
  const wrapIsShared = first.signature === last.signature;

  segments.forEach((segment, index) => {
    if (wrapIsShared && (index === 0 || index === segments.length - 1)) return;
    bySignature.get(segment.signature).intervals.push({
      start: segment.start,
      end: segment.end,
      wraps: false
    });
  });

  if (wrapIsShared) {
    bySignature.get(first.signature).intervals.push({
      start: last.start,
      end: first.end,
      wraps: true
    });
  }

  const records = Array.from(bySignature.values());
  records.forEach((record) => {
    record.intervals.sort((a, b) => a.start - b.start);
    record.representativeAngle = intervalMidpoint(record.intervals[0]);
  });

  return { bySignature, records, segments };
}

function buildPreRenderedFrames() {
  return Array.from({ length: FRAME_COUNT }, (_, id) => {
    const centralAngle = id * FRAME_SIZE_DEG;
    const generated = generateProceduralCompass(centralAngle);
    return Object.freeze({
      id,
      centralAngle,
      texture: generated.texture,
      signature: textureSignature(generated.texture)
    });
  });
}

function getPreRenderedFrameIndex(angle) {
  const normalizedAngle = normalizeAngle(angle);
  return Math.floor(
    (normalizedAngle + FRAME_SIZE_DEG / 2) / FRAME_SIZE_DEG
  ) % FRAME_COUNT;
}

function getPreRenderedAngleRange(frame) {
  return {
    start: normalizeAngle(frame.centralAngle - FRAME_SIZE_DEG / 2),
    end: normalizeAngle(frame.centralAngle + FRAME_SIZE_DEG / 2),
    wraps: frame.id === 0
  };
}

function getPreRenderedFrame(angle) {
  return state.frames[getPreRenderedFrameIndex(angle)];
}

function compareTextures(a, b) {
  let distance = 0;
  for (let index = 0; index < PIXEL_COUNT; index += 1) {
    if (a[index] !== b[index]) distance += 1;
  }
  return distance;
}

function findProceduralMatch(texture) {
  const signature = textureSignature(texture);
  const exact = state.proceduralDatabase.bySignature.get(signature) || null;
  const closest = state.proceduralDatabase.records
    .map((record) => ({ record, distance: compareTextures(texture, record.texture) }))
    .sort((a, b) => a.distance - b.distance || a.record.id - b.record.id)
    .slice(0, 5);
  return { exact, closest };
}

function findPreRenderedMatch(texture) {
  const signature = textureSignature(texture);
  const exact = state.frames.filter((frame) => frame.signature === signature);
  const closest = state.frames
    .map((frame) => ({ frame, distance: compareTextures(texture, frame.texture) }))
    .sort((a, b) => a.distance - b.distance || a.frame.id - b.frame.id)
    .slice(0, 5);
  return { exact, closest };
}

function unpackColor(value) {
  return [
    (value >>> 24) & 255,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255
  ];
}

function packColor(red, green, blue, alpha) {
  if (alpha === 0) return TRANSPARENT;
  return (((red << 24) | (green << 16) | (blue << 8) | alpha) >>> 0);
}

function drawCompass(texture, canvas) {
  const context = canvas.getContext("2d", { alpha: true });
  const image = context.createImageData(SIZE, SIZE);
  for (let index = 0; index < PIXEL_COUNT; index += 1) {
    const [red, green, blue, alpha] = unpackColor(texture[index]);
    const offset = index * 4;
    image.data[offset] = red;
    image.data[offset + 1] = green;
    image.data[offset + 2] = blue;
    image.data[offset + 3] = alpha;
  }
  context.clearRect(0, 0, SIZE, SIZE);
  context.putImageData(image, 0, 0);
}

function countColor(texture, color) {
  let count = 0;
  texture.forEach((pixel) => { if (pixel === color) count += 1; });
  return count;
}

function formatAngle(value, digits = 3) {
  const rounded = Math.abs(value) < 0.0000005 ? 0 : value;
  return `${rounded.toFixed(digits)}°`;
}

function formatInterval(interval, digits = 3) {
  const wrap = interval.wraps ? " (wraps 360°)" : "";
  return `${formatAngle(interval.start, digits)} – ${formatAngle(interval.end, digits)}${wrap}`;
}

function formatIntervals(intervals) {
  return intervals.map((interval) => formatInterval(interval)).join("; ");
}

function setInfo(entries) {
  elements.renderInfo.replaceChildren();
  entries.forEach(([label, value]) => {
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = label;
    description.textContent = value;
    elements.renderInfo.append(term, description);
  });
}

function currentProceduralRecord(texture) {
  return state.proceduralDatabase.bySignature.get(textureSignature(texture));
}

function updateRenderInfo(generated, texture) {
  const common = [
    ["Generation mode", state.mode === GenerationMode.PROCEDURAL ? "Procedural" : "Pre-rendered"],
    ["Requested angle", formatAngle(state.requestedAngle, 4)],
    ["Normalized angle", formatAngle(generated.normalized, 4)],
    ["Radians", generated.radians.toFixed(8)]
  ];

  if (state.mode === GenerationMode.PROCEDURAL) {
    const record = currentProceduralRecord(texture);
    setInfo(common.concat([
      ["Texture ID", `#${String(record.id).padStart(2, "0")}`],
      ["Rendered angle", formatAngle(record.representativeAngle, 4)],
      ["Valid angle range", formatIntervals(record.intervals)],
      ["Range width", record.intervals.map((interval) => formatAngle(intervalWidth(interval), 4)).join("; ")],
      ["Red pixels", String(countColor(texture, RED))],
      ["Grey pixels", String(countColor(texture, GREY))],
      ["Total unique procedural textures", String(state.proceduralDatabase.records.length)]
    ]));
  } else {
    const frame = getPreRenderedFrame(state.requestedAngle);
    const range = getPreRenderedAngleRange(frame);
    setInfo(common.concat([
      ["Frame", `${frame.id} / ${FRAME_COUNT - 1}`],
      ["Rendered frame angle", formatAngle(frame.centralAngle, 4)],
      ["Angular resolution", formatAngle(FRAME_SIZE_DEG, 2)],
      ["Valid angle range", formatInterval(range)],
      ["Red pixels", String(countColor(texture, RED))],
      ["Grey pixels", String(countColor(texture, GREY))],
      ["Total frames", String(FRAME_COUNT)]
    ]));
  }
}

function updateComparison(generated) {
  const procedural = generateProceduralCompass(state.requestedAngle);
  const record = currentProceduralRecord(procedural.texture);
  const frame = getPreRenderedFrame(state.requestedAngle);
  drawCompass(procedural.texture, elements.compareProcedural);
  drawCompass(frame.texture, elements.compareFrame);
  elements.compareProceduralInfo.textContent = `Requested ${formatAngle(state.requestedAngle, 2)} · Texture #${record.id}`;
  elements.compareFrameInfo.textContent = `Requested ${formatAngle(state.requestedAngle, 2)} · Frame ${frame.id} at ${formatAngle(frame.centralAngle, 2)}`;
}

function updateDebug(generated) {
  elements.canvasShell.classList.toggle("grid", elements.showGrid.checked);
  elements.coordinateOverlay.classList.toggle("visible", elements.showCoordinates.checked);
  elements.pointsOutput.hidden = !elements.showPoints.checked;
  if (!elements.showPoints.checked) return;

  if (state.mode !== GenerationMode.PROCEDURAL) {
    elements.pointsOutput.innerHTML = "<p>Generated points apply only to Procedural mode. Pre-rendered mode selects an immutable frame.</p>";
    return;
  }

  const points = generateProceduralCompass(state.requestedAngle, true);
  const makeBlock = (title, list) => {
    const wrapper = document.createElement("div");
    const heading = document.createElement("h3");
    const pre = document.createElement("pre");
    heading.textContent = title;
    pre.textContent = list.map((point) => `i = ${String(point.i).padStart(3)} → (${point.x}, ${point.y})  ${point.color}`).join("\n");
    wrapper.append(heading, pre);
    return wrapper;
  };
  elements.pointsOutput.replaceChildren(
    makeBlock("Horizontal Spurs", points.horizontal),
    makeBlock("Main Needle", points.needle)
  );
}

function updateSelectedGalleryItem() {
  const selectedId = state.mode === GenerationMode.PROCEDURAL
    ? currentProceduralRecord(generateProceduralCompass(state.requestedAngle).texture).id
    : getPreRenderedFrameIndex(state.requestedAngle);
  elements.gallery.querySelectorAll(".texture-card").forEach((card) => {
    card.classList.toggle("selected", Number(card.dataset.id) === selectedId);
  });
}

function updateURL() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("angle", String(Number(state.requestedAngle.toFixed(8))));
    url.searchParams.set("mode", state.mode);
    history.replaceState(null, "", url);
  } catch (error) {
    console.warn("URL parameters could not be updated in this context.", error);
  }
}

function updateUI(options = {}) {
  if (!state.ready) return;
  const generated = generateProceduralCompass(state.requestedAngle);
  let texture;

  if (state.mode === GenerationMode.PROCEDURAL) {
    texture = generated.texture;
  } else {
    texture = getPreRenderedFrame(state.requestedAngle).texture;
  }

  state.currentTexture = new Uint32Array(texture);
  drawCompass(texture, elements.compassCanvas);
  elements.angleInput.value = String(Number(state.requestedAngle.toFixed(8)));
  elements.angleSlider.value = String(normalizeAngle(state.requestedAngle));
  elements.modeBadge.textContent = state.mode === GenerationMode.PROCEDURAL ? "Procedural" : "Pre-rendered / 32 frames";
  updateRenderInfo(generated, texture);
  updateComparison(generated);
  updateDebug(generated);
  updateSelectedGalleryItem();
  if (options.updateUrl !== false) updateURL();
}

function setAngle(value, options = {}) {
  if (!Number.isFinite(value)) return;
  state.requestedAngle = value;
  updateUI(options);
}

function setGenerationMode(mode, options = {}) {
  if (!Object.values(GenerationMode).includes(mode)) return;
  state.mode = mode;
  document.querySelectorAll('input[name="mode"]').forEach((radio) => {
    radio.checked = radio.value === mode;
  });
  renderGallery();
  updateUI(options);
}

function makeTextureCard({ id, texture, title, lines, angle }) {
  const button = document.createElement("button");
  const canvas = document.createElement("canvas");
  const strong = document.createElement("strong");
  button.type = "button";
  button.className = "texture-card";
  button.dataset.id = String(id);
  button.dataset.angle = String(angle);
  canvas.width = SIZE;
  canvas.height = SIZE;
  strong.textContent = title;
  button.append(canvas, strong);
  lines.forEach((line) => {
    const span = document.createElement("span");
    span.textContent = line;
    button.append(span);
  });
  drawCompass(texture, canvas);
  return button;
}

function renderGallery() {
  if (!state.ready) return;
  const fragment = document.createDocumentFragment();
  elements.gallery.replaceChildren();

  if (state.mode === GenerationMode.PROCEDURAL) {
    elements.galleryTitle.textContent = "All Unique Procedural Textures";
    elements.galleryCount.textContent = `${state.proceduralDatabase.records.length} calculated textures`;
    state.proceduralDatabase.records.forEach((record) => {
      fragment.append(makeTextureCard({
        id: record.id,
        texture: record.texture,
        title: `Texture #${String(record.id).padStart(2, "0")}`,
        angle: record.representativeAngle,
        lines: [
          `Representative ${formatAngle(record.representativeAngle, 3)}`,
          formatIntervals(record.intervals),
          `Width ${record.intervals.map((item) => formatAngle(intervalWidth(item), 3)).join("; ")}`
        ]
      }));
    });
  } else {
    elements.galleryTitle.textContent = "All Pre-rendered Frames";
    elements.galleryCount.textContent = `${FRAME_COUNT} immutable frames`;
    state.frames.forEach((frame) => {
      const range = getPreRenderedAngleRange(frame);
      fragment.append(makeTextureCard({
        id: frame.id,
        texture: frame.texture,
        title: `Frame ${String(frame.id).padStart(2, "0")}`,
        angle: frame.centralAngle,
        lines: [
          `Central ${formatAngle(frame.centralAngle, 2)}`,
          `Start ${formatAngle(range.start, 3)}`,
          `End ${formatAngle(range.end, 3)}`
        ]
      }));
    });
  }
  elements.gallery.append(fragment);
  updateSelectedGalleryItem();
}

function drawEditor() {
  drawCompass(state.editorTexture, elements.editorCanvas);
}

function editorPoint(event) {
  const rect = elements.editorCanvas.getBoundingClientRect();
  const x = Math.max(0, Math.min(SIZE - 1, Math.floor((event.clientX - rect.left) / rect.width * SIZE)));
  const y = Math.max(0, Math.min(SIZE - 1, Math.floor((event.clientY - rect.top) / rect.height * SIZE)));
  return { x, y };
}

function paintEditor(event) {
  const { x, y } = editorPoint(event);
  const colors = { red: RED, grey: GREY, erase: TRANSPARENT, transparent: TRANSPARENT };
  state.editorTexture[pixelIndex(x, y)] = colors[state.editorTool];
  drawEditor();
}

function readCanvasTexture(canvas) {
  const data = canvas.getContext("2d").getImageData(0, 0, SIZE, SIZE).data;
  const texture = new Uint32Array(PIXEL_COUNT);
  for (let index = 0; index < PIXEL_COUNT; index += 1) {
    const offset = index * 4;
    texture[index] = packColor(data[offset], data[offset + 1], data[offset + 2], data[offset + 3]);
  }
  return texture;
}

function importImage(image, convert) {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext("2d", { alpha: true });
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, SIZE, SIZE);
  context.drawImage(image, 0, 0, convert ? SIZE : image.naturalWidth, convert ? SIZE : image.naturalHeight);
  state.editorTexture = readCanvasTexture(canvas);
  drawEditor();
  elements.uploadMessage.textContent = convert
    ? `Converted ${image.naturalWidth} × ${image.naturalHeight} to 16 × 16 with nearest-neighbor sampling.`
    : "Loaded an exact 16 × 16 PNG.";
  elements.convertButton.hidden = true;
}

function loadPNG(file) {
  if (!file || (file.type && file.type !== "image/png")) {
    elements.uploadMessage.textContent = "Please choose a PNG file.";
    return;
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    URL.revokeObjectURL(url);
    if (image.naturalWidth === SIZE && image.naturalHeight === SIZE) {
      state.pendingImage = null;
      importImage(image, false);
    } else {
      state.pendingImage = image;
      elements.uploadMessage.textContent = `This PNG is ${image.naturalWidth} × ${image.naturalHeight}, not 16 × 16. Convert only if it represents a pixel-art compass.`;
      elements.convertButton.hidden = false;
    }
  };
  image.onerror = () => {
    URL.revokeObjectURL(url);
    elements.uploadMessage.textContent = "The PNG could not be read.";
  };
  image.src = url;
}

function downloadPNG() {
  const link = document.createElement("a");
  const suffix = state.mode === GenerationMode.PROCEDURAL
    ? `procedural-${normalizeAngle(state.requestedAngle).toFixed(2)}`
    : `frame-${String(getPreRenderedFrameIndex(state.requestedAngle)).padStart(2, "0")}`;
  link.href = elements.compassCanvas.toDataURL("image/png");
  link.download = `compass-${suffix}.png`;
  document.body.append(link);
  link.click();
  link.remove();
}

function renderClosestTable(rows, mode) {
  const table = document.createElement("table");
  const head = document.createElement("thead");
  const body = document.createElement("tbody");
  head.innerHTML = `<tr><th>${mode === GenerationMode.PROCEDURAL ? "Texture" : "Frame"}</th><th>Representative angle</th><th>Pixel difference</th></tr>`;
  rows.forEach((item) => {
    const target = mode === GenerationMode.PROCEDURAL ? item.record : item.frame;
    const angle = mode === GenerationMode.PROCEDURAL ? target.representativeAngle : target.centralAngle;
    const row = document.createElement("tr");
    row.innerHTML = `<td>#${target.id}</td><td>${formatAngle(angle, 3)}</td><td>${item.distance}</td>`;
    body.append(row);
  });
  table.append(head, body);
  return table;
}

function showMatchResults() {
  elements.matchResults.replaceChildren();
  const title = document.createElement("h3");
  const summary = document.createElement("dl");
  const closestTitle = document.createElement("h3");
  closestTitle.textContent = "5 closest matches";

  const addPair = (label, value, className = "") => {
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = label;
    description.textContent = value;
    if (className) description.className = className;
    summary.append(term, description);
  };

  if (state.mode === GenerationMode.PROCEDURAL) {
    const result = findProceduralMatch(state.editorTexture);
    title.textContent = "Procedural texture match";
    addPair("Exact match", result.exact ? "YES" : "NO", result.exact ? "match-yes" : "match-no");
    if (result.exact) {
      addPair("Texture", `#${result.exact.id}`);
      addPair("Possible angle range", formatIntervals(result.exact.intervals));
      addPair("Pixel difference", "0");
    } else {
      addPair("Best pixel difference", String(result.closest[0].distance));
    }
    elements.matchResults.append(title, summary, closestTitle, renderClosestTable(result.closest, state.mode));
  } else {
    const result = findPreRenderedMatch(state.editorTexture);
    title.textContent = "Pre-rendered frame match";
    addPair("Exact match", result.exact.length ? "YES" : "NO", result.exact.length ? "match-yes" : "match-no");
    if (result.exact.length) {
      const frame = result.exact[0];
      addPair("Frame", result.exact.map((item) => `#${item.id}`).join(", "));
      addPair("Central angle", result.exact.map((item) => formatAngle(item.centralAngle, 3)).join(", "));
      addPair("Valid angle range", result.exact.map((item) => formatInterval(getPreRenderedAngleRange(item))).join("; "));
      addPair("Pixel difference", "0");
      if (result.exact.length > 1) addPair("Note", "More than one indexed frame has identical pixels.");
    } else {
      addPair("Best pixel difference", String(result.closest[0].distance));
    }
    elements.matchResults.append(title, summary, closestTitle, renderClosestTable(result.closest, state.mode));
  }
}

function createCoordinateOverlay() {
  const fragment = document.createDocumentFragment();
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const label = document.createElement("span");
      label.textContent = `${x},${y}`;
      fragment.append(label);
    }
  }
  elements.coordinateOverlay.append(fragment);
}

function parseInitialState() {
  const params = new URLSearchParams(window.location.search);
  const angle = Number(params.get("angle"));
  const mode = params.get("mode");
  if (params.has("angle") && Number.isFinite(angle)) state.requestedAngle = angle;
  if (Object.values(GenerationMode).includes(mode)) state.mode = mode;
}

function cacheElements() {
  const ids = [
    "startup-status", "mode-badge", "angle-input", "angle-slider", "compass-canvas",
    "canvas-shell", "coordinate-overlay", "download-button", "render-info", "compare-toggle",
    "comparison", "compare-procedural", "compare-frame", "compare-procedural-info",
    "compare-frame-info", "editor-canvas", "load-button", "file-input", "convert-button",
    "clear-button", "find-button", "upload-message", "copy-current-button", "match-results",
    "gallery-title", "gallery-count", "gallery", "show-grid", "show-coordinates", "show-points",
    "points-output"
  ];
  ids.forEach((id) => {
    const key = id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    elements[key] = document.getElementById(id);
  });
}

function bindEvents() {
  document.querySelectorAll('input[name="mode"]').forEach((radio) => {
    radio.addEventListener("change", () => setGenerationMode(radio.value));
  });
  elements.angleInput.addEventListener("input", () => {
    const value = Number(elements.angleInput.value);
    if (Number.isFinite(value) && elements.angleInput.value.trim() !== "") setAngle(value);
  });
  elements.angleSlider.addEventListener("input", () => setAngle(Number(elements.angleSlider.value)));
  document.querySelectorAll("[data-delta]").forEach((button) => {
    button.addEventListener("click", () => setAngle(state.requestedAngle + Number(button.dataset.delta)));
  });
  elements.downloadButton.addEventListener("click", downloadPNG);
  elements.compareToggle.addEventListener("click", () => {
    const willHide = !elements.comparison.hidden;
    elements.comparison.hidden = willHide;
    elements.compareToggle.textContent = willHide ? "Show comparison" : "Hide comparison";
    elements.compareToggle.setAttribute("aria-expanded", String(!willHide));
  });
  elements.gallery.addEventListener("click", (event) => {
    const card = event.target.closest(".texture-card");
    if (!card) return;
    setAngle(Number(card.dataset.angle));
    document.querySelector("#angle-title").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  document.querySelectorAll(".tool-button").forEach((button) => {
    button.addEventListener("click", () => {
      state.editorTool = button.dataset.tool;
      document.querySelectorAll(".tool-button").forEach((item) => item.classList.toggle("selected", item === button));
    });
  });
  elements.editorCanvas.addEventListener("pointerdown", (event) => {
    state.drawing = true;
    elements.editorCanvas.setPointerCapture(event.pointerId);
    paintEditor(event);
  });
  elements.editorCanvas.addEventListener("pointermove", (event) => {
    if (state.drawing) paintEditor(event);
  });
  elements.editorCanvas.addEventListener("pointerup", () => { state.drawing = false; });
  elements.editorCanvas.addEventListener("pointercancel", () => { state.drawing = false; });
  elements.loadButton.addEventListener("click", () => elements.fileInput.click());
  elements.fileInput.addEventListener("change", () => {
    loadPNG(elements.fileInput.files[0]);
    elements.fileInput.value = "";
  });
  elements.convertButton.addEventListener("click", () => {
    if (state.pendingImage) importImage(state.pendingImage, true);
  });
  elements.clearButton.addEventListener("click", () => {
    state.editorTexture.fill(TRANSPARENT);
    drawEditor();
    elements.uploadMessage.textContent = "Editor cleared.";
  });
  elements.copyCurrentButton.addEventListener("click", () => {
    state.editorTexture = new Uint32Array(state.currentTexture);
    drawEditor();
    elements.uploadMessage.textContent = "Copied the current 16 × 16 compass into the editor.";
  });
  elements.findButton.addEventListener("click", showMatchResults);
  [elements.showGrid, elements.showCoordinates, elements.showPoints].forEach((checkbox) => {
    checkbox.addEventListener("change", () => updateDebug(generateProceduralCompass(state.requestedAngle)));
  });
}

function validateCore() {
  const checks = [];
  const expect = (name, condition) => checks.push({ name, pass: Boolean(condition) });
  expect("104 unique procedural textures from the literal rasterizer", state.proceduralDatabase.records.length === 104);
  expect("32 pre-rendered frames", state.frames.length === 32);
  expect("negative angle normalization", normalizeAngle(-90) === 270);
  expect("large angle normalization", normalizeAngle(450) === 90);
  expect("360 degree normalization", normalizeAngle(360) === 0);
  expect("decimal preservation", Math.abs(normalizeAngle(127.36) - 127.36) < Number.EPSILON * 128);
  expect("Math.trunc positive", Math.trunc(8.9) === 8);
  expect("Math.trunc negative", Math.trunc(-8.9) === -8);
  [0, 90, 180, 270, 359.99, 360, -90, 450, 127.36].forEach((angle) => {
    const texture = generateProceduralCompass(angle).texture;
    expect(`valid texture at ${angle}`, texture.length === PIXEL_COUNT);
  });
  expect("frame boundary lower", getPreRenderedFrameIndex(5.6249) === 0);
  expect("frame boundary upper", getPreRenderedFrameIndex(5.625) === 1);
  return checks;
}

function initialize() {
  cacheElements();
  parseInitialState();
  createCoordinateOverlay();
  bindEvents();

  requestAnimationFrame(() => {
    const started = performance.now();
    try {
      state.proceduralDatabase = buildProceduralTextureDatabase();
      state.frames = buildPreRenderedFrames();
      state.ready = true;
      const checks = validateCore();
      const failed = checks.filter((check) => !check.pass);
      window.CompassApp.validation = checks;
      if (failed.length) throw new Error(failed.map((item) => item.name).join(", "));

      state.editorTexture = new Uint32Array(generateProceduralCompass(state.requestedAngle).texture);
      drawEditor();
      renderGallery();
      setGenerationMode(state.mode, { updateUrl: false });
      const elapsed = performance.now() - started;
      elements.startupStatus.textContent = `Ready — ${state.proceduralDatabase.records.length} unique procedural textures calculated and ${state.frames.length} pre-rendered frames prepared in ${elapsed.toFixed(0)} ms.`;
      window.CompassApp.ready = true;
    } catch (error) {
      elements.startupStatus.classList.add("error");
      elements.startupStatus.textContent = `Initialization failed: ${error.message}`;
      console.error(error);
    }
  });
}

window.CompassApp = {
  GenerationMode,
  normalizeAngle,
  generateProceduralCompass,
  buildProceduralTextureDatabase,
  textureSignature,
  compareTextures,
  findProceduralMatch,
  buildPreRenderedFrames,
  getPreRenderedFrameIndex,
  getPreRenderedFrame,
  getPreRenderedAngleRange,
  findPreRenderedMatch,
  drawCompass,
  loadPNG,
  downloadPNG,
  setGenerationMode,
  updateURL,
  updateUI,
  state,
  ready: false,
  validation: []
};

initialize();
