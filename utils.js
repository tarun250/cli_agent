const fs = require("fs");
const path = require("path");

const COLORS = {
  reset: "\x1b[0m",
  cyan: "\x1b[36m",
  yellow: "\x1b[33m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  gray: "\x1b[90m",
};

function color(text, name) {
  const code = COLORS[name] || "";
  return `${code}${text}${COLORS.reset}`;
}

function logInfo(msg) {
  console.log(color(msg, "cyan"));
}

function logWarn(msg) {
  console.log(color(msg, "yellow"));
}

function logSuccess(msg) {
  console.log(color(msg, "green"));
}

function logError(msg) {
  console.error(color(msg, "red"));
}

function logMuted(msg) {
  console.log(color(msg, "gray"));
}

function ensureDirSync(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeFileSafe(baseDir, relativePath, content) {
  const safePath = sanitizeRelativePath(relativePath);
  const fullPath = path.join(baseDir, safePath);
  ensureDirSync(path.dirname(fullPath));
  fs.writeFileSync(fullPath, content, "utf8");
  return fullPath;
}

function readFileSafe(baseDir, relativePath) {
  const safePath = sanitizeRelativePath(relativePath);
  const fullPath = path.join(baseDir, safePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File does not exist: ${safePath}`);
  }
  return fs.readFileSync(fullPath, "utf8");
}

function sanitizeRelativePath(filePath) {
  if (!filePath || typeof filePath !== "string") {
    throw new Error("Invalid file_path.");
  }

  const normalized = path.normalize(filePath).replace(/^([/\\])+/, "");
  if (normalized.includes("..")) {
    throw new Error("Path traversal is not allowed.");
  }
  return normalized;
}

function extractJsonObject(text) {
  if (!text || typeof text !== "string") {
    throw new Error("Model output was empty.");
  }

  const fencedMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : text.trim();

  try {
    return JSON.parse(candidate);
  } catch (_) {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      const sliced = candidate.slice(start, end + 1);
      return JSON.parse(sliced);
    }
    throw new Error("Failed to parse JSON.");
  }
}

function nowIso() {
  return new Date().toISOString();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  logInfo,
  logWarn,
  logSuccess,
  logError,
  logMuted,
  ensureDirSync,
  writeFileSafe,
  readFileSafe,
  extractJsonObject,
  nowIso,
  sleep,
};
