// agent2api-bun-shim.mjs — Bun API + fetch compatibility layer for Node.js on iOS.
// Loaded via `node --import file://.../agent2api-bun-shim.mjs` by agent2api-bun.
//
// Why this exists (same reasons as Magpie's shim.mjs):
//   1) Node 22's built-in fetch is undici, which instantiates WebAssembly and
//      dies on iOS with "WebAssembly.instantiate(): Out of memory". Replace it
//      with a pure node:http/https implementation. (Agent2API's script host
//      later installs its own RPC fetch on top of this, which is fine.)
//   2) Agent2API plugin code expects Bun.* globals (spawn/which/resolveSync/$).
import { spawn as nodeSpawn, spawnSync as nodeSpawnSync, exec as nodeExec } from "node:child_process";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Buffer } from "node:buffer";
import { URL } from "node:url";

const BUN_VERSION = "1.4.2";
const G = globalThis;

/* ───────── RootHide / rootless bootstrap helpers ─────────
 * This process runs in the "real" iOS filesystem view on RootHide: /bin and
 * /usr/bin do not exist, Procursus tools live under
 * <jbroot>/usr/bin (e.g. <jbroot>/bin/sh). Derive the bootstrap root from
 * process.execPath so shell / PATH lookups work.
 */
function detectRoot() {
  const m = /^(.*\.jbroot-[^/]+)/.exec(process.execPath || "");
  if (m && fs.existsSync(m[1])) return m[1];
  if (fs.existsSync("/var/jb/usr/bin")) return "/var/jb";
  return "";
}
const JBROOT = detectRoot();

function jbrootBinDirs() {
  if (!JBROOT) return [];
  const dirs = [path.join(JBROOT, "usr/local/bin"), path.join(JBROOT, "usr/bin"), path.join(JBROOT, "bin")];
  return dirs.filter((d) => {
    try {
      return fs.statSync(d).isDirectory();
    } catch {
      return false;
    }
  });
}

function defaultPath() {
  const dirs = jbrootBinDirs();
  const inherited = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);
  return [...new Set([...dirs, ...inherited])].join(path.delimiter);
}

function defaultEnv() {
  const env = { ...process.env };
  env.PATH = defaultPath();
  return env;
}

function shellPath() {
  const cands = ["/bin/sh", "/usr/bin/sh"];
  for (const d of jbrootBinDirs()) cands.push(path.join(d, "sh"));
  for (const c of cands) {
    try {
      fs.accessSync(c, fs.constants.X_OK);
      if (fs.statSync(c).isFile()) return c;
    } catch {}
  }
  return "/bin/sh";
}

/* ───────── Bun.which / Bun.resolveSync ───────── */

function bunWhich(cmd, opts = {}) {
  if (!cmd) return null;
  const name = String(cmd);
  const cwd = opts.cwd || process.cwd();
  const PATH = [...jbrootBinDirs(), ...String(opts.PATH || process.env.PATH || "").split(path.delimiter)];
  const tryDir = (dir) => {
    if (!dir) return null;
    const p = path.resolve(cwd, dir, name);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      const st = fs.statSync(p);
      if (st.isFile()) return p;
    } catch {}
    return null;
  };
  if (name.includes("/")) return tryDir("");
  for (const dir of PATH) {
    if (!dir) continue;
    const hit = tryDir(dir);
    if (hit) return hit;
  }
  return null;
}

function bunResolveSync(spec, dir) {
  const base = dir || process.cwd();
  const req = createRequire(path.join(base, "__agent2api_noop.js"));
  return req.resolve(String(spec));
}

/* ───────── Bun.spawn / Bun.spawnSync ───────── */

function pickStdio(v, dflt) {
  if (v === "pipe") return "pipe";
  if (v === "ignore") return "ignore";
  if (v === "inherit") return "inherit";
  if (v === undefined || v === null) return dflt;
  return "pipe";
}

