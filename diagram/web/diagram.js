let wasm = null;
let handle = 0n;
let sourceFiles = {};
let selected = "pending";
let view = "command";
let traces = {};
let commandSteps = [];
let readSteps = [];
let commandIndex = 0;
let readIndex = 0;
let timer = 0;

const labels = { pending: "pending", paid: "paid", shipped: "shipped" };
const titles = { pending: "Pending Order", paid: "Paid Order", shipped: "Shipped Order" };
const explanations = {
    pending: "A pending order can be cancelled.",
    paid: "A paid order can be cancelled despite its extra event.",
    shipped: "A shipped order is refused because it has already shipped."
};

const readExplanation = "The read model store keeps one row for each of the customer's orders.";

function allocate(size) {
    const pointer = wasm.blood_alloc(size, 16) >>> 0;
    if (pointer === 0) throw new Error("Allocation failed");
    return pointer;
}

function decode(output, length) {
    if (length < 0) throw new Error("Blood returned " + length);
    return new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, output, length));
}

function callWithInput(name) {
    const capacity = 65536;
    const output = allocate(capacity);
    const bytes = new TextEncoder().encode(selected);
    const size = Math.max(bytes.length, 1);
    const input = allocate(size);
    try {
        new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes);
        const length = wasm[name](handle, input, bytes.length, output, capacity);
        return JSON.parse(decode(output, length));
    } finally {
        wasm.blood_free(input, size);
        wasm.blood_free(output, capacity);
    }
}

function resetSession() {
    const capacity = 65536;
    const output = allocate(capacity);
    try {
        const length = wasm.diagram_reset(handle, output, capacity);
        return JSON.parse(decode(output, length));
    } finally {
        wasm.blood_free(output, capacity);
    }
}

function eventLabel(event) {
    if (!event) return "";
    if (event.type === "Cancelled") return "Cancelled";
    return event.type;
}

function eventList(events) {
    if (!events || events.length === 0) return "no events";
    return events.map(eventLabel).join(", ");
}

function summaryText(summary) {
    if (!summary) return "";
    const paid = summary.paid ? ", paid" : "";
    return summary.status + paid;
}

function setText(id, text) {
    document.getElementById(id).textContent = text;
}

function readCaptionFor(id) {
    return "The " + labels[id] + " order's events go through the projector into the read model store.";
}

function commandCaptionFor(id) {
    return "The cancel order command for the " + labels[id] + " order goes to the command handler.";
}

function updateCaption() {
    const reading = view === "read";
    setText("narration", reading ? readCaptionFor(selected) : commandCaptionFor(selected));
    setText("explain", reading ? readExplanation : explanations[selected]);
}

function renderStreamList(rootId, orders, highlightId) {
    const root = document.getElementById(rootId);
    root.replaceChildren();
    ["pending", "paid", "shipped"].forEach(function addLine(id) {
        const line = document.createElement("p");
        line.className = "order-line" + (id === highlightId ? " current" : "");
        const stream = orders[id];
        const mark = id === highlightId ? "Selected: " : "";
        line.textContent = mark + titles[id] + ", version " + stream.version + ": " + eventList(stream.events);
        root.appendChild(line);
    });
}

function renderSummaries(summaries, highlightId, shown) {
    const root = document.getElementById("detail-read-model");
    root.replaceChildren();
    ["pending", "paid", "shipped"].forEach(function addLine(id) {
        const line = document.createElement("p");
        line.className = "order-line" + (id === highlightId ? " current" : "");
        const summary = shown && id === highlightId ? shown : summaries[id];
        const mark = id === highlightId ? "Selected: " : "";
        line.textContent = mark + titles[id] + ": " + summaryText(summary);
        root.appendChild(line);
    });
}

function clearActive() {
    document.querySelectorAll(".active").forEach(removeActive);
    document.querySelectorAll(".active-tag").forEach(removeTag);
}

function removeActive(node) { node.classList.remove("active"); }
function removeTag(node) { node.remove(); }

function markActive(id) {
    const node = document.getElementById(id);
    if (!node) return;
    node.classList.add("active");
    const tag = document.createElement("span");
    tag.className = "active-tag";
    tag.textContent = "Active";
    node.appendChild(tag);
}

