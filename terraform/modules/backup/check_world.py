#!/usr/bin/env python3
"""Check a Minecraft data folder for damaged files.

Usage: check_world.py <folder>

Reads every region file (*.mca: terrain, entities, points of interest) and
unpacks every chunk in it, which also verifies the checksum stored with the
chunk. Does the same for level.dat and the player files. Prints a summary and
exits with 1 if anything is damaged.

This finds damaged files. It cannot tell whether the contents make sense, e.g.
if a mod removed something from the world.
"""
import gzip
import struct
import sys
import zlib
from pathlib import Path

SECTOR = 4096
GZIP, ZLIB, UNCOMPRESSED, LZ4 = 1, 2, 3, 4
EXTERNAL = 0x80  # the chunk is too large and stored in its own .mcc file
NBT_COMPOUND = 0x0A  # first byte of every valid chunk and .dat file


def unpack(kind, data):
    if kind == GZIP:
        data = gzip.decompress(data)
    elif kind == ZLIB:
        data = zlib.decompress(data)
    elif kind == LZ4:
        return  # not supported by the standard library; only its size is checked
    elif kind != UNCOMPRESSED:
        raise ValueError(f"unknown compression type {kind}")
    if data[:1] != bytes([NBT_COMPOUND]):
        raise ValueError("not valid NBT data")


def check_region(path):
    """Return (number of chunks, list of problems) of a region file."""
    raw = path.read_bytes()
    if not raw:
        return 0, []  # Minecraft creates empty region files; that is fine
    if len(raw) < 2 * SECTOR:
        return 0, ["header is cut off"]

    _, region_x, region_z, _ = path.name.split(".")
    chunks, problems = 0, []
    for i in range(1024):
        entry = struct.unpack_from(">I", raw, i * 4)[0]
        if entry == 0:
            continue
        chunks += 1
        start, space = (entry >> 8) * SECTOR, (entry & 0xFF) * SECTOR
        try:
            if start < 2 * SECTOR or start + 5 > len(raw):
                raise ValueError("points outside the file")
            length, kind = struct.unpack_from(">IB", raw, start)
            if length < 1 or length + 4 > space or start + 4 + length > len(raw):
                raise ValueError("has an invalid length")
            if kind & EXTERNAL:
                x, z = int(region_x) * 32 + i % 32, int(region_z) * 32 + i // 32
                data = path.with_name(f"c.{x}.{z}.mcc").read_bytes()
            else:
                data = raw[start + 5 : start + 4 + length]
            unpack(kind & ~EXTERNAL, data)
        except (ValueError, OSError, EOFError, zlib.error) as error:
            problems.append(f"chunk {i % 32},{i // 32}: {error}")
    return chunks, problems


def check_dat(path):
    try:
        unpack(GZIP, path.read_bytes())
    except (ValueError, OSError, EOFError, zlib.error) as error:
        return [str(error)]
    return []


def main(folder):
    folder = Path(folder)
    damaged = {}
    chunks = 0

    regions = sorted(folder.rglob("r.*.*.mca"))
    for path in regions:
        count, problems = check_region(path)
        chunks += count
        if problems:
            damaged[path] = problems

    levels = sorted(folder.rglob("level.dat"))
    # players/data in new Minecraft versions, playerdata in older ones
    players = sorted(folder.rglob("players/data/*.dat")) + sorted(folder.rglob("playerdata/*.dat"))
    for path in levels + players:
        if problems := check_dat(path):
            damaged[path] = problems

    for path, problems in damaged.items():
        for problem in problems[:5]:
            print(f"DAMAGED {path.relative_to(folder)}: {problem}")
        if len(problems) > 5:
            print(f"DAMAGED {path.relative_to(folder)}: and {len(problems) - 5} more")

    print(f"{len(damaged)} damaged files; checked {len(regions)} region files, {chunks} chunks, {len(players)} player files")
    if not levels or not chunks:
        print("no world found")
        return 1
    return 1 if damaged else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
