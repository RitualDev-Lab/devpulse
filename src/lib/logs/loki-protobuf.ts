/**
 * Zero-dependency Grafana Loki Snappy block decompressor & `logproto.PushRequest` Protobuf decoder.
 * Preserves full 64-bit nanosecond timestamps via BigInt (`19`-digit ns precision).
 */

export class LokiBinaryLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LokiBinaryLimitError";
  }
}

export interface DecodedLokiProtoStream {
  labels: Record<string, string>;
  entries: Array<{
    timestampNs: string;
    timestampMs: number;
    line: string;
  }>;
}

function readVarint32(buf: Uint8Array, pos: number): { value: number; nextPos: number } {
  let result = 0;
  let shift = 0;
  let p = pos;
  while (p < buf.length && shift < 35) {
    const b = buf[p++];
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) {
      return { value: result >>> 0, nextPos: p };
    }
    shift += 7;
  }
  throw new Error("Malformed varint in binary Loki payload");
}

const BIG_ZERO = BigInt(0);
const BIG_SEVEN = BigInt(7);
const BIG_SIXTY_THREE = BigInt(63);
const BIG_SIXTY_FOUR = BigInt(64);
const BIG_SEVENTY = BigInt(70);
const BIG_ONE = BigInt(1);
const BIG_0X7F = BigInt(0x7f);
const BIG_0X80 = BigInt(0x80);
const BIG_1E6 = BigInt(1_000_000);
const BIG_1E9 = BigInt(1_000_000_000);

function readVarintBigInt(buf: Uint8Array, pos: number): { value: bigint; nextPos: number } {
  let result = BIG_ZERO;
  let shift = BIG_ZERO;
  let p = pos;
  while (p < buf.length && shift < BIG_SEVENTY) {
    const b = buf[p++];
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) {
      // Sign-extend 64-bit two's complement
      if (result & (BIG_ONE << BIG_SIXTY_THREE)) {
        result -= BIG_ONE << BIG_SIXTY_FOUR;
      }
      return { value: result, nextPos: p };
    }
    shift += BIG_SEVEN;
  }
  void BIG_0X7F;
  void BIG_0X80;
  throw new Error("Malformed 64-bit varint in Loki protobuf");
}

function skipProtoField(buf: Uint8Array, pos: number, wireType: number): number {
  switch (wireType) {
    case 0:
      return readVarintBigInt(buf, pos).nextPos;
    case 1:
      return pos + 8;
    case 2: {
      const { value: len, nextPos } = readVarint32(buf, pos);
      return nextPos + len;
    }
    case 5:
      return pos + 4;
    default:
      throw new Error(`Unsupported protobuf wireType ${wireType}`);
  }
}

/**
 * Decompresses raw Snappy block bytes (Loki `application/x-protobuf` framing).
 * Enforces strict `maxOutputBytes` before allocating output memory (prevents Snappy bombs).
 */
export function decompressSnappyBlock(input: Uint8Array, maxOutputBytes = 4 * 1024 * 1024): Uint8Array {
  if (input.length === 0) return new Uint8Array(0);
  const { value: uncompressedLen, nextPos } = readVarint32(input, 0);
  if (uncompressedLen > maxOutputBytes) {
    throw new LokiBinaryLimitError(
      `Snappy uncompressed length (${uncompressedLen} bytes) exceeds limit (${maxOutputBytes} bytes).`
    );
  }

  const out = new Uint8Array(uncompressedLen);
  let inPos = nextPos;
  let outPos = 0;

  while (inPos < input.length) {
    const tag = input[inPos++];
    const tagType = tag & 0x03;

    if (tagType === 0) {
      let litLen = (tag >> 2) + 1;
      if (litLen > 60) {
        const extraBytes = litLen - 60;
        if (inPos + extraBytes > input.length) throw new Error("Truncated Snappy literal length");
        litLen = 1;
        for (let i = 0; i < extraBytes; i++) {
          litLen += input[inPos++] << (i * 8);
        }
      }
      if (inPos + litLen > input.length || outPos + litLen > uncompressedLen) {
        throw new Error("Invalid Snappy literal bounds");
      }
      out.set(input.subarray(inPos, inPos + litLen), outPos);
      inPos += litLen;
      outPos += litLen;
    } else {
      let copyLen: number;
      let offset: number;
      if (tagType === 1) {
        if (inPos >= input.length) throw new Error("Truncated Snappy copy-1");
        copyLen = ((tag >> 2) & 0x07) + 4;
        offset = ((tag & 0xe0) << 3) | input[inPos++];
      } else if (tagType === 2) {
        if (inPos + 2 > input.length) throw new Error("Truncated Snappy copy-2");
        copyLen = (tag >> 2) + 1;
        offset = input[inPos++] | (input[inPos++] << 8);
      } else {
        if (inPos + 4 > input.length) throw new Error("Truncated Snappy copy-4");
        copyLen = (tag >> 2) + 1;
        offset =
          (input[inPos++] |
            (input[inPos++] << 8) |
            (input[inPos++] << 16) |
            (input[inPos++] << 24)) >>>
          0;
      }

      if (offset <= 0 || offset > outPos || outPos + copyLen > uncompressedLen) {
        throw new Error("Invalid Snappy copy offset/length");
      }
      for (let i = 0; i < copyLen; i++) {
        out[outPos] = out[outPos - offset];
        outPos++;
      }
    }
  }

  if (outPos !== uncompressedLen) {
    throw new Error("Truncated Snappy stream");
  }
  return out;
}