function clearArrows() {
    document.querySelectorAll(".arrow").forEach(hideArrow);
}

function hideArrow(path) {
    path.setAttribute("stroke-width", "2");
    path.classList.remove("active");
}

function markArrow(id) {
    const path = document.getElementById("arrow-" + id);
    if (!path) return;
    path.setAttribute("stroke-width", "5");
    path.classList.add("active");
}

function currentSteps() {
    return view === "command" ? commandSteps : readSteps;
}

function currentIndex() {
    return view === "command" ? commandIndex : readIndex;
}

function setIndex(value) {
    if (view === "command") commandIndex = value;
    else readIndex = value;
}

function showStep() {
    const steps = currentSteps();
    const index = currentIndex();
    if (!steps.length) return;
    const step = steps[index];
    clearActive();
    clearArrows();
    step.active.forEach(markActive);
    step.arrows.forEach(markArrow);
    setText("stepcount", "Step " + (index + 1) + " Of " + steps.length);
    if (step.note) setText("narration", step.note);
    else updateCaption();
    step.draw();
    drawArrows();
    showCode(step);
}

function beforeOrders(trace) {
    const orders = JSON.parse(JSON.stringify(trace.orders));
    orders[trace.orderId] = { version: trace.load.version, events: trace.load.events };
    return orders;
}

function buildCommandSteps(trace) {
    const before = beforeOrders(trace);
    const steps = [];
    steps.push({
        active: ["box-command", "box-arriving"],
        arrows: ["command"],
        code: { fn: "pub fn cancel_order", lines: ["pub fn cancel_order(command: orders.commands.CancelOrder) -> ()"] },
        draw: function drawArriving() {
            setText("detail-command", "CancelOrder for the " + labels[trace.orderId] + " order");
            setText("detail-arriving", "CancelOrder arrived");
            setText("detail-replay", "Waiting");
            setText("detail-decision", "Waiting");
            setText("detail-result", "Nothing yet");
            renderStreamList("detail-store", before, trace.orderId);
        }
    });
    steps.push({
        active: ["box-store", "box-arriving"],
        arrows: ["load"],
        code: { fn: "pub fn cancel_order", lines: ["let stream = orders.store.EventStore.load(command.order_id)?"] },
        draw: function drawLoad() {
            setText("detail-arriving", "Loaded version " + trace.load.version + ": " + eventList(trace.load.events));
            renderStreamList("detail-store", before, trace.orderId);
        }
    });
    trace.replay.forEach(function addReplay(item, index) {
        const arm = replayArm(item);
        steps.push({
            active: ["box-replay"],
            arrows: index === 0 ? ["toReplay"] : [],
            code: arm,
            draw: function drawReplay() {
                if (index === 0) setText("detail-replay", "Starts from Unknown");
                else setText("detail-replay", "Applied " + eventLabel(item.event) + ". Status: " + item.status);
                renderStreamList("detail-store", before, trace.orderId);
            }
        });
    });
    const allowed = trace.decision && trace.decision.allowed;
    steps.push({
        active: ["box-decision"],
        arrows: ["toDecision"],
        code: decisionCode(trace),
        draw: function drawDecision() {
            setText("detail-decision", allowed ? "Allowed" : "Refused: " + trace.decision.error);
            renderStreamList("detail-store", before, trace.orderId);
        }
    });
    if (allowed && trace.append.attempted && trace.append.ok) {
        steps.push({
            active: ["box-result", "box-store"],
            arrows: ["append"],
            code: { fn: "pub fn cancel_order", lines: ["orders.store.EventStore.append(command.order_id, stream.version, events)?"] },
            draw: function drawAppend() {
                setText("detail-result", "Cancelled event");
                renderStreamList("detail-store", trace.orders, trace.orderId);
            }
        });
    } else {
        const reason = trace.decision && trace.decision.error ? trace.decision.error : trace.outcome;
        steps.push({
            active: ["box-result"],
            arrows: [],
            code: decisionCode(trace),
            draw: function drawRefusal() {
                setText("detail-result", "Refused: " + reason + ". Nothing was appended.");
                renderStreamList("detail-store", trace.orders, trace.orderId);
            }
        });
    }
    return steps;
}

