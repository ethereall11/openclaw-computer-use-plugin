import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

const port = Number(process.env.PORT || 8100);
const authToken = process.env.EXECUTOR_AUTH_TOKEN || "";
const tasks = new Map();

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function requireAuth(req, res) {
  if (!authToken) {
    return true;
  }
  const header = req.headers.authorization;
  if (header === `Bearer ${authToken}`) {
    return true;
  }
  sendJson(res, 401, { error: "unauthorized" });
  return false;
}

function makeTaskRecord(body) {
  const taskId = randomUUID();
  const requireConfirmation = body.requireConfirmation !== false;
  const now = new Date().toISOString();
  return {
    taskId,
    task: typeof body.task === "string" ? body.task : "",
    provider: typeof body.provider === "string" ? body.provider : "openai",
    model: typeof body.model === "string" ? body.model : "gpt-5.4",
    sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
    maxSteps: typeof body.maxSteps === "number" ? body.maxSteps : undefined,
    timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : undefined,
    metadata: body.metadata ?? {},
    requireConfirmation,
    status: requireConfirmation ? "blocked" : "running",
    needsConfirmation: requireConfirmation,
    createdAt: now,
    updatedAt: now,
    lastAction: requireConfirmation ? "awaiting-confirmation" : "started",
  };
}

function getTask(res, taskId) {
  const task = tasks.get(taskId);
  if (!task) {
    sendJson(res, 404, { error: "task_not_found", taskId });
    return undefined;
  }
  return task;
}

const server = createServer(async (req, res) => {
  if (!req.url || !req.method) {
    sendJson(res, 400, { error: "bad_request" });
    return;
  }

  if (!requireAuth(req, res)) {
    return;
  }

  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const path = url.pathname;

  try {
    if (req.method === "POST" && path === "/v1/tasks") {
      const body = await readBody(req);
      if (typeof body.task !== "string" || !body.task.trim()) {
        sendJson(res, 400, { error: "task_required" });
        return;
      }
      const task = makeTaskRecord(body);
      tasks.set(task.taskId, task);
      sendJson(res, 200, task);
      return;
    }

    const statusMatch = path.match(/^\/v1\/tasks\/([^/]+)$/);
    if (req.method === "GET" && statusMatch) {
      const task = getTask(res, decodeURIComponent(statusMatch[1]));
      if (task) {
        sendJson(res, 200, task);
      }
      return;
    }

    const confirmMatch = path.match(/^\/v1\/tasks\/([^/]+)\/confirm$/);
    if (req.method === "POST" && confirmMatch) {
      const task = getTask(res, decodeURIComponent(confirmMatch[1]));
      if (!task) {
        return;
      }
      const body = await readBody(req);
      const allow = body.allow === true;
      task.updatedAt = new Date().toISOString();
      task.needsConfirmation = false;
      task.status = allow ? "running" : "rejected";
      task.lastAction = allow ? "confirmed" : "rejected";
      sendJson(res, 200, task);
      return;
    }

    const cancelMatch = path.match(/^\/v1\/tasks\/([^/]+)\/cancel$/);
    if (req.method === "POST" && cancelMatch) {
      const task = getTask(res, decodeURIComponent(cancelMatch[1]));
      if (!task) {
        return;
      }
      task.updatedAt = new Date().toISOString();
      task.needsConfirmation = false;
      task.status = "cancelled";
      task.lastAction = "cancelled";
      sendJson(res, 200, task);
      return;
    }

    sendJson(res, 404, { error: "route_not_found", path, method: req.method });
  } catch (error) {
    sendJson(res, 500, { error: "executor_error", message: String(error) });
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`reference executor listening on http://127.0.0.1:${port}`);
});
