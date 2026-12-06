// A stdio client launches this with the Node runtime supplied by Floodlight.
import { readFileSync } from "node:fs";
import { connect } from "node:net";

function fail() {
  process.stderr.write("Open Floodlight to connect to its local search index.\n");
  process.exitCode = 1;
  process.stdin.destroy();
}

try {
  const { endpoint, token } = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const socket = connect(endpoint);
  socket.once("error", fail);
  socket.once("connect", () => socket.write(token));
  socket.once("data", (ack) => {
    if (ack.toString() !== "1") { socket.destroy(); fail(); return; }
    process.stdin.pipe(socket);
    socket.pipe(process.stdout);
    socket.once("close", () => process.stdin.destroy());
  });
} catch {
  fail();
}
