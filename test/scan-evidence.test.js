const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { unzipSync } = require("fflate");

function createPopupHarness({ activeTab, htmlDocument, renderedPage, fetchPage }) {
  const elements = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) {
        elements.set(id, {
          addEventListener() {},
          value: "",
          textContent: "",
          hidden: false,
          disabled: false,
          classList: { toggle() {} }
        });
      }
      return elements.get(id);
    },
    createElement() {
      return {};
    }
  };
  const removedTabs = [];
  const createdTabs = [];
  const sessionData = {};
  const chrome = {
    tabs: {
      onUpdated: { addListener() {}, removeListener() {} },
      async query() { return activeTab ? [activeTab] : []; },
      async create(options) { createdTabs.push(options); return { id: 12, url: options.url }; },
      async get() { return { id: 12, url: "https://example.com/organizations", status: "complete" }; },
      async update(id, options) { return { id, ...options }; },
      async remove(id) { removedTabs.push(id); }
    },
    scripting: { async executeScript() { return [{ result: renderedPage }]; } },
    storage: {
      local: { set() {} },
      session: {
        async get(key) { return { [key]: sessionData[key] }; },
        async set(value) { Object.assign(sessionData, value); },
        async remove(key) { delete sessionData[key]; }
      }
    },
    runtime: { getURL() { return ""; } }
  };
  const context = {
    document,
    chrome,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    console,
    Math,
    Date,
    DOMParser: class {
      parseFromString() {
        return htmlDocument;
      }
    },
    fetch: (...args) => fetchPage(...args)
  };
  const source = fs.readFileSync(path.join(__dirname, "..", "popup.js"), "utf8") +
    "\n;globalThis.testFetchPublicPage = fetchPublicPage;" +
    "\n;globalThis.testBeginLoginFlow = beginLoginFlow;" +
    "\n;globalThis.testRestorePendingLoginScan = restorePendingLoginScan;";
  vm.runInNewContext(source, context);
  return { context, removedTabs, createdTabs, sessionData, elements };
}

function createHtmlDocument(content, requiresLogin = false) {
  return {
    title: "ComMicPlan",
    body: { textContent: content },
    querySelector(selector) {
      if (selector === "input[type=\"password\"]") return requiresLogin ? {} : null;
      return null;
    },
    querySelectorAll() {
      return [];
    }
  };
}

function htmlResponse(url) {
  return {
    ok: true,
    status: 200,
    url,
    headers: { get: (name) => name === "content-type" ? "text/html" : "12" },
    async text() { return "<html></html>"; }
  };
}

test("extension identifies same-origin login redirects instead of documenting them", async () => {
  let fetchCalled = false;
  const loginPage = {
    title: "ComMicPlan",
    url: "https://example.com/login?next=%2Forganizations",
    content: "Username Password Login",
    requiresLogin: false,
    headings: [],
    buttons: [],
    forms: [],
    links: []
  };
  const { context } = createPopupHarness({
    activeTab: { id: 7, url: loginPage.url },
    renderedPage: loginPage,
    htmlDocument: createHtmlDocument(""),
    fetchPage: async () => {
      fetchCalled = true;
      return htmlResponse("https://example.com/organizations");
    }
  });

  await assert.rejects(
    context.testFetchPublicPage(new URL("https://example.com/organizations"), "https://example.com"),
    /login/
  );
  assert.equal(fetchCalled, false);
});

test("extension opens a login tab and persists a resumable scan for after sign-in", async () => {
  const { context, createdTabs, sessionData, elements } = createPopupHarness({
    htmlDocument: createHtmlDocument(""),
    renderedPage: null,
    fetchPage: async () => htmlResponse("https://example.com/organizations")
  });
  await context.testBeginLoginFlow(
    { code: "LOGIN_REQUIRED", url: "https://example.com/login?next=%2Forganizations" },
    "all",
    new URL("https://example.com/organizations")
  );

  assert.equal(createdTabs.length, 1);
  assert.equal(createdTabs[0].active, true);
  assert.equal(createdTabs[0].url, "https://example.com/login?next=%2Forganizations");
  assert.equal(sessionData.pendingLoginScan.url, "https://example.com/organizations");
  assert.equal(elements.get("resume-scan").hidden, false);

  await context.testRestorePendingLoginScan();
  assert.equal(elements.get("site-url").value, "https://example.com/organizations");
  assert.equal(elements.get("resume-scan").hidden, false);
});