function replayArm(item) {
    if (!item.event) return { fn: "pub fn replay", lines: ["let order = Order { status: .Unknown }"] };
    if (item.event.type === "Placed") return { fn: "pub fn Order.apply", lines: [".Placed { .. } => { order.status = .Pending }"] };
    if (item.event.type === "Paid") return { fn: "pub fn Order.apply", lines: [".Paid => {}"] };
    if (item.event.type === "Shipped") return { fn: "pub fn Order.apply", lines: [".Shipped => { order.status = .Shipped }"] };
    return { fn: "pub fn Order.apply", lines: [".Cancelled { .. } => { order.status = .Cancelled }"] };
}

function decisionCode(trace) {
    const status = trace.replayStatus;
    if (trace.decision && trace.decision.allowed) {
        return { fn: "pub fn decide_cancel_order", lines: [".Pending => { [orders.events.OrderEvent.Cancelled { cancelled_at: now }] }"] };
    }
    if (trace.decision && trace.decision.error === "OrderAlreadyShipped") {
        return { fn: "pub fn decide_cancel_order", lines: [".Shipped => { fail .OrderAlreadyShipped }"] };
    }
    if (trace.decision && trace.decision.error === "OrderAlreadyCancelled") {
        return { fn: "pub fn decide_cancel_order", lines: [".Cancelled => { fail .OrderAlreadyCancelled }"] };
    }
    if (status === "Unknown") return { fn: "pub fn decide_cancel_order", lines: [".Unknown => { fail .OrderNotFound }"] };
    return { fn: "pub fn decide_cancel_order", lines: ["pub fn decide_cancel_order"] };
}

function buildReadSteps(projection) {
    const steps = [];
    projection.steps.forEach(function addProjection(item) {
        if (item.phase === "arrive") {
            steps.push({
                active: ["box-read-store", "box-arrive"],
                arrows: ["events"],
                code: { fn: "pub fn update_order_summary", lines: ["pub fn update_order_summary("] },
                draw: function drawArrive() {
                    setText("detail-arrive", "Event arrives: " + eventLabel(item.event));
                    setText("detail-updated", "Waiting");
                    setText("detail-saved", "Waiting");
                    renderStreamList("detail-read-store", projection.orders, projection.orderId);
                    renderSummaries(projection.summaries, projection.orderId, item.summary);
                }
            });
        } else if (item.phase === "updated") {
            steps.push({
                active: ["box-updated"],
                arrows: ["toUpdated"],
                code: summaryArm(item.event),
                draw: function drawUpdated() {
                    setText("detail-updated", "Summary updated: " + summaryText(item.summary));
                    renderStreamList("detail-read-store", projection.orders, projection.orderId);
                    renderSummaries(projection.summaries, projection.orderId, item.summary);
                }
            });
        } else {
            steps.push({
                active: ["box-saved", "box-read-model"],
                arrows: ["save"],
                code: { fn: "pub fn update_order_summary", lines: ["rows.insert(order_id.clone(), summary)"] },
                draw: function drawSaved() {
                    setText("detail-saved", "Row saved: " + summaryText(item.summary));
                    renderStreamList("detail-read-store", projection.orders, projection.orderId);
                    renderSummaries(projection.summaries, projection.orderId, item.summary);
                }
            });
        }
    });
    return steps;
}

function summaryArm(event) {
    if (event.type === "Placed") return { fn: "priv fn apply_event", lines: ["summary.status = .Pending"] };
    if (event.type === "Paid") return { fn: "priv fn apply_event", lines: ["summary.paid = true"] };
    if (event.type === "Shipped") return { fn: "priv fn apply_event", lines: ["summary.status = .Shipped"] };
    return { fn: "priv fn apply_event", lines: ["summary.status = .Cancelled"] };
}

const sourceFunctionFiles = {
    "pub fn cancel_order": "command_handlers/cancel_order.blood",
    "pub fn decide_cancel_order": "command_handlers/cancel_order.blood",
    "pub fn replay": "aggregate/order.blood",
    "pub fn Order.apply": "aggregate/order.blood",
    "pub fn update_order_summary": "projections/order_summary.blood",
    "priv fn apply_event": "projections/order_summary.blood"
};

const sourceFileList = [
    "aggregate/order.blood",
    "command_handlers/cancel_order.blood",
    "projections/order_summary.blood",
];

