"use strict";

const courseById = new Map(cursos.map(course => [course.id, course]));
const degreeCourses = cursos.filter(course => course.cycle > 0);
const targets = { courses: 68, mandatory: 190, elective: 15 };
const editors = ["pendiente", "curso", "aprobado", "reprobado"];
const labels = {
  pendiente: "Pendiente", curso: "En curso", aprobado: "Aprobado",
  reprobado: "Reprobado", disponible: "Disponible", bloqueado: "Bloqueado"
};
const storageKey = "ruta-industrial:INDS26P3A:" + location.pathname.replace(/index\.html$/, "");
const outgoing = new Map(cursos.map(course => [course.id, []]));
const incoming = new Map(cursos.map(course => [course.id, []]));
const cards = new Map();
const rows = [];
const edges = [];
const wireLayers = [];
const wirePriority = { waiting: 0, course: 1, ready: 2, crossed: 3 };
const number = new Intl.NumberFormat("es-PE");
const svgNamespace = "http://www.w3.org/2000/svg";
const initialCameraZoom = 1.1;
const byId = id => document.getElementById(id);

let stored = {};
let automatic = new Set();
let paused = new Set();
let allApproved = false;
let focusRoute = false;
let canSave = true;
let focusedId = null;
let noticeTimeout;
let zoom = 1;
let zoomChoice = "auto";
let cameraTool = null;
let cameraZoom = initialCameraZoom;
let gesture = null;
let suppressClick = false;
const toolbar = byId("toolbar");
const viewport = byId("viewport");
const board = byId("board");
const size = byId("size");
const wires = byId("wires");
const detailDialog = byId("course-detail");

function loadProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
    stored = {};
    for (const { id } of cursos) {
      const status = saved?.[id] === "convalidado" ? "aprobado" : saved?.[id];
      if (editors.includes(status)) stored[id] = status;
    }
    const route = saved?.$route;
    automatic = savedCourses(route?.automatic);
    paused = savedCourses(route?.paused);
    canSave = true;
  } catch {
    canSave = false;
  }
}

function savedCourses(values) {
  return new Set(Array.isArray(values) ? values.filter(id => courseById.has(id)) : []);
}

function baseState(id) {
  return stored[id] ?? courseById.get(id).status;
}

function stateOf(id) {
  if (allApproved) return "aprobado";
  const state = baseState(id);
  if (state === "pendiente" && automatic.has(id) && missingFor(courseById.get(id)).length === 0) return "curso";
  return state;
}

function isComplete(id) {
  return allApproved || baseState(id) === "aprobado";
}

function missingFor(course) {
  return course.requires.filter(id => !isComplete(id));
}

function displayState(course, missing = missingFor(course)) {
  const state = stateOf(course.id);
  return state === "pendiente" ? (missing.length ? "bloqueado" : "disponible") : state;
}

function cycleLabel(cycle) {
  return cycle === 0 ? "Nivelación" : `Ciclo ${cycle}`;
}

function courseType(course) {
  if (course.cycle === 0) return "Nivelación";
  return course.elective ? "Electivo" : "Obligatorio";
}

function svgElement(tag, attributes = {}) {
  const result = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) result.setAttribute(name, value);
  return result;
}

function createCard(course) {
  const card = document.createElement("article");
  card.className = "card";
  card.style.left = `${grafo.lefts[course.id]}px`;
  const type = courseType(course);
  card.innerHTML = `
    <button type="button" class="course-view" data-focus-course="${course.id}">
      <span class="course-meta">
        <span class="course-type">${course.elective ? type : `${number.format(course.credits)} créd.`}</span>
        <span class="course-kind" hidden></span>
      </span>
      <span class="course-title">${course.name}</span>
    </button>
    <label class="editor">
      <span class="sr-only">Estado de ${course.name}</span>
      <select data-state-course="${course.id}">
        ${editors.map(state => `<option value="${state}">${labels[state]}</option>`).join("")}
      </select>
    </label>`;
  cards.set(course.id, {
    element: card,
    titleButton: card.querySelector(".course-view"),
    badge: card.querySelector(".course-kind"),
    select: card.querySelector("select"),
    info: `${course.id} · ${type} · ${number.format(course.credits)} créditos · ${number.format(course.hours)} h/sem.`
  });
  return card;
}

