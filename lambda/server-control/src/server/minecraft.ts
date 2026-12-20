// Asks Minecraft who is online, with the request the game sends
// for its server list (https://minecraft.wiki/w/Java_Edition_protocol/Server_List_Ping).
import { createConnection } from "node:net";
import { MINECRAFT_PORT, Timeout } from "../config.ts";

// Minecraft writes most numbers as a "varint": the number in groups of 7 bits,
// the lowest group first, one group per byte. The byte's top bit says whether
// another byte follows. So 1 takes one byte, 300 two, and any 32-bit number at most five.
const GROUP_BITS = 7;
const GROUP_MASK = 0b0111_1111; // the 7 bits of a group
const MORE_FOLLOWS = 0b1000_0000; // set in every byte but the last
const MAX_VARINT_BYTES = 5;

// What the status request says
const PacketId = { Handshake: 0x00, StatusRequest: 0x00 } as const;
const ANY_PROTOCOL_VERSION = -1; // the server answers whatever game version it runs
const NEXT_STATE_STATUS = 1; // the handshake asks for the status, not to log in

/** Who is online. Minecraft lists at most 12 names, and none for hidden players. */
export interface Players {
  online: number;
  names: string[];
}

/** A varint read from a buffer, and where the field after it starts */
export interface ReadVarint {
  value: number;
  next: number;
}

/** Who is online; null if Minecraft does not answer */
export function askPlayers(
  host: string, port = MINECRAFT_PORT, timeoutMs: number = Timeout.Minecraft, log: (text: string) => void = console.log,
): Promise<Players | null> {
  return new Promise((resolve) => {
    let data = Buffer.alloc(0);
    let finished = false;
    const socket = createConnection({ host, port });
    const timer = setTimeout(() => finish(null, "timed out"), timeoutMs);

    function finish(players: Players | null, problem?: string) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.destroy();
      if (problem) log(`no answer from the server: ${problem}`);
      resolve(players);
    }

    socket.on("connect", () => socket.write(statusRequest(host, port)));
    socket.on("data", (chunk) => {
      data = Buffer.concat([data, chunk]);
      try {
        const players = readPlayers(data);
        if (players !== undefined) finish(players);
      } catch (error) {
        finish(null, String(error));
      }
    });
    socket.on("error", (error) => finish(null, String(error)));
    socket.on("close", () => finish(null, "connection closed"));
  });
}

/** The status request: a handshake that asks for the status, then the request itself. */
export function statusRequest(host: string, port: number): Buffer {
  const name = Buffer.from(host);
  const portBytes = Buffer.alloc(2);
  portBytes.writeUInt16BE(port);
  const handshake = Buffer.concat([
    varint(PacketId.Handshake), varint(ANY_PROTOCOL_VERSION), varint(name.length), name, portBytes,
    varint(NEXT_STATE_STATUS),
  ]);
  return Buffer.concat([withLength(handshake), withLength(varint(PacketId.StatusRequest))]);
}

/** Who is online, from a status response, or undefined while it is incomplete. */
export function readPlayers(data: Buffer): Players | undefined {
  const length = readVarint(data, 0);
  if (!length || data.length < length.next + length.value) return undefined;
  const packetId = readVarint(data, length.next) ?? fail("no packet id");
  const textLength = readVarint(data, packetId.next) ?? fail("no status");
  const text = data.subarray(textLength.next, textLength.next + textLength.value).toString("utf8");
  const status = JSON.parse(text);
  const online = status?.players?.online;
  if (!Number.isInteger(online)) fail("no player count");
  const sample: unknown[] = Array.isArray(status.players.sample) ? status.players.sample : [];
  const names = sample.map((p) => (p as { name?: unknown })?.name).filter((n): n is string => typeof n === "string");
  return { online, names };
}

// --- Helpers -----------------------------------------------------------------

/** A number as a varint */
export function varint(value: number): Buffer {
  // As an unsigned 32-bit number, as Java sees it: -1 becomes five bytes.
  let rest = value >>> 0;
  const bytes: number[] = [];
  while (rest > GROUP_MASK) {
    bytes.push((rest & GROUP_MASK) | MORE_FOLLOWS);
    rest >>>= GROUP_BITS;
  }
  bytes.push(rest);
  return Buffer.from(bytes);
}

/** Read the varint at offset, or undefined if more bytes are needed. */
export function readVarint(data: Buffer, offset: number): ReadVarint | undefined {
  let value = 0;
  for (let index = 0; index < MAX_VARINT_BYTES; index++) {
    const byte = data[offset + index];
    if (byte === undefined) return undefined;
    value |= (byte & GROUP_MASK) << (GROUP_BITS * index);
    if ((byte & MORE_FOLLOWS) === 0) return { value: value >>> 0, next: offset + index + 1 };
  }
  throw new Error("number too long");
}

/** A packet as it goes over the wire: its length first */
function withLength(packet: Buffer): Buffer {
  return Buffer.concat([varint(packet.length), packet]);
}

function fail(reason: string): never {
  throw new Error(reason);
}
