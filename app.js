// TCP Game - main application entry point

const canvas = document.getElementById("network-canvas");
const ctx = canvas.getContext("2d");
const sizeInput = document.getElementById("size-input");
const sendBtn = document.getElementById("send-btn");
const clientLog = document.getElementById("client-log");
const serverLog = document.getElementById("server-log");
const bufferEntriesEl = document.getElementById("buffer-entries");
const bufferCountEl = document.getElementById("buffer-count");
const bufferInput = document.getElementById("buffer-input");
const rttInput = document.getElementById("rtt-input");
const resetBtn = document.getElementById("reset-btn");
const bwInput = document.getElementById("bw-input");
const scaleNoteEl = document.getElementById("scale-note");
const fitBtn = document.getElementById("fit-btn");
const idleStartInput = document.getElementById("idle-start-input");

const PACKET_COLORS = {
    ACK: "#6bcb77",
    DATA: "#4d96ff",
};

const DEFAULT_ROW_HEIGHT = 40;
const PADDING_TOP = 30;
const ARROW_HEAD = 8;
const MSS = 1024;           // Maximum Segment Size in bytes
const SEND_BUFFER = 3072;   // Send buffer size in bytes
const TARGET_ARROW_ROWS = 3; // one-way delay always spans this many rows
const DEFAULT_RTT = 60;     // default RTT in ms
const DEFAULT_BW = 1;       // default bandwidth in Mbps
const INITIAL_CWND = 2;     // initial congestion window in segments

const state = {
    packets: [],
    history: [],       // completed arrows to keep drawn
    animationId: null,
    scrollOffset: 0,
    nextSendRow: 0,    // row where next DATA starts on the client lifeline
    sendBuffer: [],    // { id, byteStart, byteEnd, size, status }
    nextSeq: 1,        // sequence number counter
    bufferSize: SEND_BUFFER, // send buffer capacity in bytes
    rtt: DEFAULT_RTT,  // round-trip time in ms
    bandwidth: DEFAULT_BW, // bandwidth in Mbps
    triggerRow: null,  // row at which the next DATA should dispatch
    currentTimeRow: 0, // furthest row reached by any packet (current simulation time)
    userScrolling: false, // true when user has manually scrolled
    rowHeight: DEFAULT_ROW_HEIGHT,
    autoFit: false,
    paused: false,
    cwnd: INITIAL_CWND,
    idleStart: false,
};

// --- Timing helpers ---

function msPerRow() {
    // Scale so one-way delay spans exactly TARGET_ARROW_ROWS
    return Math.max(0.001, (state.rtt / 2) / TARGET_ARROW_ROWS);
}

function oneWayRows() {
    return state.rtt / 2 / msPerRow();
}

function serializationRows(bytes) {
    // Time to put bytes on the wire: bytes*8 bits / (bandwidth in bits/sec) → ms → rows
    const size = bytes || MSS;
    const ms = (size * 8) / (state.bandwidth * 1e6) * 1000;
    return ms / msPerRow();
}

function formatTime(ms) {
    let str;
    if (ms >= 100) str = ms.toFixed(0);
    else if (ms >= 1) str = ms.toFixed(1);
    else if (ms >= 0.01) str = ms.toFixed(2);
    else str = ms.toFixed(3);
    // Strip trailing zeros after decimal point
    if (str.includes(".")) str = str.replace(/\.?0+$/, "");
    return str + "ms";
}

function updateScaleNote() {
    scaleNoteEl.textContent = "Scale: 1 row = " + formatTime(msPerRow());
}

// --- Canvas helpers ---

function resizeCanvas() {
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
    redraw();
}

function getRowY(row) {
    return PADDING_TOP + row * state.rowHeight - state.scrollOffset;
}

function ensureRowVisible(row) {
    if (state.userScrolling) return; // user is manually scrolling, don't auto-scroll
    const y = PADDING_TOP + row * state.rowHeight;
    const maxVisible = canvas.height - PADDING_TOP;
    if (y > maxVisible) {
        state.scrollOffset = y - maxVisible;
    }
}