function createRows() {
  const container = byId("ranks");
  const cyclePicker = byId("cycle-picker");
  for (const [cycle, ids] of grafo.ranks.entries()) {
    const row = document.createElement("section");
    row.className = "rank";
    row.id = `ciclo-${cycle}`;
    row.dataset.level = String(cycle === 0);
    row.style.top = `${grafo.rankTop + cycle * grafo.rankStep}px`;
    row.style.height = `${grafo.cardHeight}px`;
    row.setAttribute("aria-labelledby", `etiqueta-${cycle}`);
    row.innerHTML = `
      <h2 class="rank-heading" id="etiqueta-${cycle}">
        ${cycle > 0 ? '<span class="rank-label">Ciclo</span>' : ""}
        <span class="rank-number">${cycle === 0 ? "Nivelación" : String(cycle).padStart(2, "0")}</span>
        <small>${ids.length} cursos</small>
      </h2>`;
    row.append(...ids.map(id => createCard(courseById.get(id))));
    container.append(row);
    cyclePicker.add(new Option(cycleLabel(cycle), String(cycle)));
    rows.push(row);
  }
}

function createWires() {
  wires.setAttribute("width", grafo.width);
  wires.setAttribute("height", grafo.height);
  wires.setAttribute("viewBox", `0 0 ${grafo.width} ${grafo.height}`);
  const defs = svgElement("defs");
  const marker = svgElement("marker", {
    id: "arrow-ready", viewBox: "0 0 10 10", refX: 9, refY: 5,
    markerWidth: 9, markerHeight: 9, markerUnits: "userSpaceOnUse", orient: "auto"
  });
  marker.append(svgElement("path", {
    d: "M2 1.6L8 5L2 8.4", fill: "none", stroke: "currentColor",
    "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round"
  }));
  defs.append(marker);
  wires.append(defs);
  for (let i = 0; i < 5; i++) {
    const layer = svgElement("g");
    wireLayers.push(layer);
    wires.append(layer);
  }

  for (const [index, [from, to, path]] of grafo.edges.entries()) {
    const element = svgElement("g", {class: "wire", "data-from": from, "data-to": to});
    const line = svgElement("path", {class: "wire-line", d: path});
    const tracer = svgElement("path", {class: "wire-motion", d: "M-3 -3L2 0L-3 3"});
    tracer.append(svgElement("animateMotion", {
      path, rotate: "auto", begin: `${(index % 7) * -0.57}s`,
      dur: `${3.4 + index % 3 * .45}s`, repeatCount: "indefinite"
    }));
    const cross = svgElement("g", {class: "wire-cross"});
    cross.append(
      svgElement("path", {class: "cross-halo", d: "M-5 -5L5 5M5 -5L-5 5"}),
      svgElement("path", {class: "cross-stroke", d: "M-5 -5L5 5M5 -5L-5 5", pathLength: 1})
    );
    element.append(line, tracer, cross);
    wireLayers[0].append(element);
    const middle = line.getPointAtLength(line.getTotalLength() * (.41 + (index % 4) * .06));
    cross.setAttribute("transform", `translate(${middle.x} ${middle.y})`);

    const edge = { from, to, element, line };
    edges.push(edge);
    outgoing.get(from).push(edge);
    incoming.get(to).push(edge);
  }
}

// Walk forward and backward independently. Other branches stay visible in the background.
function branchOf(root) {
  const nodes = new Set();
  const connections = new Set();
  if (!root) return { nodes, connections };
  for (const [links, next] of [[outgoing, "to"], [incoming, "from"]]) {
    const stack = [root];
    const seen = new Set();
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      nodes.add(id);
      for (const edge of links.get(id)) {
        connections.add(edge);
        stack.push(edge[next]);
      }
    }
  }
  return { nodes, connections };
}