test("extension refuses JavaScript shells but accepts substantive page content", async () => {
  const url = new URL("https://example.com/organizations");
  const sparse = {
    title: "ComMicPlan",
    url: url.href,
    content: "ComMicPlan",
    requiresLogin: false,
    headings: [],
    buttons: [],
    forms: [],
    links: []
  };
  const shell = createPopupHarness({
    htmlDocument: createHtmlDocument("ComMicPlan"),
    renderedPage: sparse,
    fetchPage: async () => htmlResponse(url.href)
  });
  await assert.rejects(
    shell.context.testFetchPublicPage(url, url.origin),
    /manual/
  );
  assert.deepEqual(shell.removedTabs, [12]);

  const content = "Organization management dashboard. View and search your organizations, review status, open each organization profile, and use the available actions to manage its details.";
  const usable = createPopupHarness({
    htmlDocument: createHtmlDocument(content),
    renderedPage: sparse,
    fetchPage: async () => htmlResponse(url.href)
  });
  const page = await usable.context.testFetchPublicPage(url, url.origin);
  assert.equal(page.content, content);
});

process.env.NETLIFY = "true";
process.env.AI_API_KEY = "";
const app = require("../server");
const server = app.listen(0);

test.after(() => new Promise((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));

async function postBuild(scan) {
  await new Promise((resolve) => server.listening ? resolve() : server.once("listening", resolve));
  const body = JSON.stringify({ scan });
  return new Promise((resolve, reject) => {
    const request = http.request({
      port: server.address().port,
      path: "/api/build",
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
    }, (response) => {
      let data = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => data += chunk);
      response.on("end", () => resolve({ status: response.statusCode, body: JSON.parse(data) }));
    });
    request.on("error", reject);
    request.end(body);
  });
}

async function postAiEdit(manual, instruction, { images = [], imageUpload = "" } = {}) {
  return postJson("/api/ai-edit", { manual, instruction, images, imageUpload });
}

async function postJson(pathname, value) {
  await new Promise((resolve) => server.listening ? resolve() : server.once("listening", resolve));
  const body = JSON.stringify(value);
  return new Promise((resolve, reject) => {
    const request = http.request({
      port: server.address().port,
      path: pathname,
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const responseBody = Buffer.concat(chunks);
        const contentType = response.headers["content-type"] || "";
        resolve({
          status: response.statusCode,
          body: contentType.includes("application/json") ? JSON.parse(responseBody.toString("utf8")) : responseBody
        });
      });
    });
    request.on("error", reject);
    request.end(body);
  });
}

test("AI editor keeps only the requested existing section", async () => {
  const result = await postAiEdit({
    title: "WebODM Manual",
    sections: [
      { id: "setup", title: "1. Setup", steps: [] },
      { id: "download", title: "2. Download WebODM - Free Drone Mapping Software", steps: ["Open the download page."] },
      { id: "community", title: "3. Community", steps: [] }
    ]
  }, "amake sudu download section er manual banai dao");

  assert.equal(result.status, 200);
  assert.deepEqual(result.body.manual.sections.map((section) => section.id), ["download"]);
  assert.match(result.body.summary, /শুধু/);
});

test("AI editor adds an instruction line to the named section", async () => {
  const manual = {
    title: "WebODM Manual",
    sections: [
      { id: "setup", title: "1. Setup", steps: [] },
      { id: "download", title: "2. Download WebODM", steps: ["Open the download page."] }
    ]
  };
  const result = await postAiEdit(manual, "section 2-এ new line add: Verify the file before installing");

  assert.equal(result.status, 200);
  assert.deepEqual(result.body.manual.sections[1].steps, [
    "Open the download page.",
    "Verify the file before installing"
  ]);
});

test("AI editor scopes an 'only' instruction without removing other sections", async () => {
  const result = await postAiEdit({
    title: "WebODM Manual",
    sections: [
      { id: "setup", title: "1. Setup", steps: [] },
      { id: "download", title: "2. Download WebODM", steps: [] }
    ]
  }, "only add a new line to Download section: Verify the file");

  assert.equal(result.status, 200);
  assert.deepEqual(result.body.manual.sections.map((section) => section.id), ["setup", "download"]);
  assert.deepEqual(result.body.manual.sections[1].steps, ["Verify the file"]);
});

test("AI editor removes a numbered line from the named section", async () => {
  const result = await postAiEdit({
    title: "WebODM Manual",
    sections: [
      { id: "setup", title: "1. Setup", steps: [] },
      { id: "download", title: "2. Download WebODM", steps: ["Open the download page.", "Choose your operating system."] }
    ]
  }, "section 2 line 1 delete");

  assert.equal(result.status, 200);
  assert.deepEqual(result.body.manual.sections[1].steps, ["Choose your operating system."]);
});

