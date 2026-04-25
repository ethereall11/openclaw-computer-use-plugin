import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";

const port = 18100;
const baseUrl = `http://127.0.0.1:${port}`;
let proc: ReturnType<typeof spawn>;

async function waitForServer() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${baseUrl}/v1/tasks/missing`, {
        headers: { authorization: "Bearer test-token" },
      });
      if (res.status === 404) {
        return;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("reference executor did not start");
}

beforeAll(async () => {
  proc = spawn(process.execPath, ["./examples/reference-executor.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), EXECUTOR_AUTH_TOKEN: "test-token" },
    stdio: "ignore",
  });
  await waitForServer();
});

afterAll(() => {
  proc?.kill("SIGTERM");
});

describe("reference executor", () => {
  it("runs the full task lifecycle", async () => {
    const create = await fetch(`${baseUrl}/v1/tasks`, {
      method: "POST",
      headers: {
        authorization: "Bearer test-token",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        task: "Open example.com",
        provider: "openai",
        model: "gpt-5.4",
        requireConfirmation: true,
      }),
    });

    expect(create.status).toBe(200);
    const created = await create.json();
    expect(created).toMatchObject({
      task: "Open example.com",
      provider: "openai",
      model: "gpt-5.4",
      status: "blocked",
      needsConfirmation: true,
    });

    const status = await fetch(`${baseUrl}/v1/tasks/${created.taskId}`, {
      headers: { authorization: "Bearer test-token" },
    });
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ taskId: created.taskId, status: "blocked" });

    const confirm = await fetch(`${baseUrl}/v1/tasks/${created.taskId}/confirm`, {
      method: "POST",
      headers: {
        authorization: "Bearer test-token",
        "content-type": "application/json",
      },
      body: JSON.stringify({ allow: true }),
    });
    expect(confirm.status).toBe(200);
    expect(await confirm.json()).toMatchObject({
      taskId: created.taskId,
      status: "running",
      lastAction: "confirmed",
    });

    const cancel = await fetch(`${baseUrl}/v1/tasks/${created.taskId}/cancel`, {
      method: "POST",
      headers: {
        authorization: "Bearer test-token",
        "content-type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(cancel.status).toBe(200);
    expect(await cancel.json()).toMatchObject({
      taskId: created.taskId,
      status: "cancelled",
      lastAction: "cancelled",
    });
  });

  it("rejects unauthenticated requests when auth is configured", async () => {
    const res = await fetch(`${baseUrl}/v1/tasks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task: "Open example.com" }),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "unauthorized" });
  });
});
