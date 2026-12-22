import { readdirSync, readFileSync, writeFileSync } from "node:fs";

// Calling-code table from RULES.txt: [code, trunk0?, national-length bitmask]
// bit n set => national number may have n digits.
const T: [number, number, number][] = [
  [1,0,1<<10],[20,1,(1<<8)|(1<<9)|(1<<10)],[27,1,1<<9],[30,0,1<<10],
  [31,1,1<<9],[32,1,(1<<8)|(1<<9)],[33,1,1<<9],[34,0,1<<9],
  [39,0,(1<<6)|(1<<7)|(1<<8)|(1<<9)|(1<<10)|(1<<11)],[40,1,1<<9],
  [41,1,1<<9],[44,1,(1<<9)|(1<<10)],[45,0,1<<8],[46,1,(1<<7)|(1<<8)|(1<<9)],
  [47,0,1<<8],[48,0,1<<9],[49,1,(1<<6)|(1<<7)|(1<<8)|(1<<9)|(1<<10)|(1<<11)],
  [51,1,(1<<8)|(1<<9)],[52,0,1<<10],[55,1,(1<<10)|(1<<11)],[56,0,1<<9],
  [60,1,(1<<8)|(1<<9)|(1<<10)],[61,1,1<<9],[64,1,(1<<8)|(1<<9)|(1<<10)],
  [65,0,1<<8],[66,1,(1<<8)|(1<<9)],[81,1,(1<<9)|(1<<10)],
  [82,1,(1<<8)|(1<<9)|(1<<10)],[84,1,(1<<9)|(1<<10)],[86,1,(1<<10)|(1<<11)],
  [90,1,1<<10],[91,1,1<<10],[92,1,(1<<9)|(1<<10)],[94,1,1<<9],
  [212,1,1<<9],[234,1,(1<<8)|(1<<10)],[254,1,1<<9],[351,0,1<<9],
  [353,1,(1<<7)|(1<<8)|(1<<9)],[380,1,1<<9],[420,0,1<<9],[852,0,1<<8],
  [886,1,(1<<8)|(1<<9)],[966,1,1<<9],[971,1,(1<<8)|(1<<9)],[972,1,(1<<8)|(1<<9)],
];
// packed: codeLen | trunk<<2 | mask<<3 ; keyed by numeric code (<=972)
const TAB = new Int32Array(1000);
for (const [code, trunk, mask] of T) {
  const len = code < 10 ? 1 : code < 100 ? 2 : 3;
  TAB[code] = len | (trunk << 2) | (mask << 3);
}
const INV = [73, 78, 86, 65, 76, 73, 68]; // INVALID

function lower(c: number): number { return c >= 65 && c <= 90 ? c + 32 : c; }

// Validate extension tail starting at i (first letter or #), line end e.
// Returns true if tail is a well-formed extension.
function extOk(b: Uint8Array, i: number, e: number): boolean {
  let j = i;
  const c = b[j];
  if (c === 35) { // #
    j++;
  } else if (lower(c) === 120) { // x
    j++;
  } else if (lower(c) === 101) { // e...
    // ext | ext. | extension
    if (j + 2 >= e || lower(b[j + 1]) !== 120 || lower(b[j + 2]) !== 116) return false;
    if (j + 8 < e + 1 && j + 9 <= e &&
        lower(b[j + 3]) === 101 && lower(b[j + 4]) === 110 &&
        lower(b[j + 5]) === 115 && lower(b[j + 6]) === 105 &&
        lower(b[j + 7]) === 111 && lower(b[j + 8]) === 110) {
      j += 9; // extension
    } else {
      j += 3; // ext
      if (j < e && b[j] === 46) j++; // ext.
    }
  } else return false;
  while (j < e && (b[j] === 32 || b[j] === 9)) j++;
  let d = 0;
  while (j < e && b[j] >= 48 && b[j] <= 57) { j++; d++; }
  if (d < 1 || d > 6) return false;
  while (j < e && (b[j] === 32 || b[j] === 9)) j++;
  return j === e;
}

const dig = new Uint8Array(64);