test("AI editor attaches an uploaded image to the named section", async () => {
  const result = await postAiEdit({
    title: "WebODM Manual",
    sections: [{ id: "download", title: "Download WebODM", url: "https://example.com/download", steps: [] }]
  }, "এই ছবিটি Download section-এ যোগ করো", {
    imageUpload: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE="
  });

  assert.equal(result.status, 200);
  assert.deepEqual(result.body.imageAction, {
    action: "add",
    imageSource: "upload",
    sectionId: "download",
    caption: "Download WebODM"
  });
});

test("AI editor adds an image from a user-provided URL", async () => {
  const result = await postAiEdit({
    title: "WebODM Manual",
    sections: [{ id: "download", title: "Download WebODM", steps: [] }]
  }, "Download section-এ image যোগ করুন: https://example.com/diagram.png");

  assert.equal(result.status, 200);
  assert.deepEqual(result.body.imageAction, {
    action: "add",
    imageSource: "url",
    sectionId: "download",
    url: "https://example.com/diagram.png",
    caption: "Download WebODM"
  });
});

test("AI editor removes the requested existing section image", async () => {
  const result = await postAiEdit({
    title: "WebODM Manual",
    sections: [{ id: "download", title: "Download WebODM", steps: [] }]
  }, "Download section থেকে image remove করো", {
    images: [{ id: "download-image", section: "download", caption: "Installer screenshot", source: "screenshot" }]
  });

  assert.equal(result.status, 200);
  assert.deepEqual(result.body.imageAction, { action: "remove", imageId: "download-image" });
});

test("image URL import rejects private network addresses", async () => {
  const result = await postJson("/api/image", { url: "http://127.0.0.1/" });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /নিরাপত্তা সীমার বাইরে/);
});

test("uploaded section images are included in Word and PDF exports", async () => {
  const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8ioAAAAASUVORK5CYII=";
  const payload = {
    manual: {
      title: "Image Manual",
      subtitle: "Test",
      website: "https://example.com",
      sections: [{ id: "download", title: "Download", steps: [] }]
    },
    screenshots: [{ id: "test-image", section: "download", caption: "Example image", dataUrl: image }]
  };

  const docx = await postJson("/api/export/docx", payload);
  assert.equal(docx.status, 200);
  assert(Object.keys(unzipSync(docx.body)).some((name) => name.startsWith("word/media/")));

  const pdf = await postJson("/api/export/pdf", payload);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.body.subarray(0, 4).toString("ascii"), "%PDF");
});

test("server refuses login and low-evidence scans", async () => {
  const page = {
    title: "ComMicPlan",
    url: "https://example.com/organizations",
    content: "ComMicPlan",
    headings: [],
    buttons: [],
    fields: [],
    links: []
  };
  const shell = await postBuild({
    origin: "https://example.com",
    pages: [page],
    unavailable: []
  });
  assert.equal(shell.status, 400);

  const login = await postBuild({
    origin: "https://example.com",
    pages: [{ ...page, url: "https://example.com/login", content: "Username and password page with enough filler text to pass a simple content check." }],
    unavailable: []
  });
  assert.equal(login.status, 400);
  assert.match(login.body.error, /login/);
});

test("server still builds a factual guide from readable public evidence", async () => {
  const result = await postBuild({
    origin: "https://example.com",
    pages: [{
      title: "Organizations",
      url: "https://example.com/organizations",
      summary: "Manage organization profiles.",
      content: "Organization management dashboard. View and search your organizations, review status, open each organization profile, and use the available actions to manage its details.",
      headings: [{ level: 1, text: "Organizations" }],
      buttons: [{ label: "Search", type: "button" }],
      fields: [{ label: "Search organizations", type: "search", required: false }],
      links: [{ label: "Organization profile", url: "https://example.com/organizations/1" }]
    }],
    unavailable: []
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.generationMode, "public-guide");
  assert(result.body.manual.sections[0].steps.some((step) => step.includes("Search")));
});

test("server downloads a Chrome-loadable extension archive", async () => {
  await new Promise((resolve) => server.listening ? resolve() : server.once("listening", resolve));
  const response = await new Promise((resolve, reject) => {
    http.get({ port: server.address().port, path: "/api/extension/download" }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], body: Buffer.concat(chunks) }));
    }).on("error", reject);
  });
  assert.equal(response.status, 200);
  assert.equal(response.type, "application/zip");

  const files = unzipSync(response.body);
  assert.deepEqual(Object.keys(files).sort(), [
    "manifest.json",
    "popup.css",
    "popup.html",
    "popup.js",
    "preview.css",
    "preview.html",
    "preview.js"
  ].sort());
  const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
  assert.equal(manifest.manifest_version, 3);
  assert(new TextDecoder().decode(files["popup.js"]).includes("pendingLoginScan"));
});
