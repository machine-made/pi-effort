import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model, ThinkingLevel } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  createEventBus,
  SessionManager,
  SettingsManager,
  type Extension,
  type ExtensionCommandContext,
  type ExtensionContext,
  type ExtensionUIContext,
  type LoadExtensionsResult,
  type ResourceLoader,
} from "@earendil-works/pi-coding-agent";
import {
  createExtensionRuntime,
  loadExtensionFromFactory,
} from "../node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/loader.js";
import { USAGE } from "../effort.ts";
import effortExtension from "../index.ts";

type PiThinkingLevel = ThinkingLevel | "off";

function asRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("expected a JSON object");
  }
  return value as Record<string, unknown>;
}

function readJsonObject(path: string): Record<string, unknown> {
  return asRecord(JSON.parse(readFileSync(path, "utf-8")));
}

function piEffortBlock(
  settings: Record<string, unknown>,
): Record<string, unknown> {
  return asRecord(settings["pi-effort"]);
}

const reasoningModel: Model<"openai-completions"> = {
  id: "minimax/minimax-m2.7",
  name: "MiniMax M2.7",
  api: "openai-completions",
  provider: "openrouter",
  baseUrl: "https://openrouter.ai/api/v1",
  reasoning: true,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 196608,
  maxTokens: 4096,
};

const xhighModel: Model<"openai-completions"> = {
  id: "gpt-5.4",
  name: "GPT-5.4",
  api: "openai-completions",
  provider: "openai",
  baseUrl: "https://openrouter.ai/api/v1",
  reasoning: true,
  thinkingLevelMap: { xhigh: "xhigh" },
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 196608,
  maxTokens: 4096,
};

const maxModel: Model<"openai-completions"> = {
  id: "deepseek-v4-flash",
  name: "DeepSeek V4 Flash",
  api: "openai-completions",
  provider: "openrouter",
  baseUrl: "https://openrouter.ai/api/v1",
  reasoning: true,
  thinkingLevelMap: { high: "high", max: "max" },
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 196608,
  maxTokens: 4096,
};

const maxOnlyModel: Model<"openai-completions"> = {
  id: "kimi-k3",
  name: "Kimi K3",
  api: "openai-completions",
  provider: "openrouter",
  baseUrl: "https://openrouter.ai/api/v1",
  reasoning: true,
  thinkingLevelMap: {
    minimal: null,
    low: null,
    medium: null,
    high: null,
    max: "max",
  },
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 196608,
  maxTokens: 4096,
};

const plainModel: Model<"openai-completions"> = {
  id: "plain-model",
  name: "Plain Model",
  api: "openai-completions",
  provider: "openrouter",
  baseUrl: "https://openrouter.ai/api/v1",
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128000,
  maxTokens: 4096,
};

function createResourceLoader(
  extensionsResult: LoadExtensionsResult,
): ResourceLoader {
  return {
    getExtensions: () => extensionsResult,
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => undefined,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => {},
    reload: async () => {},
  };
}

function writePiEffortSettings(
  agentDir: string,
  piEffortSettings: Record<string, unknown>,
): void {
  writeFileSync(
    join(agentDir, "settings.json"),
    JSON.stringify({ "pi-effort": piEffortSettings }),
  );
}

function makeSessionConfig(piEffortSettings?: Record<string, unknown>) {
  const tempRoot = mkdtempSync(join(tmpdir(), "pi-effort-runtime-"));
  const agentDir = join(tempRoot, "agent");
  const cwd = join(tempRoot, "cwd");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(cwd, { recursive: true });
  // Model switches check auth; a placeholder key keeps the suite independent of the environment.
  writeFileSync(
    join(agentDir, "auth.json"),
    JSON.stringify({
      openrouter: { type: "api_key", key: "test-key" },
      openai: { type: "api_key", key: "test-key" },
    }),
  );
  if (piEffortSettings) {
    writePiEffortSettings(agentDir, piEffortSettings);
  }

  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;

  const runtime = createExtensionRuntime();
  const eventBus = createEventBus();
  const extensionPromise = loadExtensionFromFactory(
    effortExtension,
    cwd,
    eventBus,
    runtime,
    "<pi-effort-test>",
  );

  return {
    tempRoot,
    agentDir,
    cwd,
    previousAgentDir,
    extensionPromise,
    runtime,
    eventBus,
  };
}

interface RecordingUI {
  uiContext: ExtensionUIContext;
  statuses: Map<string, string | undefined>;
  workingMessages: (string | undefined)[];
  notices: string[];
}