function downstreamOf(roots) {
  const descendants = new Set();
  const seen = new Set();
  const stack = [...roots];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const edge of outgoing.get(id)) {
      descendants.add(edge.to);
      stack.push(edge.to);
    }
  }
  return descendants;
}

function renderGraph(fresh = new Set()) {
  const focusActive = focusRoute && Boolean(focusedId) && !allApproved;
  const { nodes, connections } = branchOf(focusActive ? focusedId : null);
  const failedRoots = allApproved ? [] : cursos.filter(course => baseState(course.id) === "reprobado").map(course => course.id);
  const failed = downstreamOf(failedRoots);
  const dimmed = allApproved ? new Set() : downstreamOf([...paused, ...failedRoots]);
  for (const course of cursos) {
    const id = course.id;
    const { element, titleButton, badge, select, info } = cards.get(id);
    const state = stateOf(id);
    const missing = missingFor(course);
    element.dataset.state = displayState(course, missing);
    element.dataset.selected = String(focusedId === id);
    element.dataset.focus = focusActive ? String(nodes.has(id)) : "";
    element.dataset.faded = String(dimmed.has(id));
    element.dataset.automatic = String(!allApproved && automatic.has(id) && state === "curso");
    element.dataset.fresh = String(fresh.has(id));
    if (select.value !== state) select.value = state;
    select.disabled = allApproved;
    titleButton.setAttribute("aria-pressed", String(focusedId === id));
    const requires = missing.map(prerequisite => courseById.get(prerequisite).name);
    const requirement = requires.length ? `Falta completar: ${requires.join(", ")}.` : "";
    titleButton.title = `${course.name}\n${info}${requirement ? `\n${requirement}` : ""}`;
    const suggested = element.dataset.automatic === "true";
    badge.hidden = state !== "pendiente" && !suggested;
    badge.classList.toggle("ready", missing.length === 0 && !suggested);
    badge.textContent = suggested ? "Siguiente" : missing.length === 0
      ? "Disponible"
      : missing.length === 1 ? "Falta 1" : `Faltan ${missing.length}`;
  }

  for (const edge of edges) {
    const { from, to, element, line } = edge;
    const source = stateOf(from);
    const crossed = source === "reprobado" || failed.has(from);
    const state = crossed ? "crossed" : dimmed.has(from) ? "waiting"
      : source === "aprobado" ? "ready" : source === "curso" ? "course" : "waiting";
    const isFocused = focusActive && connections.has(edge);
    element.dataset.state = state;
    element.dataset.focus = focusActive ? String(isFocused) : "";
    element.dataset.animate = String(state === "ready" && (!focusActive || isFocused));
    element.dataset.fresh = String(fresh.has(to));
    if (state === "ready") line.setAttribute("marker-end", "url(#arrow-ready)");
    else line.removeAttribute("marker-end");
    // Stronger lines paint last so arrows remain visible where routes cross.
    const layer = wireLayers[isFocused ? 4 : wirePriority[state]];
    if (element.parentElement !== layer) layer.append(element);
  }
  byId("selection").hidden = !focusedId;
  byId("map-count").hidden = Boolean(focusedId);
  if (focusedId) {
    const name = courseById.get(focusedId).name;
    byId("selection-name").textContent = focusActive ? `Ruta de ${name}` : name;
  }
  updateResetButton();
}

function updateResetButton() {
  const progressChanged = automatic.size > 0 || paused.size > 0 ||
    Object.entries(stored).some(([id, state]) => state !== courseById.get(id).status);
  const viewChanged = allApproved || focusRoute || zoomChoice !== "auto" ||
    Boolean(cameraTool) || cameraZoom !== initialCameraZoom;
  byId("reset").hidden = !progressChanged && !viewChanged;
}

