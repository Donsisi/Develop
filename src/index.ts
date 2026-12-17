import { createHandler } from "./httpapi/server.js";

const PORT = Number(process.env.PORT ?? 3000);
const HOST = "0.0.0.0";

const app = createHandler();

const server = app.listen(PORT, HOST, () => {
  console.log(JSON.stringify({ level: "info", msg: "listening", addr: `${HOST}:${PORT}` }));
});

server.requestTimeout = 15_000;
server.headersTimeout = 5_000;
server.keepAliveTimeout = 60_000;

function shutdown(signal: string) {
  console.log(JSON.stringify({ level: "info", msg: "shutdown requested", signal }));
  server.close((err) => {
    if (err) {
      console.error(JSON.stringify({ level: "error", msg: "shutdown failed", err: err.message }));
      process.exit(1);
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 15_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
