require("dotenv").config({ quiet: true });

const path = require("path");
const fs = require("fs");
const readline = require("readline");
const { chatCompletion } = require("./openrouter");
const {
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
} = require("./utils");

const PROJECT_DIR = path.join(process.cwd(), "project");
const HISTORY_DIR = path.join(process.cwd(), ".agent");
const HISTORY_PATH = path.join(HISTORY_DIR, "history.json");
const API_KEY = process.env.OPENROUTER_API_KEY;
const MODEL = process.env.OPENROUTER_MODEL || "openai/gpt-4o-mini";
const MAX_STEPS = Number(process.env.AGENT_MAX_STEPS || 30);
const HISTORY_CONTEXT_LIMIT = Number(process.env.HISTORY_CONTEXT_LIMIT || 1);
const JSON_RETRY_LIMIT = 3;
const QUALITY_MODE = (process.env.QUALITY_MODE || "warn").toLowerCase();

const ACTIONS = new Set(["create_file", "edit_file", "read_file", "finish"]);

const SYSTEM_PROMPT = `
You are an autonomous AI coding agent that builds real projects step by step.

You MUST operate in a strict loop:

1. Think about the task
2. Take ONE action
3. Wait for the result
4. Continue until the task is complete

---

You are ONLY allowed to respond in valid JSON format:

{
"thought": "your reasoning about the next step",
"action": "create_file | edit_file | read_file | finish",
"file_path": "file path if applicable",
"content": "code or text if applicable"
}

---

STRICT RULES:

* NEVER generate the full project in a single step
* ALWAYS perform only ONE action per response
* ALWAYS start by creating index.html
* Then create style.css
* Then create script.js
* After creating all files, you MUST improve them in additional steps before finishing

---

QUALITY REQUIREMENTS:

* The website MUST look like a modern professional landing page
* Follow layout similar to Scaler Academy (hero, navbar, sections, footer)
* Use proper spacing (large sections, padding, margins)
* Use modern UI practices:

  * large headings
  * clean typography
  * card layouts
  * shadows
  * rounded buttons
* DO NOT use placeholders like "Feature 1"
* Write realistic and polished content

---

REFINEMENT REQUIREMENT (VERY IMPORTANT):

* After creating files, you MUST:

  1. Improve CSS styling (spacing, colors, layout)
  2. Improve HTML structure if needed
* Perform AT LEAST 2 edit steps before finishing

---

WHEN TO FINISH:

Only return "finish" if:

* index.html, style.css, and script.js are all created
* The UI is visually polished and complete
* At least 4–5 total steps have been executed

---

GOAL:

Create a fully working, visually appealing landing page that resembles a real product website and opens correctly in a browser.

`.trim();

function createReadlineInterface() {
  return readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
}

function question(rl, prompt) {
  return new Promise((resolve) => rl.question(prompt, resolve));
}

function loadHistory() {
  if (!fs.existsSync(HISTORY_PATH)) {
    return [];
  }
  try {
    return JSON.parse(fs.readFileSync(HISTORY_PATH, "utf8"));
  } catch {
    return [];
  }
}

function saveHistory(history) {
  ensureDirSync(HISTORY_DIR);
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2), "utf8");
}

function normalizeActionPayload(obj) {
  if (!obj || typeof obj !== "object") {
    throw new Error("Invalid JSON payload.");
  }
  const action = String(obj.action || "").trim();
  if (!ACTIONS.has(action)) {
    throw new Error(`Invalid action: ${action}`);
  }
  return {
    thought: String(obj.thought || "").trim(),
    action,
    file_path: String(obj.file_path || "").trim(),
    content: typeof obj.content === "string" ? obj.content : "",
  };
}

function buildConversationMessages(userPrompt, history) {
  const messages = [{ role: "system", content: SYSTEM_PROMPT }];

  const recentHistory = history.slice(-HISTORY_CONTEXT_LIMIT);
  for (const item of recentHistory) {
    messages.push({
      role: "user",
      content: item.user,
    });
    messages.push({
      role: "assistant",
      content: item.summary,
    });
  }

  messages.push({
    role: "user",
    content: `
User request: ${userPrompt}

You are controlling files inside /project.
Current goal: execute one action at a time and wait for tool results after each action.
Respond with JSON only.
`.trim(),
  });

  return messages;
}