function resetPlan() {
  try {
    localStorage.removeItem(storageKey);
    canSave = true;
  } catch {
    canSave = false;
  }
  stored = {};
  automatic.clear();
  paused.clear();
  allApproved = false;
  focusRoute = false;
  focusedId = null;
  cameraTool = null;
  cameraZoom = initialCameraZoom;
  zoomChoice = "auto";
  gesture = null;
  suppressClick = false;
  byId("preview-complete").checked = false;
  byId("focus-route").checked = false;
  viewport.dataset.dragging = "false";
  updateCameraControls();
  resizeViewport();
  viewport.scrollTop = 0;
  renderGraph();
  updateProgress();
  byId("cycle-picker").focus({ preventScroll: true });
  byId("malla").scrollIntoView({ block: "start" });
  notify(canSave ? "Avance y vista restablecidos." : "Avance y vista restablecidos para esta sesión.");
}

function updateProgress() {
  let courses = 0;
  let mandatory = 0;
  let elective = 0;
  for (const course of degreeCourses) {
    if (!isComplete(course.id)) continue;
    // A lecture and its lab can carry fractional credits.
    const hundredths = Math.round(course.credits * 100);
    if (course.elective) {
      elective += hundredths;
    } else {
      courses++;
      mandatory += hundredths;
    }
  }

  const completed = { courses, mandatory: mandatory / 100, elective: elective / 100 };
  for (const [group, required] of Object.entries(targets)) {
    const count = completed[group];
    byId(`${group}-required`).textContent = number.format(required);
    byId(`${group}-completed`).textContent = number.format(count);
    byId(`${group}-pending`).textContent = number.format(Math.max(0, Math.round((required - count) * 100) / 100));
    const bar = byId(`${group}-progress`);
    bar.max = required;
    bar.value = Math.min(count, required);
    bar.setAttribute("aria-valuetext", `${number.format(count)} de ${number.format(required)} completados`);
  }
  byId("storage-note").textContent = allApproved ? "Vista previa de todos los cursos aprobados." : canSave
    ? "El avance se guarda en este navegador."
    : "El avance se conserva con la página abierta.";
}

function updateCourseList(listId, emptyId, ids, getStatus) {
  const list = byId(listId);
  list.hidden = ids.length === 0;
  byId(emptyId).hidden = !list.hidden;
  list.replaceChildren(...ids.map(id => {
    const course = courseById.get(id);
    const item = document.createElement("li");
    const name = document.createElement("span");
    const state = document.createElement("small");
    name.textContent = course.name;
    state.textContent = `${cycleLabel(course.cycle)} · ${labels[getStatus(course)]}`;
    item.dataset.complete = String(isComplete(id));
    item.append(name, state);
    return item;
  }));
}

function updateCourseDetail() {
  const course = courseById.get(focusedId);
  if (!course) return;
  byId("detail-context").textContent = course.cycle === 0
    ? "Nivelación"
    : `${cycleLabel(course.cycle)} · ${courseType(course)}`;
  byId("detail-title").textContent = course.name;
  byId("detail-code").textContent = course.id;
  byId("detail-hours").textContent = number.format(course.hours);
  byId("detail-credits").textContent = number.format(course.credits);
  const status = displayState(course);
  byId("detail-status").textContent = labels[status] + (!allApproved && status === "curso" && automatic.has(course.id) ? " (automático)" : "");
  updateCourseList("detail-requires", "detail-no-requires", course.requires, prerequisite => stateOf(prerequisite.id));
  updateCourseList("detail-next", "detail-no-next", outgoing.get(course.id).map(edge => edge.to), displayState);
}

function notify(message) {
  const notice = byId("notice");
  clearTimeout(noticeTimeout);
  notice.textContent = message;
  noticeTimeout = setTimeout(() => { notice.textContent = ""; }, 5200);
}