function functionRange(name) {
    const lines = sourceFiles[sourceFunctionFiles[name]];
    let start = -1;
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].indexOf(name + "(") === 0) {
            start = i;
            break;
        }
    }
    if (start < 0) throw new Error("Source function not found: " + name);
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
        if (/^(pub |priv )?(fn|layer|struct|service) /.test(lines[i]) || lines[i].indexOf("@export") === 0 || lines[i].indexOf("@derive") === 0) {
            end = i;
            break;
        }
    }
    return { start: start, end: end, lines: lines };
}

function escapeHtml(text) {
    return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const KEYWORDS = "namespace pub priv fn struct enum const type where test prop let loop while if else match continue break return requires ensures view mut move self Self true false for in is as linear trait impl service layer extern needs fails fail try catch provide assert quote defer errdefer scope fork all race race_ok with_timeout bundle default shareable from";
const SCALARS = "u8 u16 u32 u64 i8 i16 i32 i64 f16 f32 f64 bool str";

function wordRule(words) {
    return new RegExp("\\b(?:" + words.split(" ").join("|") + ")\\b", "y");
}

const syntaxRules = [
    [/\/\/.*/y, "tk-c"],
    [/"(?:\\.|[^"\\])*"?/y, "tk-s"],
    [/@[a-z_]+/y, "tk-a"],
    [/\b\d[\d_]*(?:\.\d+)?\b/y, "tk-n"],
    [wordRule(KEYWORDS), "tk-k"],
    [wordRule(SCALARS), "tk-t"],
    [/[A-Z]\w*/y, "tk-t"],
    [/[a-z_]\w*(?=\s*\()/y, "tk-f"],
    [/[A-Za-z_]\w*/y, ""],
    [/->|=>|::|[{}()[\];,<>=:|&.+*/%-]/y, "tk-p"]
];

function matchToken(line, position) {
    for (const [pattern, role] of syntaxRules) {
        pattern.lastIndex = position;
        const match = pattern.exec(line);
        if (match && match[0].length > 0) return { text: match[0], role: role };
    }
    return { text: line[position], role: "" };
}

function tokenHtml(token) {
    const text = escapeHtml(token.text);
    return token.role ? '<span class="' + token.role + '">' + text + "</span>" : text;
}

function tokenizeLine(line) {
    let html = "";
    let position = 0;
    while (position < line.length) {
        const token = matchToken(line, position);
        html += tokenHtml(token);
        position += token.text.length;
    }
    return html;
}

function revealLine(line) {
    const panel = document.getElementById("code");
    const above = line.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    panel.scrollTop += above - panel.clientHeight / 2;
    panel.scrollLeft = 0;
}

function showCode(step) {
    const range = functionRange(step.code.fn);
    const wanted = step.code.lines;
    const code = document.querySelector("#code code");
    code.replaceChildren();
    let firstHighlight = null;
    for (let i = range.start; i < range.end; i++) {
        const line = document.createElement("span");
        const text = range.lines[i];
        const hit = wanted.some(function matches(part) { return text.indexOf(part) >= 0; });
        line.className = hit ? "line hl" : "line";
        line.dataset.source = text;
        line.innerHTML = tokenizeLine(text);
        code.appendChild(line);
        if (hit && !firstHighlight) firstHighlight = line;
    }
    setText("code-fn", step.code.fn);
    if (firstHighlight) revealLine(firstHighlight);
}

function stopPlay() {
    if (timer !== 0) {
        clearTimeout(timer);
        timer = 0;
    }
    setText("play", "Play");
}

function atEnd() {
    const steps = currentSteps();
    return steps.length > 0 && currentIndex() >= steps.length - 1;
}

function scheduleTick() {
    timer = setTimeout(playTick, atEnd() ? 2800 : 1400);
}

function playTick() {
    setIndex(atEnd() ? 0 : currentIndex() + 1);
    showStep();
    scheduleTick();
}

function startPlay() {
    if (timer !== 0) {
        stopPlay();
        return;
    }
    const steps = currentSteps();
    if (!steps.length) return;
    if (atEnd()) setIndex(0);
    showStep();
    setText("play", "Pause");
    scheduleTick();
}

function beginAutoplay() {
    stopPlay();
    setIndex(0);
    showStep();
    setText("play", "Pause");
    scheduleTick();
}

function nextStep() {
    stopPlay();
    const steps = currentSteps();
    if (currentIndex() < steps.length - 1) setIndex(currentIndex() + 1);
    showStep();
}

function previousStep() {
    stopPlay();
    if (currentIndex() > 0) setIndex(currentIndex() - 1);
    showStep();
}

function ensureCommand(id) {
    if (traces[id]) return traces[id];
    selected = id;
    const trace = callWithInput("diagram_cancel");
    traces[id] = trace;
    return trace;
}

function loadProjection(id) {
    selected = id;
    return callWithInput("diagram_project");
}

function prepareSelected(autoplay) {
    const trace = ensureCommand(selected);
    commandSteps = buildCommandSteps(trace);
    const projection = loadProjection(selected);
    readSteps = buildReadSteps(projection);
    commandIndex = 0;
    readIndex = 0;
    updateCaption();
    drawArrows();
    if (autoplay) beginAutoplay();
    else {
        stopPlay();
        setIndex(0);
        showStep();
    }
}

function selectOrder(id) {
    if (id === selected && traces[id]) {
        beginAutoplay();
        return;
    }
    selected = id;
    updatePicks();
    prepareSelected(true);
}

function updatePicks() {
    ["pending", "paid", "shipped"].forEach(function updatePick(name) {
        const button = document.getElementById("pick-" + name);
        const on = name === selected;
        button.classList.toggle("selected", on);
        button.setAttribute("aria-pressed", on ? "true" : "false");
    });
}

function setView(next) {
    const wasPlaying = timer !== 0;
    stopPlay();
    view = next;
    document.getElementById("command-view").classList.toggle("hidden", view !== "command");
    document.getElementById("read-view").classList.toggle("hidden", view !== "read");
    document.getElementById("view-command").classList.toggle("selected", view === "command");
    document.getElementById("view-read").classList.toggle("selected", view === "read");
    document.getElementById("view-command").setAttribute("aria-pressed", view === "command" ? "true" : "false");
    document.getElementById("view-read").setAttribute("aria-pressed", view === "read" ? "true" : "false");
    if (view === "read") {
        readSteps = buildReadSteps(loadProjection(selected));
        readIndex = 0;
    }
    drawArrows();
    showStep();
    if (wasPlaying) beginAutoplay();
}

function onReset() {
    stopPlay();
    const reset = resetSession();
    handle = BigInt(reset.handle);
    traces = {};
    prepareSelected(false);
}

function boxRect(id) {
    return document.getElementById(id).getBoundingClientRect();
}

function stagePoint(x, y) {
    const stage = document.getElementById("stage").getBoundingClientRect();
    return { x: x - stage.left, y: y - stage.top };
}

function center(id, edge) {
    const box = boxRect(id);
    const x = edge === "left" ? box.left : edge === "right" ? box.right : box.left + box.width / 2;
    const y = edge === "top" ? box.top : edge === "bottom" ? box.bottom : box.top + box.height / 2;
    return stagePoint(x, y);
}

function path(id, points) {
    const d = points.map(function piece(p, i) { return (i === 0 ? "M" : "L") + p.x + "," + p.y; }).join(" ");
    return '<path id="arrow-' + id + '" class="arrow" d="' + d + '" fill="none" stroke="none" stroke-width="2" marker-end="url(#head)"></path>';
}

function drawCommandArrows() {
    const command = center("box-command", "right");
    const arrivingLeft = center("box-arriving", "left");
    const arrivingTop = center("box-arriving", "top");
    const storeLeft = center("box-store", "left");
    const resultRight = center("box-result", "right");
    const commandArrow = path("command", [
        { x: command.x, y: arrivingLeft.y },
        arrivingLeft
    ]);
    const laneY = arrivingTop.y - 34;
    const loadArrow = path("load", [
        { x: storeLeft.x, y: laneY },
        { x: arrivingTop.x, y: laneY },
        arrivingTop
    ]);
    const toReplay = path("toReplay", [center("box-arriving", "right"), center("box-replay", "left")]);
    const toDecision = path("toDecision", [center("box-replay", "right"), center("box-decision", "left")]);
    const toResult = path("toResult", [center("box-decision", "right"), center("box-result", "left")]);
    const append = path("append", [
        { x: resultRight.x, y: resultRight.y },
        { x: storeLeft.x, y: resultRight.y }
    ]);
    return commandArrow + loadArrow + toReplay + toDecision + toResult + append;
}

function drawReadArrows() {
    const store = center("box-read-store", "right");
    const arrive = center("box-arrive", "left");
    const arriveRight = center("box-arrive", "right");
    const updatedLeft = center("box-updated", "left");
    const updatedRight = center("box-updated", "right");
    const savedLeft = center("box-saved", "left");
    const savedRight = center("box-saved", "right");
    const model = center("box-read-model", "left");
    return path("events", [{ x: store.x, y: arrive.y }, arrive])
        + path("toUpdated", [arriveRight, updatedLeft])
        + path("toSaved", [updatedRight, savedLeft])
        + path("save", [savedRight, { x: model.x, y: savedRight.y }]);
}

function isStacked() {
    return window.matchMedia("(max-width: 900px)").matches;
}

function downArrow(id, from, to) {
    const start = center(from, "bottom");
    return path(id, [start, { x: start.x, y: center(to, "top").y }]);
}

function stackedLoadArrow() {
    const lane = center("box-handler", "left").x + 14;
    const arriving = center("box-arriving", "left");
    return path("load", [
        { x: lane, y: center("box-store", "top").y },
        { x: lane, y: arriving.y },
        arriving
    ]);
}

function drawStackedCommandArrows() {
    return downArrow("command", "box-command", "box-arriving")
        + stackedLoadArrow()
        + downArrow("toReplay", "box-arriving", "box-replay")
        + downArrow("toDecision", "box-replay", "box-decision")
        + downArrow("toResult", "box-decision", "box-result")
        + downArrow("append", "box-result", "box-store");
}

function drawStackedReadArrows() {
    return downArrow("events", "box-read-store", "box-arrive")
        + downArrow("toUpdated", "box-arrive", "box-updated")
        + downArrow("toSaved", "box-updated", "box-saved")
        + downArrow("save", "box-saved", "box-read-model");
}

function arrowMarkup() {
    if (view === "command") return isStacked() ? drawStackedCommandArrows() : drawCommandArrows();
    return isStacked() ? drawStackedReadArrows() : drawReadArrows();
}

function drawArrows() {
    const svg = document.getElementById("arrows");
    const body = arrowMarkup();
    svg.innerHTML = '<defs><marker id="head" markerWidth="6" markerHeight="6" refX="5" refY="2.5" orient="auto"><path class="arrow-head" d="M0,0 L5,2.5 L0,5 Z"></path></marker></defs>' + body;
    if (currentSteps().length) {
        const step = currentSteps()[currentIndex()];
        if (step) step.arrows.forEach(markArrow);
    }
}

function bind(id, handler) {
    document.getElementById(id).addEventListener("click", handler);
}

function bindControls() {
    bind("pick-pending", function pickPending() { selectOrder("pending"); });
    bind("pick-paid", function pickPaid() { selectOrder("paid"); });
    bind("pick-shipped", function pickShipped() { selectOrder("shipped"); });
    bind("play", startPlay);
    bind("next", nextStep);
    bind("prev", previousStep);
    bind("reset", onReset);
    bind("view-command", function showCommand() { setView("command"); });
    bind("view-read", function showRead() { setView("read"); });
    window.addEventListener("resize", drawArrows);
}

async function loadWasm() {
    const response = await fetch("orders.wasm");
    const bytes = await response.arrayBuffer();
    const module = await WebAssembly.instantiate(bytes, {});
    wasm = module.instance.exports;
    if (wasm.__wasm_call_ctors) wasm.__wasm_call_ctors();
    handle = wasm.diagram_new();
}

async function loadSourceFile(file) {
    const response = await fetch("../../orders/" + file);
    if (!response.ok) throw new Error("Could not load " + file + ": " + response.status);
    const content = await response.text();
    sourceFiles[file] = content.split("\n");
}

async function loadSource() {
    await Promise.all(sourceFileList.map(loadSourceFile));
}

async function start() {
    bindControls();
    await loadSource();
    await loadWasm();
    prepareSelected(true);
    document.body.dataset.ready = "yes";
}

document.addEventListener("DOMContentLoaded", start);