function normalizeCmd(cmd, opts) {
  let argv;
  let o = { ...(opts || {}) };
  if (cmd && !Array.isArray(cmd) && typeof cmd === "object") {
    o = { ...cmd, ...(opts || {}) };
    if (Array.isArray(o.cmd)) argv = o.cmd.map(String);
    else argv = o.cmd === undefined || o.cmd === null ? [] : [String(o.cmd)];
    if (Array.isArray(o.args)) argv = argv.concat(o.args.map(String));
  } else if (Array.isArray(cmd)) {
    argv = cmd.map(String);
  } else {
    argv = [String(cmd)];
  }
  return { argv, o };
}

function wrapSpawn(cmd, opts = {}) {
  const { argv, o } = normalizeCmd(cmd, opts);
  const child = nodeSpawn(argv[0], argv.slice(1), {
    cwd: o.cwd || process.cwd(),
    env: o.env || defaultEnv(),
    stdio: [pickStdio(o.stdin, "pipe"), pickStdio(o.stdout, "pipe"), pickStdio(o.stderr, "pipe")],
    windowsHide: true,
  });
  let resolveExited;
  const exited = new Promise((resolve) => {
    resolveExited = resolve;
  });
  let settled = false;
  const finish = (code, err) => {
    if (settled) return;
    settled = true;
    resolveExited(code);
    try {
      if (typeof o.onExit === "function") o.onExit(err || null, err ? null : code);
    } catch {}
  };
  child.on("exit", (code, signal) => finish(code == null ? (signal ? 128 : 1) : code));
  child.on("error", (err) => finish(127, err));
  return {
    pid: child.pid,
    exited,
    stdout: child.stdout ? Readable.toWeb(child.stdout) : undefined,
    stderr: child.stderr ? Readable.toWeb(child.stderr) : undefined,
    stdin: child.stdin || undefined,
    kill(sig) {
      try {
        child.kill(sig);
      } catch {}
    },
    ref() {
      try {
        child.ref();
      } catch {}
    },
    unref() {
      try {
        child.unref();
      } catch {}
    },
  };
}

function wrapSpawnSync(cmd, opts = {}) {
  const { argv, o } = normalizeCmd(cmd, opts);
  const r = nodeSpawnSync(argv[0], argv.slice(1), {
    cwd: o.cwd || process.cwd(),
    env: o.env || defaultEnv(),
    stdio: [pickStdio(o.stdin, "pipe"), pickStdio(o.stdout, "pipe"), pickStdio(o.stderr, "pipe")],
    input: o.input,
    timeout: o.timeout,
    windowsHide: true,
  });
  const stdout = Buffer.isBuffer(r.stdout) ? r.stdout : Buffer.from(r.stdout || "");
  const stderr = Buffer.isBuffer(r.stderr) ? r.stderr : Buffer.from(r.stderr || "");
  let exitCode;
  if (r.error) exitCode = r.error.code === "ENOENT" ? 127 : 1;
  else if (r.status === null || r.status === undefined) exitCode = r.signal ? 128 : 1;
  else exitCode = r.status;
  return {
    exitCode,
    signalCode: r.signal || null,
    stdout,
    stderr,
    success: !r.error && r.status === 0,
  };
}

/* ───────── Bun.$ (small tagged-template shell) ───────── */

function shellQuote(value) {
  const s = value === undefined || value === null ? "" : String(value);
  if (s === "") return "''";
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s)) return s;
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

function buildTemplateCommand(parts, values) {
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    out += parts[i];
    if (i < values.length) {
      const v = values[i];
      if (Array.isArray(v)) out += v.map(shellQuote).join(" ");
      else out += shellQuote(v);
    }
  }
  return out;
}

