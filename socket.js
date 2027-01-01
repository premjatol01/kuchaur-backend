const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const User = require("./models/User");
const { JWT_SECRET } = require("./utils/generateToken");
const { publicPayload } = require("./utils/publicView");

let io = null;

/** The signed-in user behind a socket, from the login token it sent or from its cookie. */
async function socketUser(socket) {
  const cookie = String(socket.handshake.headers.cookie || "").match(/(?:^|;\s*)jwt=([^;]+)/)?.[1];
  for (const token of [socket.handshake.auth?.token, cookie && decodeURIComponent(cookie)]) {
    if (!token) continue;
    try {
      const { userId } = jwt.verify(String(token), JWT_SECRET);
      const user = userId && (await User.findById(userId).select("role restaurantId status").lean());
      if (user?.status === "active") return user;
    } catch {
      // Expired or wrong token: try the next one.
    }
  }
  return null;
}

/**
 * Initializes Socket.io with the given HTTP server instance.
 */
function initSocket(server) {
  const allowedOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean)
    : [];

  function isOriginAllowed(origin) {
    if (!origin) return true;
    if (allowedOrigins.includes(origin)) return true;
    if (origin.includes("localhost") || origin.includes("127.0.0.1")) return true;
    if (origin.includes(".vercel.app")) return true;
    if (origin.includes(".onrender.com")) return true;
    if (process.env.BASE_DOMAIN) {
      const baseHost = process.env.BASE_DOMAIN.split(":")[0].trim();
      if (baseHost && origin.includes(baseHost)) return true;
    }
    return true;
  }

  io = new Server(server, {
    cors: {
      origin: function (origin, callback) {
        callback(null, isOriginAllowed(origin));
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "DELETE"],
    },
    transports: ["websocket", "polling"],
  });

  io.on("connection", (socket) => {
    // -------------------------------------------------------------
    // Super Admin Room: Joined by platform super admin dashboard
    // -------------------------------------------------------------
    socket.on("join_super_admin", () => {
      socket.join("super_admin_room");
    });

    socket.on("leave_super_admin", () => {
      socket.leave("super_admin_room");
    });

    // -------------------------------------------------------------
    // Restaurant Room: Joined by restaurant staff & admin dashboard
    // -------------------------------------------------------------
    // Orders carry phone numbers and totals, so only that restaurant's own logins may listen.
    socket.on("join_restaurant", async (restaurantId, reply) => {
      const answer = typeof reply === "function" ? reply : () => {};
      try {
        const user = restaurantId ? await socketUser(socket) : null;
        const allowed = user && (user.role === "super_admin" || String(user.restaurantId) === String(restaurantId));
        if (allowed) socket.join(`restaurant:${String(restaurantId)}`);
        answer({ joined: Boolean(allowed) });
      } catch (error) {
        console.error("join_restaurant failed:", error.message);
        answer({ joined: false });
      }
    });

    socket.on("leave_restaurant", (restaurantId) => {
      if (!restaurantId) return;
      const room = `restaurant:${String(restaurantId)}`;
      socket.leave(room);
    });

    // -------------------------------------------------------------
    // Table Room: Joined by customer web ordering portal on QR scan
    // -------------------------------------------------------------
    socket.on("join_table", ({ restaurantId, tableId } = {}) => {
      if (!tableId) return;
      const room = `table:${String(tableId)}`;
      socket.join(room);
    });

    socket.on("leave_table", (tableId) => {
      if (!tableId) return;
      const room = `table:${String(tableId)}`;
      socket.leave(room);
    });

    socket.on("disconnect", () => {
      // Disconnection handled automatically by socket.io
    });
  });

  return io;
}

/**
 * Returns the current Socket.io server instance.
 */
function getIO() {
  if (!io) {
    console.warn("Socket.io not yet initialized!");
  }
  return io;
}

/**
 * Emits an event to all sockets in a restaurant room (admin/staff).
 */
function emitToRestaurant(restaurantId, event, data) {
  if (!io || !restaurantId) return;
  io.to(`restaurant:${String(restaurantId)}`).emit(event, data);
}

/**
 * Emits an event to all customer sockets at a specific table.
 */
function emitToTable(tableId, event, data) {
  if (!io || !tableId) return;
  io.to(`table:${String(tableId)}`).emit(event, publicPayload(data));
}

/**
 * Emits an event to both the restaurant room and the specific table room.
 */
function emitToTableAndRestaurant({ restaurantId, tableId, event, data }) {
  if (!io) return;
  if (restaurantId) {
    io.to(`restaurant:${String(restaurantId)}`).emit(event, data);
  }
  if (tableId) {
    io.to(`table:${String(tableId)}`).emit(event, publicPayload(data));
  }
}

/**
 * Emits an event to all super admin dashboard sockets.
 */
function emitToSuperAdmin(event, data) {
  if (!io) return;
  io.to("super_admin_room").emit(event, data);
}

/**
 * Emits an event to all connected restaurant dashboards (e.g. system announcements / new biz growth).
 */
function emitToAllRestaurants(event, data) {
  if (!io) return;
  io.emit(event, data);
}

module.exports = {
  initSocket,
  getIO,
  emitToRestaurant,
  emitToTable,
  emitToTableAndRestaurant,
  emitToSuperAdmin,
  emitToAllRestaurants,
};
