const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");
const { MigrationRunStore } = require("./src/migration-run-store");
const { ZendeskClient } = require("./src/zendesk-client");
const { ZendeskToZendeskMigrator } = require("./src/zendesk-to-zendesk-migrator");

const rootDir = __dirname;
const publicDir = path.join(rootDir, "public");
const dataDir = path.join(rootDir, "data");
const runStore = new MigrationRunStore(path.join(dataDir, "runs"));
const migrator = new ZendeskToZendeskMigrator({ runStore, dataDir });

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png"
};

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  response.end(JSON.stringify(payload, null, 2));
}

function sendFile(response, absolutePath) {
  const ext = path.extname(absolutePath).toLowerCase();
  const contentType = contentTypes[ext] || "application/octet-stream";
  fs.createReadStream(absolutePath)
    .on("error", () => {
      sendJson(response, 404, { error: "File not found." });
    })
    .once("open", () => {
      response.writeHead(200, { "Content-Type": contentType });
    })
    .pipe(response);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(text));
      } catch (error) {
        reject(new Error("Request body must be valid JSON."));
      }
    });
    request.on("error", reject);
  });
}

function notFound(response) {
  sendJson(response, 404, { error: "Route not found." });
}

function createZendeskClient(config) {
  return new ZendeskClient(config);
}

async function handleValidate(request, response) {
  const body = await readBody(request);
  const { source, destination } = body;

  if (!source || !destination) {
    sendJson(response, 400, {
      error: "Source and destination credentials are required."
    });
    return;
  }

  const sourceClient = createZendeskClient(source);
  const destinationClient = createZendeskClient(destination);

  const [sourceAccount, destinationAccount, destinationFields, destinationGroups, destinationAgents] = await Promise.all([
    sourceClient.validateConnection(),
    destinationClient.validateConnection(),
    destinationClient.listTicketFields(),
    destinationClient.listGroups(),
    destinationClient.listAgents()
  ]);

  sendJson(response, 200, {
    source: sourceAccount,
    destination: destinationAccount,
    destinationTicketFields: destinationFields.map((field) => ({
      id: field.id,
      title: field.title,
      type: field.type
    })),
    destinationGroups: destinationGroups.map((group) => ({
      id: group.id,
      name: group.name
    })),
    destinationAgents: destinationAgents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      email: agent.email || ""
    }))
  });
}

async function handleStartMigration(request, response) {
  const payload = await readBody(request);
  const run = await migrator.start(payload);
  sendJson(response, 202, { run });
}

async function handleGetRun(response, runId) {
  const run = await runStore.get(runId);
  if (!run) {
    sendJson(response, 404, { error: "Run not found." });
    return;
  }

  sendJson(response, 200, { run });
}

async function handleListRuns(response) {
  const runs = await runStore.list();
  sendJson(response, 200, { runs });
}

async function handlePauseMigration(response, runId) {
  const run = await migrator.requestPause(runId);
  sendJson(response, 202, { run });
}

async function handleResumeMigration(response, runId) {
  const run = await migrator.resume(runId);
  sendJson(response, 202, { run });
}

function resolveStaticPath(urlPath) {
  let targetPath = urlPath === "/" ? "/index.html" : urlPath;
  targetPath = decodeURIComponent(targetPath);
  const absolutePath = path.join(publicDir, targetPath);
  const normalized = path.normalize(absolutePath);
  if (!normalized.startsWith(publicDir)) {
    return null;
  }
  return normalized;
}

const server = http.createServer(async (request, response) => {
  try {
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS"
      });
      response.end();
      return;
    }

    const requestUrl = new URL(request.url, "http://localhost:3000");

    if (requestUrl.pathname === "/api/health") {
      sendJson(response, 200, { ok: true });
      return;
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/zendesk/validate") {
      await handleValidate(request, response);
      return;
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/migrations/start") {
      await handleStartMigration(request, response);
      return;
    }

    if (request.method === "GET" && requestUrl.pathname === "/api/migrations") {
      await handleListRuns(response);
      return;
    }

    const runMatch = requestUrl.pathname.match(/^\/api\/migrations\/([a-zA-Z0-9_-]+)$/);
    if (request.method === "GET" && runMatch) {
      await handleGetRun(response, runMatch[1]);
      return;
    }

    const pauseMatch = requestUrl.pathname.match(/^\/api\/migrations\/([a-zA-Z0-9_-]+)\/pause$/);
    if (request.method === "POST" && pauseMatch) {
      await handlePauseMigration(response, pauseMatch[1]);
      return;
    }

    const resumeMatch = requestUrl.pathname.match(/^\/api\/migrations\/([a-zA-Z0-9_-]+)\/resume$/);
    if (request.method === "POST" && resumeMatch) {
      await handleResumeMigration(response, resumeMatch[1]);
      return;
    }

    const staticPath = resolveStaticPath(requestUrl.pathname);
    if (!staticPath || !fs.existsSync(staticPath) || fs.statSync(staticPath).isDirectory()) {
      notFound(response);
      return;
    }

    sendFile(response, staticPath);
  } catch (error) {
    sendJson(response, 500, {
      error: error.message || "Unexpected server error."
    });
  }
});

if (require.main === module) {
  const port = process.env.PORT || 3030;
  server.listen(port, () => {
    console.log(`Zendesk migration app running at http://localhost:${port}`);
  });
}

module.exports = { server };