function saveStatus(id, state) {
  if (allApproved || !editors.includes(state)) return;
  if (canSave) loadProgress();

  const previous = baseState(id);
  automatic.delete(id);
  if (state === courseById.get(id).status) delete stored[id];
  else stored[id] = state;
  if (previous === "aprobado" && state === "pendiente") paused.add(id);
  else if (state !== "pendiente") paused.delete(id);

  const blocked = downstreamOf([...paused, ...cursos.filter(course => baseState(course.id) === "reprobado").map(course => course.id)]);
  for (const target of automatic) {
    if (blocked.has(target) || missingFor(courseById.get(target)).length) automatic.delete(target);
  }
  const fresh = new Set();
  if (state === "aprobado" && previous !== "aprobado") {
    for (const { to } of outgoing.get(id)) {
      if (stateOf(to) !== "pendiente" || blocked.has(to) || missingFor(courseById.get(to)).length) continue;
      automatic.add(to);
      fresh.add(to);
    }
  }

  try {
    const route = { automatic: [...automatic], paused: [...paused] };
    localStorage.setItem(storageKey, JSON.stringify({ ...stored, $route: route }));
    canSave = true;
  } catch {
    canSave = false;
  }

  if (focusRoute) focusedId = id;
  renderGraph(fresh);
  updateProgress();
  if (fresh.size) {
    const names = [...fresh].map(target => courseById.get(target).name);
    const format = new Intl.ListFormat("es", { type: "conjunction" });
    notify(`En curso: ${format.format(names)}.`);
  } else if (!canSave) {
    notify("El cambio se conserva con la página abierta.");
  } else {
    notify("");
  }
}

function fitZoom() {
  return Math.min(1, viewport.clientWidth / grafo.width);
}

function updatePanHint() {
  const hint = byId("pan-hint");
  hint.hidden = !cameraTool && size.offsetWidth <= viewport.clientWidth + 1;
  hint.textContent = cameraTool === "hand" ? "Arrastra para mover la cámara."
    : cameraTool === "lens" ? "Pulsa el fondo para acercarte a ese punto."
      : "Desliza de lado ↔";
}

function applyScale(scale) {
  board.style.transform = `scale(${scale})`;
  board.dataset.compact = String(scale < .61);
  size.style.width = `${Math.floor(grafo.width * scale)}px`;
  size.style.height = `${Math.ceil(grafo.height * scale)}px`;
  updatePanHint();
}

function setZoom(next, keepCenter) {
  const width = viewport.clientWidth;
  if (!width) return;
  const anchorX = (viewport.scrollLeft + width / 2 - boardInset()) / zoom;
  const clip = viewport.getBoundingClientRect();
  const obscured = Math.max(0, toolbar.getBoundingClientRect().bottom - clip.top);
  const anchorY = obscured / zoom;
  zoom = Math.max(.16, Math.min(1.35, next));
  applyScale(zoom);
  byId("zoom-level").textContent = `${Math.round(zoom * 100)}%`;
  byId("smaller").disabled = zoom <= .16;
  byId("larger").disabled = zoom >= 1.35;
  if (keepCenter) {
    viewport.scrollLeft = Math.max(0, anchorX * zoom + boardInset() - width / 2);
    if (obscured) window.scrollBy({ top: anchorY * zoom - obscured, behavior: "instant" });
  } else {
    viewport.scrollLeft = 0;
  }
  updateResetButton();
}

function resizeViewport() {
  if (cameraTool) {
    updatePanHint();
    return;
  }
  if (zoomChoice === "manual") {
    updatePanHint();
    return;
  }
  const fit = fitZoom();
  setZoom(zoomChoice === "fit" ? fit : Math.max(.82, fit), false);
}

function boardInset() {
  return Math.max(0, (viewport.clientWidth - size.offsetWidth) / 2);
}