function maxContentRow() {
    let maxRow = 0;
    for (const h of state.history) {
        maxRow = Math.max(maxRow, h.endRow);
    }
    for (const p of state.packets) {
        maxRow = Math.max(maxRow, p.endRow);
    }
    return maxRow;
}

function drawDiagonalArrow(x1, y1, x2, y2, color, label) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len === 0) return;
    const nx = dx / len;
    const ny = dy / len;

    ctx.save();

    // Line
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Arrowhead along the direction of the line
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - nx * ARROW_HEAD - ny * ARROW_HEAD * 0.5,
               y2 - ny * ARROW_HEAD + nx * ARROW_HEAD * 0.5);
    ctx.lineTo(x2 - nx * ARROW_HEAD + ny * ARROW_HEAD * 0.5,
               y2 - ny * ARROW_HEAD - nx * ARROW_HEAD * 0.5);
    ctx.closePath();
    ctx.fill();

    // Label at midpoint, offset perpendicular above the line
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    let px = -ny, py = nx;
    if (py > 0) { px = ny; py = -nx; }
    const offset = 10;

    ctx.fillStyle = color;
    ctx.font = "bold 11px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, midX + px * offset, midY + py * offset);

    ctx.restore();
}

function drawVerticalLifelines() {
    const margin = 20;
    const x1 = margin;
    const x2 = canvas.width - margin;
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "#3a3a5c";
    ctx.lineWidth = 1;

    ctx.beginPath();
    ctx.moveTo(x1, 0);
    ctx.lineTo(x1, canvas.height);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x2, 0);
    ctx.lineTo(x2, canvas.height);
    ctx.stroke();

    // Labels at top
    ctx.setLineDash([]);
    ctx.fillStyle = "#a0a0d0";
    ctx.font = "bold 11px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText("Client", x1, 6);
    ctx.fillText("Server", x2, 6);

    ctx.restore();
}

function drawTimeTicks() {
    ctx.save();
    ctx.fillStyle = "#555";
    ctx.strokeStyle = "#2a2a4a";
    ctx.font = "9px monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.setLineDash([2, 4]);
    ctx.lineWidth = 1;

    // Draw a tick every 5 rows
    const tickInterval = 5;
    const firstRow = Math.ceil(state.scrollOffset / state.rowHeight);
    const lastRow = firstRow + Math.ceil(canvas.height / state.rowHeight) + 1;

    for (let row = 0; row <= lastRow; row += tickInterval) {
        if (row < firstRow - 1) continue;
        const y = getRowY(row);
        if (y < PADDING_TOP || y > canvas.height) continue;
        const timeMs = row * msPerRow();

        // Dashed horizontal guide line
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();

        // Time label just above the tick line, to the right of the left lifeline
        ctx.fillText(formatTime(timeMs), 24, y - 2);
    }

    ctx.restore();
}

function drawCurrentTime() {
    if (state.currentTimeRow <= 0) return;
    const y = getRowY(state.currentTimeRow);
    if (y < PADDING_TOP || y > canvas.height) return;

    ctx.save();

    // Horizontal "now" line
    ctx.strokeStyle = "#ff6b6b";
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 3]);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();

    // Time label on the right edge
    const timeMs = state.currentTimeRow * msPerRow();
    ctx.setLineDash([]);
    ctx.fillStyle = "#ff6b6b";
    ctx.font = "bold 10px monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText("t=" + formatTime(timeMs), canvas.width - 4, y - 3);

    ctx.restore();
}