function makeShell(command, options = {}) {
  const opts = {
    cwd: options.cwd,
    env: options.env,
    nothrow: !!options.nothrow,
  };
  let runPromise = null;
  const run = () => {
    if (!runPromise) {
      runPromise = new Promise((resolve, reject) => {
        nodeExec(
          command,
          {
            cwd: opts.cwd || process.cwd(),
            env: opts.env || defaultEnv(),
            shell: shellPath(),
            maxBuffer: 32 * 1024 * 1024,
            encoding: "buffer",
          },
          (error, stdout, stderr) => {
            const outBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || "");
            const errBuf = Buffer.isBuffer(stderr) ? stderr : Buffer.from(stderr || "");
            const exitCode = error ? (typeof error.code === "number" ? error.code : 1) : 0;
            const output = {
              stdout: outBuf,
              stderr: errBuf,
              exitCode,
              text: () => outBuf.toString("utf8").replace(/\r?\n$/, ""),
              json: () => JSON.parse(outBuf.toString("utf8")),
            };
            if (error && !opts.nothrow) {
              const e = new Error(error.message || "command failed");
              e.exitCode = exitCode;
              e.stdout = outBuf;
              e.stderr = errBuf;
              reject(e);
            } else {
              resolve(output);
            }
          }
        );
      });
    }
    return runPromise;
  };
  const api = {
    then(onFulfilled, onRejected) {
      return run().then(onFulfilled, onRejected);
    },
    catch(onRejected) {
      return run().catch(onRejected);
    },
    finally(onFinally) {
      return run().finally(onFinally);
    },
    text() {
      return run().then((o) => o.stdout.toString("utf8").replace(/\r?\n$/, ""));
    },
    json() {
      return run().then((o) => JSON.parse(o.stdout.toString("utf8")));
    },
    quiet() {
      return api;
    },
    nothrow() {
      opts.nothrow = true;
      return api;
    },
    cwd(dir) {
      opts.cwd = dir;
      return api;
    },
    env(envObj) {
      opts.env = { ...process.env, ...(envObj || {}) };
      return api;
    },
  };
  return api;
}

function bunDollar(arg, ...values) {
  if (Array.isArray(arg) && Array.isArray(arg.raw)) {
    return makeShell(buildTemplateCommand(arg, values));
  }
  if (Array.isArray(arg)) {
    return makeShell(arg.map(shellQuote).join(" "));
  }
  return makeShell(String(arg));
}

/* ───────── pure node:http/https fetch (replaces undici) ───────── */

function abortError(signal) {
  if (signal && signal.reason instanceof Error) return signal.reason;
  return new Error("The operation was aborted");
}

function headersToObject(headers) {
  const h = headers instanceof Headers ? headers : new Headers(headers || {});
  const out = {};
  h.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

async function normalizeBody(body) {
  if (body === undefined || body === null) return undefined;
  if (typeof body === "string") return Buffer.from(body);
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(new Uint8Array(body));
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
    return Buffer.from(body.toString());
  }
  try {
    return Buffer.from(await new Response(body).arrayBuffer());
  } catch {
    return Buffer.from(String(body));
  }
}

