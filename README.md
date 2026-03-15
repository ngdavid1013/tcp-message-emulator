# TCP Message Emulator

An interactive browser-based tool that visualizes TCP's sliding window protocol using a time-space diagram. Designed as an educational aid for understanding how TCP segments, ACKs, send buffers, and network parameters interact.

## How It Works

The emulator displays a vertical timeline with a **Client** on the left and a **Server** on the right. When you start a simulation, DATA segments (blue arrows) travel from client to server, and ACK responses (green arrows) return. The vertical axis represents time, so the slope of each arrow reflects propagation delay.

Large payloads are automatically split into MSS-sized segments (1024 bytes). The send buffer limits how many bytes can be in-flight simultaneously — once the buffer is full, the client must wait for an ACK before sending more. This demonstrates TCP's sliding window flow control.

## Parameters

| Parameter | Default | Description |
|-----------|---------|-------------|
| **Buffer** | 3072 B | Send buffer size — limits total in-flight bytes |
| **RTT** | 60 ms | Round-trip time — propagation delay for a packet to reach the server and an ACK to return |
| **BW** | 1 Mbps | Link bandwidth — determines serialization delay between consecutive packets |
| **Data size** | 6000 B | Total payload to send (split into MSS-sized segments) |

## Controls

- **Start** — Begin the simulation with the current parameters
- **Reset** — Clear the diagram and logs, keeping parameter settings
- **Fit / 1:1** — Toggle between fitting the entire simulation in the window and the default scale
- **Mouse wheel** — Scroll the diagram to review earlier parts of the simulation

## Live Demo

Access the emulator at: https://ngdavid1013.github.io/tcp-message-emulator/

## Running Locally

Open `index.html` in any modern browser. No build step or dependencies required.

## Deployment

The repo includes a GitHub Actions workflow (`.github/workflows/pages.yml`) that deploys to GitHub Pages on every push to `master`.