function redraw() {
    // In auto-fit mode, scale rows to fit all content in the canvas
    if (state.autoFit) {
        const maxRow = maxContentRow();
        if (maxRow > 0) {
            const available = canvas.height - 2 * PADDING_TOP;
            state.rowHeight = Math.min(DEFAULT_ROW_HEIGHT, available / maxRow);
        }
        state.scrollOffset = 0;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawTimeTicks();
    drawVerticalLifelines();
    drawCurrentTime();

    const margin = 20;
    const leftX = margin;
    const rightX = canvas.width - margin;

    // Draw completed history arrows
    for (const h of state.history) {
        const y1 = getRowY(h.startRow);
        const y2 = getRowY(h.endRow);
        if (y2 < -20 || y1 > canvas.height + 20) continue;
        const x1 = h.direction === "right" ? leftX : rightX;
        const x2 = h.direction === "right" ? rightX : leftX;
        drawDiagonalArrow(x1, y1, x2, y2, h.color, h.label);
    }

    // Draw in-flight packets so they remain visible when paused
    for (const p of state.packets) {
        if (!p.done) drawPacketArrow(p);
    }
}

// --- Packet system ---

function createPacket(type, label, direction, startRow, endRow, onArrive) {
    const margin = 20;
    const startX = direction === "right" ? margin : canvas.width - margin;
    const endX = direction === "right" ? canvas.width - margin : margin;
    const speed = 4; // horizontal pixels per frame
    return {
        type,
        label,
        startRow,
        endRow,
        x: startX,
        y: getRowY(startRow),
        startX,
        endX,
        direction,
        speed: direction === "right" ? speed : -speed,
        color: PACKET_COLORS[type] || "#ffffff",
        done: false,
        onArrive,
    };
}

function drawPacketArrow(packet) {
    const startY = getRowY(packet.startRow);
    const endY = getRowY(packet.endRow);

    ctx.save();

    // Partial diagonal line from start to current position
    ctx.strokeStyle = packet.color;
    ctx.lineWidth = 2;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(packet.startX, startY);
    ctx.lineTo(packet.x, packet.y);
    ctx.stroke();

    // Arrowhead along the diagonal direction
    const dx = packet.endX - packet.startX;
    const dy = endY - startY;
    const len = Math.sqrt(dx * dx + dy * dy);
    const nx = dx / len;
    const ny = dy / len;

    ctx.fillStyle = packet.color;
    ctx.beginPath();
    ctx.moveTo(packet.x, packet.y);
    ctx.lineTo(packet.x - nx * ARROW_HEAD - ny * ARROW_HEAD * 0.5,
               packet.y - ny * ARROW_HEAD + nx * ARROW_HEAD * 0.5);
    ctx.lineTo(packet.x - nx * ARROW_HEAD + ny * ARROW_HEAD * 0.5,
               packet.y - ny * ARROW_HEAD - nx * ARROW_HEAD * 0.5);
    ctx.closePath();
    ctx.fill();

    // Label at midpoint of drawn portion, offset perpendicular above the line
    const midX = (packet.startX + packet.x) / 2;
    const midY = (startY + packet.y) / 2;
    let px = -ny, py = nx;
    if (py > 0) { px = ny; py = -nx; }
    const offset = 10;

    ctx.fillStyle = packet.color;
    ctx.font = "bold 11px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(packet.label, midX + px * offset, midY + py * offset);

    ctx.restore();
}

function updatePacket(packet) {
    packet.x += packet.speed;

    // Interpolate Y along the diagonal based on horizontal progress
    const startY = getRowY(packet.startRow);
    const endY = getRowY(packet.endRow);
    const t = (packet.x - packet.startX) / (packet.endX - packet.startX);
    packet.y = startY + (endY - startY) * t;

    const reached =
        packet.speed > 0 ? packet.x >= packet.endX : packet.x <= packet.endX;
    if (reached) {
        packet.x = packet.endX;
        packet.y = endY;
        packet.done = true;
        state.history.push({
            startRow: packet.startRow,
            endRow: packet.endRow,
            direction: packet.direction,
            color: packet.color,
            label: packet.label,
        });
        if (packet.onArrive) packet.onArrive();
    }
}

// --- Animation loop ---

function animate() {
    for (const p of state.packets) {
        if (!p.done) updatePacket(p);
    }

    redraw();

    // Update current simulation time from the furthest packet arrowhead
    for (const p of state.packets) {
        if (p.done) continue;
        const t = (p.x - p.startX) / (p.endX - p.startX);
        const currentRow = p.startRow + t * (p.endRow - p.startRow);
        if (currentRow > state.currentTimeRow) {
            state.currentTimeRow = currentRow;
        }
    }

    // Check if any packet's arrowhead has reached the trigger row
    if (state.triggerRow !== null) {
        for (const p of state.packets) {
            if (p.done) continue;
            const t = (p.x - p.startX) / (p.endX - p.startX);
            const currentRow = p.startRow + t * (p.endRow - p.startRow);
            if (currentRow >= state.triggerRow) {
                state.triggerRow = null;
                flushBuffer();
                break;
            }
        }
    }

    state.packets = state.packets.filter((p) => !p.done);

    if (state.packets.length > 0) {
        state.animationId = requestAnimationFrame(animate);
    } else {
        state.animationId = null;
        // If no queued segments remain, the simulation is done
        const hasQueued = state.sendBuffer.some((e) => e.status === "queued" || e.status === "in-flight");
        if (!hasQueued) {
            state.paused = false;
            sendBtn.textContent = "Start";
            sendBtn.title = "Start the simulation";
        }
    }
}

function ensureAnimating() {
    if (!state.animationId) {
        state.animationId = requestAnimationFrame(animate);
    }
}

// --- Logging ---

function addLog(target, message, type) {
    const el = document.createElement("div");
    el.className = "log-entry" + (type ? " " + type : "");
    el.textContent = message;
    target.appendChild(el);
    target.scrollTop = target.scrollHeight;
}

// --- Packet sending (Promise-based) ---

function sendPacket(type, label, direction, startRow) {
    const endRow = startRow + oneWayRows();
    ensureRowVisible(endRow);
    return new Promise((resolve) => {
        const packet = createPacket(type, label, direction, startRow, endRow, resolve);
        state.packets.push(packet);
        ensureAnimating();
    });
}

// --- Send Buffer ---

function segmentLabel(entry) {
    return entry.byteStart + "-" + entry.byteEnd;
}

function inFlightBytes() {
    return state.sendBuffer
        .filter((e) => e.status === "in-flight")
        .reduce((sum, e) => sum + e.size, 0);
}

function renderBuffer() {
    bufferCountEl.textContent = inFlightBytes() + "/" + state.bufferSize + "B" +
        (state.idleStart ? " cwnd=" + state.cwnd : "");

    bufferEntriesEl.innerHTML = "";
    for (const entry of state.sendBuffer) {
        const div = document.createElement("div");
        div.className = "buffer-entry " + entry.status;
        const statusTag =
            entry.status === "queued"
                ? "QUEUED"
                : entry.status === "in-flight"
                ? "IN-FLIGHT"
                : "ACKED";
        div.textContent =
            "[seq=" + entry.id + "] " + statusTag +
            " | " + entry.size + "B (" + segmentLabel(entry) + ")";
        bufferEntriesEl.appendChild(div);
    }
}

function enqueueSegments(totalSize) {
    let offset = 0;
    while (offset < totalSize) {
        const segSize = Math.min(MSS, totalSize - offset);
        const byteStart = offset;
        const byteEnd = offset + segSize - 1;
        state.sendBuffer.push({
            id: state.nextSeq++,
            byteStart,
            byteEnd,
            size: segSize,
            status: "queued",
        });
        offset += segSize;
    }
    renderBuffer();
    flushBuffer();
}

function flushBuffer() {
    if (state.triggerRow !== null) return; // waiting for animation to reach trigger

    const usedBytes = inFlightBytes();
    const available = state.bufferSize - usedBytes;
    const next = state.sendBuffer.find((e) => e.status === "queued");
    if (!next || available <= 0) return;

    if (state.idleStart) {
        const inFlightCount = state.sendBuffer.filter(e => e.status === "in-flight").length;
        if (inFlightCount >= state.cwnd) return;
    }

    // Defer if the next send slot is in the future (simulation time hasn't reached it)
    if (state.nextSendRow > state.currentTimeRow + 0.01) {
        state.triggerRow = state.nextSendRow;
        return;
    }

    // If the next segment doesn't fully fit, split it so we fill the buffer
    if (next.size > available) {
        const remainEntry = {
            id: state.nextSeq++,
            byteStart: next.byteStart + available,
            byteEnd: next.byteEnd,
            size: next.size - available,
            status: "queued",
        };
        next.byteEnd = next.byteStart + available - 1;
        next.size = available;
        const idx = state.sendBuffer.indexOf(next);
        state.sendBuffer.splice(idx + 1, 0, remainEntry);
    }

    next.status = "in-flight";
    renderBuffer();
    sendData(next);

    // If more are queued and buffer has room, set trigger for next dispatch:
    // next DATA fires when any packet's arrowhead reaches its start row
    const afterBytes = inFlightBytes();
    const nextQueued = state.sendBuffer.find((e) => e.status === "queued");
    const cwndAllows = !state.idleStart ||
        state.sendBuffer.filter(e => e.status === "in-flight").length < state.cwnd;
    if (nextQueued && afterBytes < state.bufferSize && cwndAllows) {
        state.triggerRow = state.nextSendRow;
    }
}

async function sendData(entry) {
    const label = entry.size + "B [" + segmentLabel(entry) + "]";

    // Allocate a starting row for this DATA; gap = serialization delay for this segment
    const dataStartRow = state.nextSendRow;
    state.nextSendRow += serializationRows(entry.size);

    addLog(
        clientLog,
        "→ DATA [seq=" + entry.id + "] " + entry.size + "B (" + segmentLabel(entry) + ")",
        "data"
    );
    await sendPacket("DATA", label, "right", dataStartRow);
    addLog(
        serverLog,
        "← DATA [seq=" + entry.id + "] " + entry.size + "B (" + segmentLabel(entry) + ")",
        "data"
    );

    // ACK starts exactly where the DATA arrived — no time gap
    const ackStartRow = dataStartRow + oneWayRows();
    receiveAck(entry, ackStartRow);
}

async function receiveAck(entry, ackStartRow) {
    addLog(serverLog, "→ ACK [seq=" + entry.id + "]", "ack");
    await sendPacket("ACK", "ACK " + entry.id, "left", ackStartRow);
    addLog(clientLog, "← ACK [seq=" + entry.id + "]", "ack");

    // Ensure future DATAs don't start before this ACK has returned
    const ackEndRow = ackStartRow + oneWayRows();
    state.nextSendRow = Math.max(state.nextSendRow, ackEndRow);

    // Clear stale trigger that no active packet can reach
    if (state.triggerRow !== null) {
        const canReach = state.packets.some(
            (p) => !p.done && p.endRow >= state.triggerRow
        );
        if (!canReach) {
            state.triggerRow = null;
        }
    }

    // Mark acked
    entry.status = "acked";
    if (state.idleStart) state.cwnd++;
    renderBuffer();

    // An ACK frees a window slot — try to send more immediately
    flushBuffer();

    // Brief delay then remove from buffer (visual cleanup only)
    await new Promise((r) => setTimeout(r, 300));
    const idx = state.sendBuffer.indexOf(entry);
    if (idx !== -1) state.sendBuffer.splice(idx, 1);
    renderBuffer();
}

// --- Event handlers ---

function handleStart() {
    const totalSize = parseInt(sizeInput.value, 10);
    if (!totalSize || totalSize <= 0) return;

    handleReset();

    const segmentCount = Math.ceil(totalSize / MSS);
    addLog(
        clientLog,
        "Sending " + totalSize + "B → " + segmentCount + " segment" + (segmentCount > 1 ? "s" : "") + " (MSS=" + MSS + ")",
        "status"
    );

    sendBtn.textContent = "Pause";
    sendBtn.title = "Pause the simulation";

    enqueueSegments(totalSize);
    sizeInput.focus();
}

function handlePause() {
    state.paused = true;
    if (state.animationId) {
        cancelAnimationFrame(state.animationId);
        state.animationId = null;
    }
    sendBtn.textContent = "Resume";
    sendBtn.title = "Resume the simulation";
    addLog(clientLog, "Simulation paused", "status");
}

function handleResume() {
    state.paused = false;
    sendBtn.textContent = "Pause";
    sendBtn.title = "Pause the simulation";
    addLog(clientLog, "Simulation resumed", "status");
    ensureAnimating();
}

sendBtn.addEventListener("click", () => {
    if (state.paused) {
        handleResume();
    } else if (sendBtn.textContent === "Pause") {
        handlePause();
    } else {
        handleStart();
    }
});
sizeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && sendBtn.textContent === "Start") handleStart();
});
bufferInput.addEventListener("change", () => {
    const val = parseInt(bufferInput.value, 10);
    if (val > 0) {
        state.bufferSize = val;
        renderBuffer();
        flushBuffer();
    }
});
rttInput.addEventListener("change", () => {
    const val = parseInt(rttInput.value, 10);
    if (val > 0) {
        state.rtt = val;
        updateScaleNote();
    }
});
bwInput.addEventListener("change", () => {
    const val = parseFloat(bwInput.value);
    if (val > 0) {
        state.bandwidth = val;
    }
});
idleStartInput.addEventListener("change", () => {
    state.idleStart = idleStartInput.checked;
    renderBuffer();
});