function updateCameraControls() {
  viewport.dataset.camera = cameraTool ?? "";
  byId("map-zoom").hidden = Boolean(cameraTool);
  byId("camera-zoom").hidden = !cameraTool;
  byId("exit-camera").hidden = !cameraTool;
  byId("lens").setAttribute("aria-pressed", String(cameraTool === "lens"));
  byId("hand").setAttribute("aria-pressed", String(cameraTool === "hand"));
  byId("camera-level").textContent = `${Math.round(cameraZoom * 100)}%`;
  byId("camera-smaller").disabled = cameraZoom <= .48;
  byId("camera-larger").disabled = cameraZoom >= 2.4;
  updatePanHint();
  updateResetButton();
}

function setCameraZoom(next, pointX = viewport.clientWidth / 2, pointY = viewport.clientHeight / 2) {
  const x = (viewport.scrollLeft + pointX - boardInset()) / cameraZoom;
  const y = (viewport.scrollTop + pointY) / cameraZoom;
  cameraZoom = Math.max(.48, Math.min(2.4, next));
  applyScale(cameraZoom);
  viewport.scrollLeft = x * cameraZoom + boardInset() - pointX;
  viewport.scrollTop = y * cameraZoom - pointY;
  updateCameraControls();
}

function openCamera(tool) {
  if (cameraTool) {
    cameraTool = tool;
    updateCameraControls();
    return;
  }
  const rect = viewport.getBoundingClientRect();
  const currentTop = Math.max(0, toolbar.getBoundingClientRect().bottom - rect.top);
  const worldX = (viewport.scrollLeft + viewport.clientWidth / 2 - boardInset()) / zoom;
  const worldY = currentTop / zoom;
  const documentTop = rect.top + window.scrollY;
  cameraTool = tool;
  updateCameraControls();
  applyScale(cameraZoom);
  viewport.scrollLeft = worldX * cameraZoom + boardInset() - viewport.clientWidth / 2;
  viewport.scrollTop = worldY * cameraZoom;
  if (currentTop > 2) window.scrollTo({ top: documentTop - toolbar.offsetHeight, behavior: "instant" });
}

function closeCamera() {
  if (!cameraTool) return;
  const worldX = (viewport.scrollLeft + viewport.clientWidth / 2 - boardInset()) / cameraZoom;
  const worldY = viewport.scrollTop / cameraZoom;
  cameraTool = null;
  gesture = null;
  suppressClick = false;
  viewport.dataset.dragging = "false";
  updateCameraControls();
  if (zoomChoice !== "manual") zoom = zoomChoice === "fit" ? Math.max(.16, fitZoom()) : Math.max(.82, fitZoom());
  applyScale(zoom);
  viewport.scrollLeft = worldX * zoom + boardInset() - viewport.clientWidth / 2;
  viewport.scrollTop = 0;
  if (worldY > 2) {
    const top = viewport.getBoundingClientRect().top + window.scrollY + worldY * zoom - toolbar.offsetHeight;
    window.scrollTo({ top, behavior: "instant" });
  }
  // Update the map's labels after a resize in camera mode.
  byId("zoom-level").textContent = `${Math.round(zoom * 100)}%`;
  byId("smaller").disabled = zoom <= .16;
  byId("larger").disabled = zoom >= 1.35;
  byId("lens").focus({ preventScroll: true });
}

board.style.width = `${grafo.width}px`;
board.style.height = `${grafo.height}px`;
board.style.setProperty("--card-width", `${grafo.cardWidth}px`);
board.style.setProperty("--card-height", `${grafo.cardHeight}px`);
loadProgress();
createWires();
createRows();
renderGraph();
updateProgress();
resizeViewport();