function createRecordingUI(): RecordingUI {
  const statuses = new Map<string, string | undefined>();
  const workingMessages: (string | undefined)[] = [];
  const notices: string[] = [];
  const recorded: Partial<ExtensionUIContext> = {
    setStatus: (key, text) => statuses.set(key, text),
    setWorkingMessage: (message) => workingMessages.push(message),
    notify: (message) => notices.push(message),
  };
  const nonMethodProperties = new Set<PropertyKey>(["then", "theme"]);
  const uiContext = new Proxy(recorded, {
    get: (target, property) =>
      target[property as keyof ExtensionUIContext] ??
      (nonMethodProperties.has(property) ? undefined : () => undefined),
  }) as ExtensionUIContext;
  return { uiContext, statuses, workingMessages, notices };
}

interface TestSessionOptions {
  piEffortSettings?: Record<string, unknown>;
  uiContext?: ExtensionUIContext;
  scopedModels?: {
    model: Model<"openai-completions">;
    thinkingLevel?: PiThinkingLevel;
  }[];
}

async function createTestSession(
  model: Model<"openai-completions">,
  thinkingLevel: PiThinkingLevel,
  defaultThinkingLevel?: PiThinkingLevel,
  flags: Record<string, boolean | string> = {},
  options: TestSessionOptions = {},
) {
  const config = makeSessionConfig(options.piEffortSettings);
  const extension = await config.extensionPromise;
  for (const [name, value] of Object.entries(flags)) {
    config.runtime.flagValues.set(name, value);
  }
  const extensionsResult: LoadExtensionsResult = {
    extensions: [extension],
    errors: [],
    runtime: config.runtime,
  };
  const resourceLoader = createResourceLoader(extensionsResult);

  const settingsManager = SettingsManager.create(config.cwd, config.agentDir);
  if (defaultThinkingLevel) {
    settingsManager.applyOverrides({ defaultThinkingLevel });
  }

  const sessionManager = SessionManager.inMemory();

  const { session } = await createAgentSession({
    cwd: config.cwd,
    agentDir: config.agentDir,
    model,
    thinkingLevel,
    settingsManager,
    sessionManager,
    resourceLoader,
    scopedModels: options.scopedModels,
  });
  await session.bindExtensions({ uiContext: options.uiContext });

  return {
    session,
    extension,
    agentDir: config.agentDir,
    previousAgentDir: config.previousAgentDir,
  };
}

