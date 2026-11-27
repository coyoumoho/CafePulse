// CafePulse realtime hub (Kitchen Display System + live order feeds).
//
// Runs as an independent mini-service behind the sandbox gateway:
//
//   :3031  socket.io server (path MUST stay "/" — Caddy forwards browser
//          connections made with io("/?XTransformPort=3031") to this port).
//          NOTE: with path "/", engine.io intercepts every HTTP request on
//          this port, so no custom HTTP routes can share the port.
//
//   :3032  internal HTTP API used server-to-server by the Next.js API routes:
//            POST /broadcast  { room, event, data }   (requires x-internal-key)
//            GET  /health
//          Browsers never talk to this port directly.
//
// Rooms are per-tenant: "tenant:<tenantId>" — strict tenant isolation is
// enforced by the API layer; this hub only relays to the rooms it is told to.

import { createServer, type IncomingMessage, type ServerResponse } from "http";
import { Server, type Socket } from "socket.io";

const SOCKET_PORT = 3031;
const INTERNAL_PORT = 3032;
const INTERNAL_KEY = process.env.INTERNAL_BROADCAST_KEY || "cafepulse-internal-broadcast-9f2c";

/* ------------------------------ socket.io (3031) ------------------------------ */

const httpServer = createServer();
const io = new Server(httpServer, {
  // DO NOT change the path, it is used by Caddy to forward the request to the correct port
  path: "/",
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
  pingTimeout: 60000,
  pingInterval: 25000,
});

io.on("connection", (socket: Socket) => {
  socket.on("join", (data: { room?: string } | undefined) => {
    const room = data?.room;
    if (typeof room === "string" && room.length > 0 && room.length < 128) {
      socket.join(room);
      socket.emit("joined", { room });
    }
  });

  socket.on("leave", (data: { room?: string } | undefined) => {
    if (typeof data?.room === "string") {
      socket.leave(data.room);
    }
  });
});

httpServer.listen(SOCKET_PORT, () => {
  console.log(`[cafepulse-kitchen] socket.io hub listening on :${SOCKET_PORT}`);
});

/* ------------------------------ internal API (3032) ------------------------------ */

const internalServer = createServer((req: IncomingMessage, res: ServerResponse) => {
  if (req.method === "GET" && req.url?.startsWith("/health")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "cafepulse-kitchen", uptime: Math.round(process.uptime()) }));
    return;
  }

  if (req.method === "POST" && req.url?.startsWith("/broadcast")) {
    if (req.headers["x-internal-key"] !== INTERNAL_KEY) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "unauthorized" }));
      return;
    }
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    req.on("end", () => {
      try {
        const payload = JSON.parse(body) as { room?: string; event?: string; data?: unknown };
        if (!payload.event || typeof payload.event !== "string") {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "missing event" }));
          return;
        }
        const clients = payload.room ? io.to(payload.room) : io;
        clients.emit(payload.event, payload.data);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "invalid json" }));
      }
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: false, error: "not found" }));
});

internalServer.listen(INTERNAL_PORT, () => {
  console.log(`[cafepulse-kitchen] internal broadcast API listening on :${INTERNAL_PORT}`);
});