new ResizeObserver(resizeViewport).observe(viewport);
board.addEventListener("click", event => {
  const button = event.target.closest("[data-focus-course]");
  if (!button) return;
  const id = button.dataset.focusCourse;
  focusedId = focusedId === id ? null : id;
  renderGraph();
});
board.addEventListener("change", event => {
  if (event.target.matches("[data-state-course]")) saveStatus(event.target.dataset.stateCourse, event.target.value);
});
byId("clear").addEventListener("click", () => {
  const selected = cards.get(focusedId);
  focusedId = null;
  renderGraph();
  selected?.titleButton.focus({ preventScroll: true });
});
byId("detail-toggle").addEventListener("click", () => {
  if (!focusedId) return;
  updateCourseDetail();
  detailDialog.showModal();
});
byId("cycle-picker").addEventListener("change", event => {
  const cycle = Number(event.target.value);
  const section = rows[cycle];
  const scale = cameraTool ? cameraZoom : zoom;
  viewport.scrollLeft = Math.max(0, grafo.lefts[grafo.ranks[cycle][0]] * scale - 100);
  if (cameraTool) {
    viewport.scrollTop = Math.max(0, (grafo.rankTop + cycle * grafo.rankStep) * scale - 16);
  } else {
    const top = section.getBoundingClientRect().top + window.scrollY - toolbar.offsetHeight - 16;
    window.scrollTo({ top });
  }
  event.target.value = "";
});
for (const [key, step] of [["smaller", -.15], ["larger", .15]]) {
  byId(key).addEventListener("click", () => {
    zoomChoice = "manual";
    setZoom(zoom + step, true);
  });
}
byId("fit").addEventListener("click", () => {
  zoomChoice = "fit";
  setZoom(fitZoom(), true);
  viewport.scrollLeft = 0;
});
byId("lens").addEventListener("click", () => openCamera("lens"));
byId("hand").addEventListener("click", () => openCamera("hand"));
byId("exit-camera").addEventListener("click", closeCamera);
byId("camera-smaller").addEventListener("click", () => setCameraZoom(cameraZoom / 1.25));
byId("camera-larger").addEventListener("click", () => setCameraZoom(cameraZoom * 1.25));
byId("reset").addEventListener("click", resetPlan);
byId("preview-complete").addEventListener("change", event => {
  allApproved = event.target.checked;
  notify("");
  renderGraph();
  updateProgress();
});
byId("focus-route").addEventListener("change", event => {
  focusRoute = event.target.checked;
  renderGraph();
});
viewport.addEventListener("pointerdown", event => {
  suppressClick = false;
  if (cameraTool !== "hand" || !event.isPrimary || event.button !== 0 || event.target.closest("select")) return;
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, moved: false };
});
viewport.addEventListener("pointermove", event => {
  if (gesture?.id !== event.pointerId) return;
  const x = event.clientX - gesture.x;
  const y = event.clientY - gesture.y;
  if (!gesture.moved && Math.hypot(x, y) < 5) return;
  if (!gesture.moved) {
    viewport.setPointerCapture(event.pointerId);
    viewport.dataset.dragging = "true";
    gesture.moved = true;
  }
  viewport.scrollLeft = gesture.left - x;
  viewport.scrollTop = gesture.top - y;
});
function endGesture(event) {
  if (gesture?.id !== event.pointerId) return;
  suppressClick = gesture.moved;
  gesture = null;
  viewport.dataset.dragging = "false";
}
viewport.addEventListener("pointerup", endGesture);
viewport.addEventListener("pointercancel", endGesture);
viewport.addEventListener("lostpointercapture", endGesture);
viewport.addEventListener("click", event => {
  if (suppressClick && event.detail) {
    event.preventDefault();
    event.stopImmediatePropagation();
    suppressClick = false;
    return;
  }
  if (cameraTool === "lens" && !event.target.closest("button, select")) {
    const rect = viewport.getBoundingClientRect();
    setCameraZoom(cameraZoom * 1.25, event.clientX - rect.left, event.clientY - rect.top);
  }
}, true);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !detailDialog.open) closeCamera();
});
window.addEventListener("storage", event => {
  if (event.key === storageKey || event.key === null) {
    loadProgress();
    renderGraph();
    updateProgress();
    if (detailDialog.open) updateCourseDetail();
  }
});
