import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";

export function getCopilotHome(overrideHome) {
  return overrideHome || process.env.COPILOT_HOME || path.join(os.homedir(), ".copilot");
}

export function getEvoHome(overrideHome, copilotHome) {
  return overrideHome || process.env.COPILOT_EVO_HOME || path.join(getCopilotHome(copilotHome), "evo");
}

export function getSessionStateDir(overrideDir, copilotHome) {
  return overrideDir || path.join(getCopilotHome(copilotHome), "session-state");
}

export function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export function parseSimpleYamlMap(raw) {
  const map = {};
  for (const line of String(raw || "").split(/\r?\n/)) {
    const match = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!match) continue;
    const key = match[1].trim();
    let val = match[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    map[key] = val;
  }
  return map;
}

export function normalizeRepoSlug(raw) {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "*" || trimmed.toLowerCase() === "global") return "";
  const cleaned = trimmed
    .replace(/^https?:\/\/(?:[^@/\s]+@)?[^/\s]+\//i, "")
    .replace(/^git@[^:\s]+:/i, "")
    .replace(/^ssh:\/\/(?:[^@/\s]+@)?[^/\s]+\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleaned) ? cleaned : "";
}

export function detectRepoSlug(workingDirectory) {
  if (!workingDirectory || !fs.existsSync(workingDirectory)) return "";
  try {
    const remote = execFileSync("git", ["-C", workingDirectory, "config", "--get", "remote.origin.url"], {
      encoding: "utf8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return normalizeRepoSlug(remote);
  } catch {
    return "";
  }
}

export function slugify(text, maxLen = 48) {
  const base = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!base) return "item";
  return base.slice(0, maxLen).replace(/-+$/g, "") || "item";
}

const NAMED_HTML_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeHtmlEntities(text) {
  if (typeof text !== "string" || !text.includes("&")) return String(text || "");
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, body) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    return NAMED_HTML_ENTITIES[body] ?? full;
  });
}

export function parseFrontmatter(markdown) {
  const raw = String(markdown || "");
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/);
  if (!match) return { frontmatter: {}, body: raw, hasFrontmatter: false };
  const frontmatter = {};
  const lines = match[1].split(/\r?\n/);
  let currentKey = "";
  let blockLines = null;
  const flushBlock = () => {
    if (currentKey && blockLines) {
      frontmatter[currentKey] = blockLines.join("\n").trim();
    }
    currentKey = "";
    blockLines = null;
  };
  for (const line of lines) {
    if (blockLines && (/^[ \t]+/.test(line) || line.trim() === "")) {
      blockLines.push(line.replace(/^[ \t]{2}/, ""));
      continue;
    }
    flushBlock();
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim();
    let val = kv[2].trim();
    if (val === "|" || val === ">" || val === "|-" || val === ">-") {
      currentKey = key;
      blockLines = [];
      continue;
    }
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    frontmatter[key] = val;
  }
  flushBlock();
  return { frontmatter, body: match[2], hasFrontmatter: true };
}

export function safeResolveInside(rootDir, relativePath) {
  if (!rootDir || typeof relativePath !== "string" || !relativePath.trim()) return null;
  const normalizedRel = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalizedRel || normalizedRel.split("/").some((seg) => !seg || seg === "." || seg === "..")) {
    return null;
  }
  const absRoot = path.resolve(rootDir);
  const absTarget = path.resolve(absRoot, normalizedRel);
  const rel = path.relative(absRoot, absTarget);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return absTarget;
}

export function runExecFile(cmd, args, { cwd, timeout = 30000, env } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      {
        cwd,
        timeout,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...(env || {}) },
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || "").trim() || err.message;
          reject(new Error(detail));
        } else {
          resolve(String(stdout || "").trim());
        }
      }
    );
  });
}

export function tokenizeForSimilarity(text) {
  const stop = new Set([
    "the", "and", "for", "with", "that", "this", "from", "when", "into", "your", "must",
    "should", "always", "never", "use", "using", "all", "are", "not", "can", "have",
  ]);
  const tokens = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9_./-]+/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[./-]+|[./-]+$/g, ""))
    .filter((w) => w.length >= 3 && !stop.has(w));
  return new Set(tokens);
}

export function jaccardOverlap(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let common = 0;
  for (const tok of setA) {
    if (setB.has(tok)) common++;
  }
  const union = setA.size + setB.size - common;
  return union > 0 ? common / union : 0;
}