function cleanupSession(previousAgentDir: string | undefined) {
  if (previousAgentDir === undefined) {
    delete process.env.PI_CODING_AGENT_DIR;
  } else {
    process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
}

// ─── Basic command tests ────────────────────────────────────────────

void test("runtime command changes session thinking level", async () => {
  const { session, previousAgentDir } = await createTestSession(
    reasoningModel,
    "medium",
    "medium",
  );

  try {
    await session.prompt("/effort high");
    assert.equal(session.thinkingLevel, "high");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime /fast command toggles fast mode setting", async () => {
  const { session, agentDir, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
  );

  try {
    await session.prompt("/fast on");
    let persisted = readJsonObject(join(agentDir, "settings.json"));
    assert.equal(piEffortBlock(persisted).fastMode, true);

    await session.prompt("/fast off");
    persisted = readJsonObject(join(agentDir, "settings.json"));
    assert.equal(piEffortBlock(persisted).fastMode, false);
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime bare /fast toggles fast mode setting", async () => {
  const { session, agentDir, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
  );

  try {
    await session.prompt("/fast");
    let persisted = readJsonObject(join(agentDir, "settings.json"));
    assert.equal(piEffortBlock(persisted).fastMode, true);

    await session.prompt("/fast");
    persisted = readJsonObject(join(agentDir, "settings.json"));
    assert.equal(piEffortBlock(persisted).fastMode, false);
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime /fast injects OpenAI priority service tier for GPT-5 requests", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
  );

  try {
    await session.prompt("/fast on");
    const handlers = extension.handlers.get("before_provider_request");
    assert.ok(handlers?.[0]);

    const payload = { model: "gpt-5.5", input: [], stream: true };
    const result = await handlers[0](
      { type: "before_provider_request", payload },
      { model: xhighModel },
    );

    assert.deepEqual(result, { ...payload, service_tier: "priority" });
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime /fast does not inject service_tier for a non-OpenAI gpt-5 id", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
  );

  try {
    await session.prompt("/fast on");
    const handlers = extension.handlers.get("before_provider_request");
    assert.ok(handlers?.[0]);

    const payload = { model: "gpt-5.5", input: [] };
    const result = await handlers[0](
      { type: "before_provider_request", payload },
      { model: { ...xhighModel, provider: "openrouter" } },
    );

    assert.equal(result, undefined);
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime /fast preserves explicit service tier overrides", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
  );

  try {
    await session.prompt("/fast on");
    const handlers = extension.handlers.get("before_provider_request");
    assert.ok(handlers?.[0]);

    const payload = { model: "gpt-5.5", service_tier: "default" };
    const result = await handlers[0](
      { type: "before_provider_request", payload },
      { model: xhighModel },
    );

    assert.equal(result, undefined);
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("new sessions inherit defaultThinkingLevel from Pi settings", async () => {
  const { session, previousAgentDir } = await createTestSession(
    reasoningModel,
    "high",
    "high",
  );

  try {
    assert.equal(session.thinkingLevel, "high");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

// ─── xhigh pre-validation tests ─────────────────────────────────────

void test("runtime rejects xhigh on non-xhigh-capable model", async () => {
  const { session, previousAgentDir } = await createTestSession(
    reasoningModel,
    "medium",
    "medium",
  );

  try {
    const before = session.thinkingLevel;
    await session.prompt("/effort xhigh");
    assert.equal(session.thinkingLevel, before);
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime accepts xhigh on xhigh-capable model", async () => {
  const { session, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
  );

  try {
    await session.prompt("/effort xhigh");
    assert.equal(session.thinkingLevel, "xhigh");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

// ─── min/max semantic alias tests ───────────────────────────────────

void test("runtime /effort max resolves to high on non-xhigh model", async () => {
  const { session, previousAgentDir } = await createTestSession(
    reasoningModel,
    "medium",
    "medium",
  );

  try {
    await session.prompt("/effort max");
    assert.equal(session.thinkingLevel, "high");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime /effort max resolves to xhigh on xhigh-capable model", async () => {
  const { session, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
  );

  try {
    await session.prompt("/effort max");
    assert.equal(session.thinkingLevel, "xhigh");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime /effort min resolves to minimal on reasoning model", async () => {
  const { session, previousAgentDir } = await createTestSession(
    reasoningModel,
    "high",
    "high",
  );

  try {
    await session.prompt("/effort min");
    assert.equal(session.thinkingLevel, "minimal");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

// ─── Extension lifecycle surface tests ──────────────────────────────

void test("runtime --effort flag resolves aliases on session start", async () => {
  const { session, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
    { effort: "max" },
  );

  try {
    assert.equal(session.thinkingLevel, "xhigh");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime model switch clamps xhigh to the new model maximum", async () => {
  const { session, previousAgentDir } = await createTestSession(
    xhighModel,
    "xhigh",
    "xhigh",
  );

  try {
    await session.setModel(reasoningModel);
    assert.equal(session.thinkingLevel, "high");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime model switch clamps reasoning effort to off for non-reasoning models", async () => {
  const { session, previousAgentDir } = await createTestSession(
    reasoningModel,
    "high",
    "high",
  );

  try {
    await session.setModel(plainModel);
    assert.equal(session.thinkingLevel, "off");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("argument completions expose only effort levels and fast on/off", async () => {
  const { extension, previousAgentDir } = await createTestSession(
    reasoningModel,
    "medium",
    "medium",
  );

  try {
    const command = extension.commands.get("effort");
    assert.ok(command?.getArgumentCompletions);

    const topLevel = await command.getArgumentCompletions("");
    assert.deepEqual(
      topLevel?.map((item) => item.value),
      ["min", "minimal", "low", "medium", "high", "max", "off", "default"],
    );
    assert.deepEqual(
      topLevel?.slice(-2).map((item) => item.label),
      ["off (no thinking)", "default (model's own effort)"],
    );
    assert.deepEqual(
      (await command.getArgumentCompletions("d"))?.map((item) => item.value),
      ["default"],
    );
    assert.deepEqual(
      (await command.getArgumentCompletions("o"))?.map((item) => item.value),
      ["off"],
    );

    assert.equal(await command.getArgumentCompletions("default "), null);
    assert.equal(await command.getArgumentCompletions("fast "), null);

    const fastCommand = extension.commands.get("fast");
    assert.ok(fastCommand?.getArgumentCompletions);
    const fastCommandOptions = await fastCommand.getArgumentCompletions("");
    assert.deepEqual(
      fastCommandOptions?.map((item) => item.value),
      ["on", "off"],
    );
  } finally {
    cleanupSession(previousAgentDir);
  }
});

// ─── max-capable models (tests ported from PR #7) ───────────────────

void test("runtime /effort max resolves to max on max-capable and max-only models", async () => {
  for (const model of [maxModel, maxOnlyModel]) {
    const { session, previousAgentDir } = await createTestSession(
      model,
      "medium",
      "medium",
    );
    try {
      await session.prompt("/effort max");
      assert.equal(session.thinkingLevel, "max", model.id);
    } finally {
      cleanupSession(previousAgentDir);
    }
  }
});

void test("runtime --effort max flag resolves to max on a max-capable model", async () => {
  const { session, previousAgentDir } = await createTestSession(
    maxModel,
    "medium",
    "medium",
    { effort: "max" },
  );

  try {
    assert.equal(session.thinkingLevel, "max");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("completions and picker offer min and max for a max-only model", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    maxOnlyModel,
    "max",
    "max",
  );

  try {
    const command = extension.commands.get("effort");
    assert.ok(command?.getArgumentCompletions && command.handler);

    const completions = await command.getArgumentCompletions("");
    assert.deepEqual(
      completions?.map((item) => item.value),
      ["min", "max", "off", "default"],
    );

    let offered: string[] | undefined;
    const errors: string[] = [];
    await command.handler("", {
      model: maxOnlyModel,
      isIdle: () => true,
      hasUI: true,
      ui: {
        select: (_title: string, options: string[]) => {
          offered = options;
          return Promise.resolve("min");
        },
        notify: (message: string, type: string) => {
          if (type === "error") errors.push(message);
        },
        setStatus: () => {},
        setWorkingMessage: () => {},
      },
    } as unknown as ExtensionCommandContext);

    assert.deepEqual(errors, []);
    assert.deepEqual(offered, [
      "min",
      "max",
      "off (no thinking)",
      "default (model's own effort)",
    ]);
    assert.equal(session.thinkingLevel, "max");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

// ─── Display settings tests ─────────────────────────────────────────

void test("runtime shows effort in the footer and working message by default", async () => {
  const ui = createRecordingUI();
  const { session, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
    {},
    {
      piEffortSettings: { fastMode: true },
      uiContext: ui.uiContext,
    },
  );

  try {
    await session.prompt("/effort high");
    assert.equal(ui.statuses.get("pi-effort-thinking"), "think:high");
    assert.equal(ui.statuses.get("pi-effort-fast"), "fast");
    assert.equal(ui.workingMessages.at(-1), "Working (high effort)...");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("bare /effort applies the level picked in the select dialog", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    reasoningModel,
    "medium",
    "medium",
  );

  try {
    const command = extension.commands.get("effort");
    assert.ok(command?.handler);

    let offered: string[] | undefined;
    await command.handler("", {
      model: reasoningModel,
      isIdle: () => true,
      hasUI: true,
      ui: {
        select: (_title: string, options: string[]) => {
          offered = options;
          return Promise.resolve("low");
        },
        notify: () => {},
        setStatus: () => {},
        setWorkingMessage: () => {},
      },
    } as unknown as ExtensionCommandContext);

    assert.deepEqual(offered, [
      "min",
      "minimal",
      "low",
      "medium",
      "high",
      "max",
      "off (no thinking)",
      "default (model's own effort)",
    ]);
    assert.equal(session.thinkingLevel, "low");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime showModelEffortInFooter false hides the thinking and fast statuses", async () => {
  const ui = createRecordingUI();
  const { session, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
    {},
    {
      piEffortSettings: { fastMode: true, showModelEffortInFooter: false },
      uiContext: ui.uiContext,
    },
  );

  try {
    await session.prompt("/effort high");
    assert.equal(ui.statuses.has("pi-effort-thinking"), true);
    assert.equal(ui.statuses.get("pi-effort-thinking"), undefined);
    assert.equal(ui.statuses.get("pi-effort-fast"), undefined);
    assert.equal(ui.workingMessages.at(-1), "Working (high effort)...");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("bare /effort cancelled in the dialog leaves the level unchanged", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    reasoningModel,
    "medium",
    "medium",
  );

  try {
    const command = extension.commands.get("effort");
    assert.ok(command?.handler);

    await command.handler("", {
      model: reasoningModel,
      isIdle: () => true,
      hasUI: true,
      ui: {
        select: () => Promise.resolve(undefined),
        notify: () => {},
        setStatus: () => {},
        setWorkingMessage: () => {},
      },
    } as unknown as ExtensionCommandContext);

    assert.equal(session.thinkingLevel, "medium");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime showModelEffortInWorkingMessage false leaves the working message alone", async () => {
  const ui = createRecordingUI();
  const { session, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
    {},
    {
      piEffortSettings: { showModelEffortInWorkingMessage: false },
      uiContext: ui.uiContext,
    },
  );

  try {
    await session.prompt("/effort high");
    assert.deepEqual(ui.workingMessages, []);
    assert.equal(ui.statuses.get("pi-effort-thinking"), "think:high");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime clears its working message once showModelEffortInWorkingMessage turns false", async () => {
  const ui = createRecordingUI();
  const { session, agentDir, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
    {},
    {
      uiContext: ui.uiContext,
    },
  );

  try {
    await session.prompt("/effort high");
    assert.equal(ui.workingMessages.at(-1), "Working (high effort)...");

    writePiEffortSettings(agentDir, { showModelEffortInWorkingMessage: false });
    await session.prompt("/effort low");
    const afterOff = ui.workingMessages.length;
    assert.equal(ui.workingMessages.at(-1), undefined);

    await session.prompt("/effort medium");
    assert.equal(ui.workingMessages.length, afterOff);
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime picks up showModelEffortInFooter changes mid-session", async () => {
  const ui = createRecordingUI();
  const { session, agentDir, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
    {},
    {
      piEffortSettings: { fastMode: true },
      uiContext: ui.uiContext,
    },
  );

  try {
    await session.prompt("/effort high");
    assert.equal(ui.statuses.get("pi-effort-thinking"), "think:high");

    writePiEffortSettings(agentDir, {
      fastMode: true,
      showModelEffortInFooter: false,
    });
    await session.prompt("/effort low");
    assert.equal(ui.statuses.get("pi-effort-thinking"), undefined);
    assert.equal(ui.statuses.get("pi-effort-fast"), undefined);
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("bare /effort offers xhigh and resolves max for an xhigh-capable model", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
  );

  try {
    const command = extension.commands.get("effort");
    assert.ok(command?.handler);

    let offered: string[] | undefined;
    await command.handler("", {
      model: xhighModel,
      isIdle: () => true,
      hasUI: true,
      ui: {
        select: (_title: string, options: string[]) => {
          offered = options;
          return Promise.resolve("max");
        },
        notify: () => {},
        setStatus: () => {},
        setWorkingMessage: () => {},
      },
    } as unknown as ExtensionCommandContext);

    assert.deepEqual(offered, [
      "min",
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
      "off (no thinking)",
      "default (model's own effort)",
    ]);
    assert.equal(session.thinkingLevel, "xhigh");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("bare /effort without a UI reports usage and leaves the level unchanged", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    reasoningModel,
    "medium",
    "medium",
  );

  try {
    const command = extension.commands.get("effort");
    assert.ok(command?.handler);

    let selectCalled = false;
    const errors: string[] = [];
    await command.handler("", {
      model: reasoningModel,
      isIdle: () => true,
      hasUI: false,
      ui: {
        select: () => {
          selectCalled = true;
          return Promise.resolve("low");
        },
        notify: (message: string, type: string) => {
          if (type === "error") errors.push(message);
        },
        setStatus: () => {},
        setWorkingMessage: () => {},
      },
    } as unknown as ExtensionCommandContext);

    assert.equal(selectCalled, false);
    assert.deepEqual(errors, [USAGE]);
    assert.equal(session.thinkingLevel, "medium");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

// ─── /effort off and /effort default (issue #8) ─────────────────────

void test("runtime /effort off and /effort default both select Pi's off state", async () => {
  for (const token of ["off", "default"]) {
    const { session, previousAgentDir } = await createTestSession(
      reasoningModel,
      "high",
      "high",
    );
    try {
      await session.prompt(`/effort ${token}`);
      assert.equal(session.thinkingLevel, "off", token);
    } finally {
      cleanupSession(previousAgentDir);
    }
  }
});

void test("runtime --effort default selects off at startup", async () => {
  const { session, previousAgentDir } = await createTestSession(
    reasoningModel,
    "high",
    "high",
    { effort: "default" },
  );

  try {
    assert.equal(session.thinkingLevel, "off");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("bare /effort picker entry off (no thinking) selects off", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    reasoningModel,
    "high",
    "high",
  );

  try {
    const command = extension.commands.get("effort");
    assert.ok(command?.handler);
    await command.handler("", {
      model: reasoningModel,
      isIdle: () => true,
      hasUI: true,
      ui: {
        select: () => Promise.resolve("off (no thinking)"),
        notify: () => {},
        setStatus: () => {},
        setWorkingMessage: () => {},
      },
    } as unknown as ExtensionCommandContext);
    assert.equal(session.thinkingLevel, "off");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

// ─── Per-model effort memory (issue #4) ─────────────────────────────

function readModelEffort(agentDir: string): Record<string, string> | undefined {
  const settingsPath = join(agentDir, "settings.json");
  if (!existsSync(settingsPath)) return undefined;
  const block = readJsonObject(settingsPath)["pi-effort"];
  if (block === undefined) return undefined;
  const effort = asRecord(block).modelEffort;
  if (effort === undefined) return undefined;
  return asRecord(effort) as Record<string, string>;
}

void test("runtime restores a model's remembered effort after a clamping switch", async () => {
  const ui = createRecordingUI();
  const { session, agentDir, previousAgentDir } = await createTestSession(
    xhighModel,
    "medium",
    "medium",
    {},
    {
      uiContext: ui.uiContext,
    },
  );

  try {
    await session.prompt("/effort xhigh");
    await session.setModel(reasoningModel);
    assert.equal(session.thinkingLevel, "high");
    // The clamp to high is Pi's, not the user's: nothing is remembered for the new model.
    assert.deepEqual(readModelEffort(agentDir), { "openai/gpt-5.4": "xhigh" });

    await session.setModel(xhighModel);
    assert.equal(session.thinkingLevel, "xhigh");
    assert.equal(
      ui.notices.filter(
        (notice) => notice === "Effort xhigh restored for gpt-5.4",
      ).length,
      1,
    );
    assert.equal(ui.statuses.get("pi-effort-thinking"), "think:xhigh");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime applies a remembered level when switching to that model", async () => {
  const { session, previousAgentDir } = await createTestSession(
    xhighModel,
    "high",
    "high",
    {},
    {
      piEffortSettings: {
        modelEffort: { "openrouter/minimax/minimax-m2.7": "low" },
      },
    },
  );

  try {
    await session.setModel(reasoningModel);
    assert.equal(session.thinkingLevel, "low");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime /effort records the level even when it does not change", async () => {
  const { session, agentDir, previousAgentDir } = await createTestSession(
    reasoningModel,
    "high",
    "high",
  );

  try {
    await session.prompt("/effort high");
    assert.deepEqual(readModelEffort(agentDir), {
      "openrouter/minimax/minimax-m2.7": "high",
    });
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime records a change made through Pi's own thinking setter", async () => {
  const { session, agentDir, previousAgentDir } = await createTestSession(
    reasoningModel,
    "high",
    "high",
  );

  try {
    session.setThinkingLevel("low");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(readModelEffort(agentDir), {
      "openrouter/minimax/minimax-m2.7": "low",
    });
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime ignores a remembered level the model does not support", async () => {
  const ui = createRecordingUI();
  const { session, previousAgentDir } = await createTestSession(
    xhighModel,
    "xhigh",
    "xhigh",
    {},
    {
      piEffortSettings: {
        modelEffort: { "openrouter/minimax/minimax-m2.7": "xhigh" },
      },
      uiContext: ui.uiContext,
    },
  );

  try {
    await session.setModel(reasoningModel);
    assert.equal(session.thinkingLevel, "high");
    assert.deepEqual(
      ui.notices.filter((notice) => notice.includes("restored")),
      [],
    );
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime model switch still works with a corrupt settings file", async () => {
  const { session, agentDir, previousAgentDir } = await createTestSession(
    xhighModel,
    "xhigh",
    "xhigh",
  );

  try {
    writeFileSync(join(agentDir, "settings.json"), "{not json}");
    await session.setModel(reasoningModel);
    assert.equal(session.thinkingLevel, "high");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime scoped pin wins over a remembered level when cycling", async () => {
  const { session, previousAgentDir } = await createTestSession(
    xhighModel,
    "xhigh",
    "xhigh",
    {},
    {
      piEffortSettings: {
        modelEffort: { "openrouter/minimax/minimax-m2.7": "low" },
      },
      scopedModels: [
        { model: xhighModel },
        { model: reasoningModel, thinkingLevel: "medium" },
      ],
    },
  );

  try {
    await session.cycleModel();
    assert.equal(session.model?.id, reasoningModel.id);
    assert.equal(session.thinkingLevel, "medium");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime cycling without a pin restores the remembered level", async () => {
  const { session, previousAgentDir } = await createTestSession(
    xhighModel,
    "xhigh",
    "xhigh",
    {},
    {
      piEffortSettings: {
        modelEffort: { "openrouter/minimax/minimax-m2.7": "low" },
      },
      scopedModels: [{ model: xhighModel }, { model: reasoningModel }],
    },
  );

  try {
    await session.cycleModel();
    assert.equal(session.model?.id, reasoningModel.id);
    assert.equal(session.thinkingLevel, "low");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime Ctrl+Shift+E records the new level for the model", async () => {
  const { session, extension, agentDir, previousAgentDir } =
    await createTestSession(reasoningModel, "medium", "medium");

  try {
    const shortcut = extension.shortcuts.get("ctrl+shift+e");
    assert.ok(shortcut);
    await shortcut.handler({
      model: reasoningModel,
      isIdle: () => true,
      ui: {
        notify: () => {},
        setStatus: () => {},
        setWorkingMessage: () => {},
      },
    } as unknown as ExtensionContext);
    assert.equal(session.thinkingLevel, "high");
    assert.deepEqual(readModelEffort(agentDir), {
      "openrouter/minimax/minimax-m2.7": "high",
    });
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime startup keeps Pi's level even when the model has a remembered one", async () => {
  const { session, previousAgentDir } = await createTestSession(
    reasoningModel,
    "high",
    "high",
    {},
    {
      piEffortSettings: {
        modelEffort: { "openrouter/minimax/minimax-m2.7": "low" },
      },
    },
  );

  try {
    assert.equal(session.thinkingLevel, "high");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("completions and picker leave out off for a model that cannot turn thinking off", async () => {
  const alwaysThinkingModel: Model<"openai-completions"> = {
    ...reasoningModel,
    id: "always-thinking",
    thinkingLevelMap: { off: null },
  };
  const { session, extension, previousAgentDir } = await createTestSession(
    alwaysThinkingModel,
    "high",
    "high",
  );

  try {
    const command = extension.commands.get("effort");
    assert.ok(command?.getArgumentCompletions && command.handler);
    const completions = await command.getArgumentCompletions("");
    assert.deepEqual(
      completions?.map((item) => item.value),
      ["min", "minimal", "low", "medium", "high", "max"],
    );

    let offered: string[] | undefined;
    const errors: string[] = [];
    const ctx = {
      model: alwaysThinkingModel,
      isIdle: () => true,
      hasUI: true,
      ui: {
        select: (_title: string, options: string[]) => {
          offered = options;
          return Promise.resolve(undefined);
        },
        notify: (message: string, type: string) => {
          if (type === "error") errors.push(message);
        },
        setStatus: () => {},
        setWorkingMessage: () => {},
      },
    } as unknown as ExtensionCommandContext;
    await command.handler("", ctx);
    assert.deepEqual(offered, [
      "min",
      "minimal",
      "low",
      "medium",
      "high",
      "max",
    ]);

    await command.handler("default", ctx);
    assert.equal(session.thinkingLevel, "high");
    assert.match(errors[0] ?? "", /does not support off/);
  } finally {
    cleanupSession(previousAgentDir);
  }
});

// ─── /effort default: the provider's own effort (issue #8) ──────────

async function sendProviderRequest(
  extension: Extension,
  model: Model<"openai-completions">,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  let current = payload;
  for (const handler of extension.handlers.get("before_provider_request") ??
    []) {
    const result = await handler(
      { type: "before_provider_request", payload: current },
      { model },
    );
    if (result && typeof result === "object")
      current = result as Record<string, unknown>;
  }
  return current;
}

const OFF_PAYLOAD = {
  model: "gpt-5.4",
  input: [],
  reasoning: { effort: "none" },
};

void test("runtime /effort default runs Pi at off and strips the off field from requests", async () => {
  const ui = createRecordingUI();
  const { session, extension, agentDir, previousAgentDir } =
    await createTestSession(
      xhighModel,
      "high",
      "high",
      {},
      {
        uiContext: ui.uiContext,
      },
    );

  try {
    await session.prompt("/effort default");
    assert.equal(session.thinkingLevel, "off");
    assert.deepEqual(
      await sendProviderRequest(extension, xhighModel, OFF_PAYLOAD),
      { model: "gpt-5.4", input: [] },
    );
    assert.equal(ui.statuses.get("pi-effort-thinking"), "think:default");
    assert.deepEqual(readModelEffort(agentDir), {
      "openai/gpt-5.4": "default",
    });
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime /effort off keeps the off field, and a real level ends default mode", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    xhighModel,
    "high",
    "high",
  );

  try {
    await session.prompt("/effort off");
    assert.deepEqual(
      await sendProviderRequest(extension, xhighModel, OFF_PAYLOAD),
      OFF_PAYLOAD,
    );

    await session.prompt("/effort default");
    await session.prompt("/effort high");
    session.setThinkingLevel("off");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(
      await sendProviderRequest(extension, xhighModel, OFF_PAYLOAD),
      OFF_PAYLOAD,
    );

    // The same through Pi's own thinking selector: a real level ends default mode.
    await session.prompt("/effort default");
    session.setThinkingLevel("high");
    await new Promise((resolve) => setImmediate(resolve));
    session.setThinkingLevel("off");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(
      await sendProviderRequest(extension, xhighModel, OFF_PAYLOAD),
      OFF_PAYLOAD,
    );
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime default mode survives a restart through the remembered choice", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    xhighModel,
    "off",
    "off",
    {},
    {
      piEffortSettings: { modelEffort: { "openai/gpt-5.4": "default" } },
    },
  );

  try {
    assert.equal(session.thinkingLevel, "off");
    assert.deepEqual(
      await sendProviderRequest(extension, xhighModel, OFF_PAYLOAD),
      { model: "gpt-5.4", input: [] },
    );
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime restores default mode on a switch back to the model", async () => {
  const { session, extension, agentDir, previousAgentDir } =
    await createTestSession(xhighModel, "high", "high");

  try {
    await session.prompt("/effort default");
    await session.setModel(reasoningModel);
    await session.prompt("/effort low");
    await session.setModel(xhighModel);
    assert.equal(session.thinkingLevel, "off");
    assert.deepEqual(
      await sendProviderRequest(extension, xhighModel, OFF_PAYLOAD),
      { model: "gpt-5.4", input: [] },
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(readModelEffort(agentDir)?.["openai/gpt-5.4"], "default");
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime --effort default starts in default mode", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    xhighModel,
    "high",
    "high",
    { effort: "default" },
  );

  try {
    assert.equal(session.thinkingLevel, "off");
    assert.deepEqual(
      await sendProviderRequest(extension, xhighModel, OFF_PAYLOAD),
      { model: "gpt-5.4", input: [] },
    );
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime default mode and fast mode both apply to one request", async () => {
  const fastModel: Model<"openai-completions"> = {
    ...xhighModel,
    provider: "openai",
  };
  const { session, extension, previousAgentDir } = await createTestSession(
    fastModel,
    "high",
    "high",
    {},
    {
      piEffortSettings: { fastMode: true },
    },
  );

  try {
    await session.prompt("/effort default");
    assert.deepEqual(
      await sendProviderRequest(extension, fastModel, OFF_PAYLOAD),
      {
        model: "gpt-5.4",
        input: [],
        service_tier: "priority",
      },
    );
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime /effort default is refused on a non-reasoning model", async () => {
  const { session, agentDir, previousAgentDir } = await createTestSession(
    plainModel,
    "off",
    "off",
  );

  try {
    await session.prompt("/effort default");
    assert.equal(session.thinkingLevel, "off");
    assert.equal(readModelEffort(agentDir), undefined);
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime cycling to a model pinned at off ends default mode", async () => {
  const { session, extension, previousAgentDir } = await createTestSession(
    xhighModel,
    "high",
    "high",
    {},
    {
      scopedModels: [
        { model: xhighModel },
        { model: reasoningModel, thinkingLevel: "off" },
      ],
    },
  );

  try {
    await session.prompt("/effort default");
    await session.cycleModel();
    assert.equal(session.model?.id, reasoningModel.id);
    assert.equal(session.thinkingLevel, "off");
    assert.deepEqual(
      await sendProviderRequest(extension, reasoningModel, OFF_PAYLOAD),
      OFF_PAYLOAD,
    );
  } finally {
    cleanupSession(previousAgentDir);
  }
});

void test("runtime default mode does not apply to a non-reasoning model it switches to", async () => {
  const ui = createRecordingUI();
  const { session, extension, previousAgentDir } = await createTestSession(
    xhighModel,
    "high",
    "high",
    {},
    {
      uiContext: ui.uiContext,
    },
  );

  try {
    await session.prompt("/effort default");
    await session.setModel(plainModel);
    assert.equal(ui.statuses.get("pi-effort-thinking"), "think:off");
    assert.deepEqual(
      await sendProviderRequest(extension, plainModel, OFF_PAYLOAD),
      OFF_PAYLOAD,
    );
  } finally {
    cleanupSession(previousAgentDir);
  }
});
