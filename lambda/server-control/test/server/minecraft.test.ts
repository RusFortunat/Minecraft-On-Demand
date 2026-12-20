// Asking Minecraft for its players, against a fake server on this machine
import assert from "node:assert/strict";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { test } from "node:test";
import { askPlayers, readPlayers, readVarint, statusRequest, varint } from "../../src/server/minecraft.ts";

test("varints", () => {
  assert.deepEqual([...varint(1)], [0x01]);
  assert.deepEqual([...varint(300)], [0xac, 0x02]);
  assert.deepEqual([...varint(-1)], [0xff, 0xff, 0xff, 0xff, 0x0f]);
  assert.deepEqual(readVarint(Buffer.from([0xac, 0x02, 0x07]), 0), { value: 300, next: 2 });
  assert.equal(readVarint(Buffer.from([0xac]), 0), undefined);
  assert.throws(() => readVarint(Buffer.alloc(6, 0xff), 0), /too long/);
});

test("the request is the game's handshake and status request", () => {
  const request = statusRequest("ab", 25565);
  assert.deepEqual([...request], [
    // handshake: length, packet 0, protocol -1, host "ab", port 25565, next: status
    0x0c, 0x00, 0xff, 0xff, 0xff, 0xff, 0x0f, 0x02, 0x61, 0x62, 0x63, 0xdd, 0x01,
    0x01, 0x00, // status request
  ]);
});

test("a response is read only once it is complete", () => {
  const response = statusResponse({ players: { online: 3 } });
  assert.equal(readPlayers(response.subarray(0, 5)), undefined);
  assert.deepEqual(readPlayers(response), { online: 3, names: [] });
  assert.throws(() => readPlayers(statusResponse({ version: "x" })), /no player count/);
});

test("the names of the players online are read, where Minecraft lists them", () => {
  const sample = [{ name: "anna", id: "1" }, { name: "bob", id: "2" }, { id: "3" }];
  assert.deepEqual(readPlayers(statusResponse({ players: { online: 5, sample } })), { online: 5, names: ["anna", "bob"] });
});

test("players are counted, also from a response in pieces", async () => {
  const response = statusResponse({ players: { online: 2, max: 20 }, favicon: "x".repeat(20000) });
  const server = await fakeServer((socket) => {
    socket.write(response.subarray(0, 100));
    setTimeout(() => socket.end(response.subarray(100)), 20);
  });
  try {
    assert.equal((await askPlayers("127.0.0.1", server.port, 2000, quiet))?.online, 2);
  } finally {
    server.stop();
  }
});

test("no answer gives null", async () => {
  const silent = await fakeServer(() => {});
  const closing = await fakeServer((socket) => socket.end());
  const logs: string[] = [];
  try {
    assert.equal(await askPlayers("127.0.0.1", silent.port, 200, (t) => logs.push(t)), null);
    assert.equal(await askPlayers("127.0.0.1", closing.port, 2000, (t) => logs.push(t)), null);
    assert.deepEqual(logs, ["no answer from the server: timed out", "no answer from the server: connection closed"]);
  } finally {
    silent.stop();
    closing.stop();
  }
});

// --- Helpers -----------------------------------------------------------------

function quiet() {}

function statusResponse(status: object): Buffer {
  const text = Buffer.from(JSON.stringify(status));
  const packet = Buffer.concat([varint(0), varint(text.length), text]);
  return Buffer.concat([varint(packet.length), packet]);
}

/** A server that answers each connection with this; returns its port and a stop function */
async function fakeServer(reply: (socket: Socket) => void) {
  const server = createServer((socket) => socket.once("data", () => reply(socket)));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, stop: () => server.close() };
}