// Process one line b[s..e), write answer + LF into out at o, return new o.
function line(b: Uint8Array, s: number, e: number, out: Uint8Array, o: number): number {
  if (e > s && b[e - 1] === 13) e--; // CR of CRLF
  // Step 1: extension tail
  let numEnd = e;
  for (let i = s; i < e; i++) {
    const c = b[i];
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 35) {
      if (!extOk(b, i, e)) return putInv(out, o);
      numEnd = i;
      break;
    }
  }
  // Step 2: characters
  let n = 0, plus = 0;
  for (let i = s; i < numEnd; i++) {
    const c = b[i];
    if (c >= 48 && c <= 57) dig[n++] = c - 48;
    else if (c === 43) { if (plus || n > 0) return putInv(out, o); plus = 1; }
    else if (c === 32 || c === 9 || c === 45 || c === 46 || c === 47 || c === 40 || c === 41) { /* noise */ }
    else return putInv(out, o);
  }
  if (n === 0) return putInv(out, o);
  // Step 3: international prefix
  let start = 0;
  if (!plus) {
    if (dig[0] === 0 && n >= 2 && dig[1] === 0) start = 2;
    else if (dig[0] === 0 && n >= 3 && dig[1] === 1 && dig[2] === 1) start = 3;
    else if (dig[0] === 0) return putInv(out, o);
    else if (n === 10 && dig[0] >= 2) { // North American national
      out[o++] = 43; out[o++] = 49;
      for (let i = 0; i < 10; i++) out[o++] = 48 + dig[i];
      out[o++] = 10;
      return o;
    }
  }
  // Step 4: calling code (try 1, 2, 3 digits; no code prefixes another)
  const rem = n - start;
  let packed = 0, codeLen = 0, code = 0;
  if (rem >= 1 && TAB[dig[start]]) { code = dig[start]; codeLen = 1; }
  else if (rem >= 2 && dig[start] !== 0 && TAB[dig[start] * 10 + dig[start + 1]]) { code = dig[start] * 10 + dig[start + 1]; codeLen = 2; }
  else if (rem >= 3 && dig[start] !== 0 && TAB[dig[start] * 100 + dig[start + 1] * 10 + dig[start + 2]]) {
    code = dig[start] * 100 + dig[start + 1] * 10 + dig[start + 2]; codeLen = 3;
  } else return putInv(out, o);
  packed = TAB[code];
  let nat = start + codeLen;
  // Step 5: trunk prefix
  if ((packed & 4) && nat < n && dig[nat] === 0) nat++;
  // Step 6: national number
  const natLen = n - nat;
  if (!((packed >> 3) & (1 << natLen))) return putInv(out, o);
  if (dig[nat] === 0 && code !== 39) return putInv(out, o);
  if (code === 1 && dig[nat] < 2) return putInv(out, o);
  // Step 7: answer
  out[o++] = 43;
  for (let i = start; i < start + codeLen; i++) out[o++] = 48 + dig[i];
  for (let i = nat; i < n; i++) out[o++] = 48 + dig[i];
  out[o++] = 10;
  return o;
}

function putInv(out: Uint8Array, o: number): number {
  for (let i = 0; i < 7; i++) out[o++] = INV[i];
  out[o++] = 10;
  return o;
}

export function run(input: string): string {
  const b = Buffer.from(input, "utf8");
  return Buffer.from(processBytes(b)).toString("utf8");
}

function processBytes(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length * 8 + 64);
  let o = 0, s = 0;
  for (let i = 0; i < b.length; i++) {
    if (b[i] === 10) { o = line(b, s, i, out, o); s = i + 1; }
  }
  if (s < b.length) o = line(b, s, b.length, out, o);
  return out.subarray(0, o);
}

const argv1 = process.argv[1] || "";
if (argv1.endsWith("main.ts") || argv1.endsWith("main.mjs")) {
  const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  const name = readdirSync(inDir)[0];
  const data = readFileSync(inDir + "/" + name);
  const outName = name.endsWith(".in") ? name.slice(0, -3) + ".out" : name + ".out";
  writeFileSync(outDir + "/" + outName, processBytes(data));
}