function validateScalerCloneQuality() {
  const checks = [
    {
      key: "index.html exists",
      pass: fs.existsSync(path.join(PROJECT_DIR, "index.html")),
    },
    {
      key: "style.css exists",
      pass: fs.existsSync(path.join(PROJECT_DIR, "style.css")),
    },
    {
      key: "script.js exists",
      pass: fs.existsSync(path.join(PROJECT_DIR, "script.js")),
    },
  ];

  let html = "";
  let css = "";
  let js = "";
  try {
    html = fs.readFileSync(path.join(PROJECT_DIR, "index.html"), "utf8");
    css = fs.readFileSync(path.join(PROJECT_DIR, "style.css"), "utf8");
    js = fs.readFileSync(path.join(PROJECT_DIR, "script.js"), "utf8");
  } catch (_) {
    // File existence checks above will fail and be reported.
  }

  const htmlLower = html.toLowerCase();
  const cssLower = css.toLowerCase();

  checks.push(
    {
      key: "index links style.css",
      pass: htmlLower.includes("style.css"),
    },
    {
      key: "index links script.js",
      pass: htmlLower.includes("script.js"),
    },
    {
      key: "sticky header structure",
      pass:
        htmlLower.includes("header") &&
        (htmlLower.includes("programs") || htmlLower.includes("reviews")) &&
        htmlLower.includes("apply"),
    },
    {
      key: "hero structure present",
      pass:
        htmlLower.includes("hero") &&
        htmlLower.includes("cta") &&
        (htmlLower.includes("transform your career") ||
          htmlLower.includes("industry-ready tech skills")),
    },
    {
      key: "social proof stats present",
      pass:
        htmlLower.includes("learners") &&
        htmlLower.includes("hiring partners") &&
        htmlLower.includes("salary"),
    },
    {
      key: "features section present",
      pass:
        htmlLower.includes("mentorship") ||
        htmlLower.includes("curriculum") ||
        htmlLower.includes("placement"),
    },
    {
      key: "footer columns present",
      pass:
        htmlLower.includes("footer") &&
        htmlLower.includes("programs") &&
        htmlLower.includes("resources") &&
        htmlLower.includes("contact"),
    },
    {
      key: "responsive css rules present",
      pass:
        cssLower.includes("@media") &&
        (cssLower.includes("max-width") || cssLower.includes("min-width")),
    },
    {
      key: "script has interaction",
      pass:
        js.includes("addEventListener") ||
        js.includes("querySelector") ||
        js.includes("classList"),
    }
  );

  const missing = checks.filter((c) => !c.pass).map((c) => c.key);
  const criticalChecks = [
    "index.html exists",
    "style.css exists",
    "script.js exists",
    "index links style.css",
    "index links script.js",
  ];
  const criticalMissing = missing.filter((key) => criticalChecks.includes(key));
  return {
    ok: missing.length === 0,
    missing,
    criticalMissing,
  };
}

async function getAgentAction(messages) {
  for (let attempt = 1; attempt <= JSON_RETRY_LIMIT; attempt += 1) {
    try {
      const { content } = await chatCompletion({
        apiKey: API_KEY,
        model: MODEL,
        messages,
        temperature: 0.1,
        maxTokens: 1800,
      });
      const parsed = extractJsonObject(content);
      return normalizeActionPayload(parsed);
    } catch (error) {
      if (attempt === JSON_RETRY_LIMIT) {
        throw error;
      }
      logWarn(`JSON parse/API error (attempt ${attempt}). Retrying...`);
      await sleep(450 * attempt);
    }
  }
  throw new Error("Failed to get agent action.");
}

function executeAction(payload) {
  const { action, file_path: filePath, content } = payload;

  if (action === "finish") {
    return {
      done: true,
      feedback: "Task marked as complete by agent.",
    };
  }

  if (!filePath) {
    throw new Error("Action requires file_path.");
  }

  if (action === "create_file" || action === "edit_file") {
    const fullPath = writeFileSafe(PROJECT_DIR, filePath, content);
    const verb = action === "create_file" ? "Created" : "Edited";
    return {
      done: false,
      feedback: `${verb} ${filePath} (${fullPath})`,
    };
  }

  if (action === "read_file") {
    const text = readFileSafe(PROJECT_DIR, filePath);
    return {
      done: false,
      feedback: `Read ${filePath}. Content:\n${text}`,
    };
  }

  throw new Error(`Unsupported action: ${action}`);
}