/** Parses Loki LogQL label set syntax (`{app="web", env="prod"}`) into a plain record. */
export function parseLokiLabelString(raw: string): Record<string, string> {
  const labels: Record<string, string> = {};
  const trimmed = raw.trim().replace(/^\{/, "").replace(/\}$/, "");
  const pairRegex = /([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*"((?:\\.|[^"\\])*)"/g;
  let match: RegExpExecArray | null;
  while ((match = pairRegex.exec(trimmed)) !== null) {
    labels[match[1]] = match[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return labels;
}

function decodeProtoTimestamp(buf: Uint8Array): { timestampNs: string; timestampMs: number } {
  let seconds = BIG_ZERO;
  let nanos = BIG_ZERO;
  let pos = 0;

  while (pos < buf.length) {
    const tag = readVarint32(buf, pos);
    pos = tag.nextPos;
    const fieldNo = tag.value >>> 3;
    const wireType = tag.value & 0x07;

    if (fieldNo === 1 && wireType === 0) {
      const val = readVarintBigInt(buf, pos);
      seconds = val.value;
      pos = val.nextPos;
    } else if (fieldNo === 2 && wireType === 0) {
      const val = readVarintBigInt(buf, pos);
      nanos = val.value;
      pos = val.nextPos;
    } else {
      pos = skipProtoField(buf, pos, wireType);
    }
  }

  const totalNs = seconds * BIG_1E9 + nanos;
  return {
    timestampNs: totalNs.toString(),
    timestampMs: Number(totalNs / BIG_1E6),
  };
}

function decodeProtoEntry(buf: Uint8Array, nowMs: number): { timestampNs: string; timestampMs: number; line: string } {
  let ts: { timestampNs: string; timestampMs: number } | null = null;
  let line = "";
  let pos = 0;
  const decoder = new TextDecoder();

  while (pos < buf.length) {
    const tag = readVarint32(buf, pos);
    pos = tag.nextPos;
    const fieldNo = tag.value >>> 3;
    const wireType = tag.value & 0x07;

    if (fieldNo === 1 && wireType === 2) {
      const len = readVarint32(buf, pos);
      pos = len.nextPos;
      ts = decodeProtoTimestamp(buf.subarray(pos, pos + len.value));
      pos += len.value;
    } else if (fieldNo === 2 && wireType === 2) {
      const len = readVarint32(buf, pos);
      pos = len.nextPos;
      line = decoder.decode(buf.subarray(pos, pos + len.value));
      pos += len.value;
    } else {
      pos = skipProtoField(buf, pos, wireType);
    }
  }

  return {
    timestampNs: ts?.timestampNs || (BigInt(nowMs) * BIG_1E6).toString(),
    timestampMs: ts?.timestampMs ?? nowMs,
    line,
  };
}

function decodeProtoStream(buf: Uint8Array, nowMs: number): DecodedLokiProtoStream {
  let labels: Record<string, string> = {};
  const entries: DecodedLokiProtoStream["entries"] = [];
  let pos = 0;
  const decoder = new TextDecoder();

  while (pos < buf.length) {
    const tag = readVarint32(buf, pos);
    pos = tag.nextPos;
    const fieldNo = tag.value >>> 3;
    const wireType = tag.value & 0x07;

    if (fieldNo === 1 && wireType === 2) {
      const len = readVarint32(buf, pos);
      pos = len.nextPos;
      labels = parseLokiLabelString(decoder.decode(buf.subarray(pos, pos + len.value)));
      pos += len.value;
    } else if (fieldNo === 2 && wireType === 2) {
      const len = readVarint32(buf, pos);
      pos = len.nextPos;
      entries.push(decodeProtoEntry(buf.subarray(pos, pos + len.value), nowMs));
      pos += len.value;
    } else {
      pos = skipProtoField(buf, pos, wireType);
    }
  }

  return { labels, entries };
}

/**
 * Decodes `logproto.PushRequest` bytes (with optional Snappy decompression) into streams + BigInt ns timestamps.
 */
export function decodeLokiPushProtobuf(
  rawBytes: Uint8Array,
  options?: { snappy?: boolean; maxDecompressedBytes?: number }
): { streams: Array<{ stream: Record<string, string>; values: Array<[string, string]> }> } {
  const maxBytes = options?.maxDecompressedBytes ?? 4 * 1024 * 1024;
  let protoBytes = rawBytes;

  if (options?.snappy !== false) {
    try {
      protoBytes = decompressSnappyBlock(rawBytes, maxBytes);
    } catch (err) {
      if (err instanceof LokiBinaryLimitError) throw err;
      // Fallback: if caller explicitly sent uncompressed protobuf bytes without snappy framing
      if (options?.snappy === true) throw err;
      protoBytes = rawBytes;
    }
  }

  const nowMs = Date.now();
  const streams: Array<{ stream: Record<string, string>; values: Array<[string, string]> }> = [];
  let pos = 0;

  while (pos < protoBytes.length) {
    const tag = readVarint32(protoBytes, pos);
    pos = tag.nextPos;
    const fieldNo = tag.value >>> 3;
    const wireType = tag.value & 0x07;

    if (fieldNo === 1 && wireType === 2) {
      const len = readVarint32(protoBytes, pos);
      pos = len.nextPos;
      const decoded = decodeProtoStream(protoBytes.subarray(pos, pos + len.value), nowMs);
      pos += len.value;
      streams.push({
        stream: decoded.labels,
        values: decoded.entries.map((e) => [e.timestampNs, e.line]),
      });
    } else {
      pos = skipProtoField(protoBytes, pos, wireType);
    }
  }

  return { streams };
}