function handleReset() {
    // Cancel any pending animation
    if (state.animationId) {
        cancelAnimationFrame(state.animationId);
        state.animationId = null;
    }

    // Clear simulation state, keep user-configured values
    state.packets = [];
    state.history = [];
    state.scrollOffset = 0;
    state.nextSendRow = 0;
    state.sendBuffer = [];
    state.nextSeq = 1;
    state.triggerRow = null;
    state.currentTimeRow = 0;
    state.userScrolling = false;
    state.rowHeight = DEFAULT_ROW_HEIGHT;
    state.autoFit = false;
    state.paused = false;
    state.cwnd = INITIAL_CWND;
    sendBtn.textContent = "Start";
    sendBtn.title = "Start the simulation";
    fitBtn.textContent = "Fit";
    fitBtn.title = "Scale the diagram to fit the entire simulation in the window";

    // Clear UI
    clientLog.innerHTML = "";
    serverLog.innerHTML = "";
    renderBuffer();
    redraw();
}

resetBtn.addEventListener("click", handleReset);

fitBtn.addEventListener("click", () => {
    state.autoFit = !state.autoFit;
    if (state.autoFit) {
        state.userScrolling = true; // prevent auto-scroll from fighting
        fitBtn.textContent = "1:1";
        fitBtn.title = "Return to normal scale (1:1)";
    } else {
        state.rowHeight = DEFAULT_ROW_HEIGHT;
        state.userScrolling = false;
        fitBtn.textContent = "Fit";
        fitBtn.title = "Scale the diagram to fit the entire simulation in the window";
    }
    redraw();
});

canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    state.userScrolling = true;
    state.scrollOffset += e.deltaY;

    // Clamp: 0 at the top, furthest content row at the bottom
    const maxScroll = Math.max(0, PADDING_TOP + maxContentRow() * state.rowHeight - canvas.height + PADDING_TOP);
    state.scrollOffset = Math.max(0, Math.min(state.scrollOffset, maxScroll));

    redraw();
}, { passive: false });

// --- Init ---

new ResizeObserver(resizeCanvas).observe(canvas);
resizeCanvas();
updateScaleNote();