function requestOnce(url, method, headerObj, bodyBuf, signal, redirects) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(abortError(signal));
      return;
    }
    let u;
    try {
      u = new URL(url);
    } catch {
      reject(new TypeError("Failed to parse URL from " + url));
      return;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      reject(new TypeError("Unsupported protocol: " + u.protocol));
      return;
    }
    const mod = u.protocol === "https:" ? httpsRequest : httpRequest;
    const reqOptions = { method, headers: headerObj };
    if (signal) reqOptions.signal = signal;
    const req = mod(u, reqOptions, (res) => {
      const status = res.statusCode || 0;
      const location = res.headers.location;
      if (
        location &&
        redirects < 20 &&
        (status === 301 || status === 302 || status === 303 || status === 307 || status === 308)
      ) {
        res.resume();
        let nextUrl;
        try {
          nextUrl = new URL(location, u).toString();
        } catch {
          reject(new TypeError("Invalid redirect URL"));
          return;
        }
        let nextMethod = method;
        let nextBody = bodyBuf;
        if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
          nextMethod = "GET";
          nextBody = undefined;
        }
        const nextHeaders = { ...headerObj };
        if (new URL(nextUrl).host !== u.host) {
          delete nextHeaders.authorization;
          delete nextHeaders.cookie;
        }
        if (nextMethod === "GET") {
          delete nextHeaders["content-type"];
          delete nextHeaders["content-length"];
        }
        resolve(requestOnce(nextUrl, nextMethod, nextHeaders, nextBody, signal, redirects + 1));
        return;
      }
      let stream = res;
      const enc = String(res.headers["content-encoding"] || "").toLowerCase();
      if (enc === "gzip" || enc === "x-gzip") stream = res.pipe(zlib.createGunzip());
      else if (enc === "deflate") stream = res.pipe(zlib.createInflate());
      else if (enc === "br") stream = res.pipe(zlib.createBrotliDecompress());
      const resHeaders = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (v === undefined || v === null) continue;
        if (k === "content-encoding" || k === "content-length" || k === "transfer-encoding") continue;
        if (Array.isArray(v)) {
          for (const item of v) resHeaders.append(k, String(item));
        } else {
          resHeaders.append(k, String(v));
        }
      }
      const noBody = method === "HEAD" || status === 101 || status === 204 || status === 205 || status === 304;
      let response;
      try {
        response = new Response(noBody ? null : Readable.toWeb(stream), {
          status: status >= 200 && status <= 599 ? status : 200,
          statusText: res.statusMessage || "",
          headers: resHeaders,
        });
      } catch (e) {
        res.resume();
        reject(e);
        return;
      }
      Object.defineProperty(response, "url", { value: url, configurable: true });
      Object.defineProperty(response, "redirected", { value: redirects > 0, configurable: true });
      resolve(response);
    });
    req.on("error", (err) => {
      if (signal && signal.aborted) reject(abortError(signal));
      else reject(Object.assign(new TypeError("fetch failed"), { cause: err }));
    });
    if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
    req.end();
  });
}

async function fetchFallback(input, init = {}) {
  const reqInput = typeof Request !== "undefined" && input instanceof Request ? input : null;
  const url = reqInput ? reqInput.url : String(input);
  const method = String((init && init.method) || (reqInput && reqInput.method) || "GET").toUpperCase();
  const headers = new Headers((init && init.headers) || (reqInput && reqInput.headers) || undefined);
  if (!headers.has("accept-encoding")) headers.set("accept-encoding", "gzip, deflate, br");
  const signal = (init && init.signal) || (reqInput && reqInput.signal) || null;
  let body = init && init.body !== undefined ? init.body : undefined;
  if (body === undefined && reqInput && method !== "GET" && method !== "HEAD") {
    try {
      body = Buffer.from(await reqInput.clone().arrayBuffer());
    } catch {}
  }
  const bodyBuf = await normalizeBody(body);
  return requestOnce(url, method, headersToObject(headers), bodyBuf, signal, 0);
}

/* ───────── install globals ───────── */

try {
  G.fetch = Object.assign(fetchFallback, { preconnect() {} });
} catch {}

try {
  if (!G.Bun || typeof G.Bun !== "object") G.Bun = {};
  const B = G.Bun;
  B.version = BUN_VERSION;
  B.which = bunWhich;
  B.resolveSync = bunResolveSync;
  B.spawn = wrapSpawn;
  B.spawnSync = wrapSpawnSync;
  B.$ = bunDollar;
  if (typeof B.gc !== "function") B.gc = function gc() {};
  if (typeof B.inspect !== "function") {
    B.inspect = function inspect(v) {
      try {
        return typeof v === "string" ? v : JSON.stringify(v);
      } catch {
        return String(v);
      }
    };
  }
} catch {}