async function runAgentLoop(userPrompt, history) {
  ensureDirSync(PROJECT_DIR);
  logMuted(`Using model: ${MODEL}`);
  logMuted(`Project directory: ${PROJECT_DIR}`);
  logMuted(`Quality mode: ${QUALITY_MODE}`);

  let messages = buildConversationMessages(userPrompt, history);
  const actionLog = [];
  const reviewedFiles = new Set();

  for (let step = 1; step <= MAX_STEPS; step += 1) {
    logInfo(`\n[Step ${step}] Asking agent...`);

    const payload = await getAgentAction(messages);
    const thoughtLabel = payload.thought ? payload.thought : "No thought provided";
    const actionLabel =
      payload.action === "finish"
        ? "finish"
        : `${payload.action} -> ${payload.file_path}`;

    console.log(`[THOUGHT] ${thoughtLabel}`);
    console.log(`[ACTION] ${actionLabel}`);

    let result;
    try {
      result = executeAction(payload);
      if (payload.action === "read_file") {
        const fileKey = payload.file_path.toLowerCase();
        if (
          fileKey === "index.html" ||
          fileKey === "style.css" ||
          fileKey === "script.js"
        ) {
          reviewedFiles.add(fileKey);
        }
      }

      if (payload.action === "finish") {
        if (QUALITY_MODE === "off") {
          logSuccess("Agent finished (quality checks disabled).");
        } else {
          const missingReview = ["index.html", "style.css", "script.js"].filter(
            (name) => !reviewedFiles.has(name)
          );

          if (missingReview.length > 0) {
            result = {
              done: false,
              feedback: `Finish blocked: read_file required before finish for: ${missingReview.join(
                ", "
              )}.`,
            };
            logWarn(result.feedback);
          } else {
            const quality = validateScalerCloneQuality();
            if (!quality.ok) {
              if (QUALITY_MODE === "strict") {
                result = {
                  done: false,
                  feedback: `Finish blocked: quality checklist failed. Missing: ${quality.missing.join(
                    " | "
                  )}.`,
                };
                logWarn(result.feedback);
              } else if (quality.criticalMissing.length > 0) {
                result = {
                  done: false,
                  feedback: `Finish blocked: critical checks failed. Missing: ${quality.criticalMissing.join(
                    " | "
                  )}.`,
                };
                logWarn(result.feedback);
              } else {
                logWarn(
                  `Quality warnings: ${quality.missing.join(
                    " | "
                  )}. Finishing in warn mode.`
                );
                logSuccess("Agent finished.");
              }
            } else {
              logSuccess("Agent finished.");
            }
          }
        }
      } else if (payload.action === "read_file") {
        logSuccess(`✔ Read ${payload.file_path}`);
      } else if (payload.action === "create_file") {
        logSuccess(`✔ Created ${payload.file_path}`);
      } else if (payload.action === "edit_file") {
        logSuccess(`✔ Edited ${payload.file_path}`);
      }
    } catch (error) {
      logError(`Action failed: ${error.message}`);
      result = {
        done: false,
        feedback: `Action failed: ${error.message}`,
      };
    }

    actionLog.push({
      step,
      action: payload.action,
      file_path: payload.file_path,
      thought: payload.thought,
      result: result.feedback,
    });

    messages.push({
      role: "assistant",
      content: JSON.stringify(payload),
    });
    messages.push({
      role: "user",
      content: `Tool result: ${result.feedback}\nReturn next JSON action only.`,
    });

    if (result.done) {
      return {
        completed: true,
        actionLog,
      };
    }
  }

  return {
    completed: false,
    actionLog,
    reason: `Reached max steps (${MAX_STEPS}).`,
  };
}

function printHelp() {
  logMuted("Commands:");
  logMuted("  /exit  Exit the CLI");
  logMuted("  /help  Show commands");
  logMuted("  /reset Clear saved history");
  logMuted("Env:");
  logMuted("  QUALITY_MODE=strict|warn|off");
}

async function main() {
  if (!API_KEY) {
    logError("OPENROUTER_API_KEY is missing.");
    logMuted("PowerShell example:");
    logMuted('  $env:OPENROUTER_API_KEY = "your_key_here"');
    process.exit(1);
  }

  ensureDirSync(PROJECT_DIR);
  const rl = createReadlineInterface();
  const history = loadHistory();

  logInfo("Conversational CLI AI Agent");
  logMuted(`History entries loaded: ${history.length}`);
  printHelp();

  while (true) {
    const input = (await question(rl, "\n> Ask your agent: ")).trim();
    if (!input) continue;

    if (input === "/exit") {
      rl.close();
      logInfo("Goodbye.");
      break;
    }
    if (input === "/help") {
      printHelp();
      continue;
    }
    if (input === "/reset") {
      if (fs.existsSync(HISTORY_PATH)) {
        fs.unlinkSync(HISTORY_PATH);
      }
      history.length = 0;
      logSuccess("History cleared.");
      continue;
    }

    const startedAt = nowIso();
    try {
      const run = await runAgentLoop(input, history);
      const endedAt = nowIso();

      const summary = run.completed
        ? `Completed in ${run.actionLog.length} steps.`
        : `Stopped: ${run.reason}`;

      history.push({
        startedAt,
        endedAt,
        user: input,
        summary,
        steps: run.actionLog,
      });
      saveHistory(history);

      if (!run.completed) {
        logWarn(summary);
      } else {
        logSuccess(summary);
      }
    } catch (error) {
      logError(`Run failed: ${error.message}`);
    }
  }
}

main().catch((error) => {
  logError(`Fatal error: ${error.message}`);
  process.exit(1);
});
