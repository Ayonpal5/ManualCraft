const generateButton = document.getElementById("generate");
const urlInput = document.getElementById("url");
const purposeInput = document.getElementById("purpose");
const status = document.getElementById("status");
const openLoginSiteButton = document.getElementById("open-login-site");
const downloadExtensionButton = document.getElementById("download-extension");
const workspace = document.getElementById("workspace");
const sectionList = document.getElementById("section-list");
const documentView = document.getElementById("document");
let scan = null;
let manual = null;
let markdown = "";
let screenshots = [];
let screenshotUndo = null;
let loginSiteUrl = "";

generateButton.addEventListener("click", generate);
openLoginSiteButton.addEventListener("click", () => {
  if (!loginSiteUrl) return;
  window.open(loginSiteUrl, "_blank", "noopener,noreferrer");
  setStatus("নতুন tab-এ site-এর login/MFA শেষ করুন। তারপর ওই page থেকে ManualCraft Chrome extension খুলে scan করুন।");
});
downloadExtensionButton.addEventListener("click", downloadExtension);

async function downloadExtension() {
  downloadExtensionButton.disabled = true;
  setStatus("Chrome extension ZIP যাচাই করা হচ্ছে…");
  try {
    const response = await fetch("/downloads/manualcraft-chrome-extension.zip");
    if (!response.ok) throw new Error(`ZIP download ব্যর্থ হয়েছে (HTTP ${response.status})।`);
    if (!response.headers.get("content-type")?.includes("application/zip")) {
      throw new Error("সার্ভার valid ZIP পাঠায়নি। পরে আবার চেষ্টা করুন।");
    }
    const blob = await response.blob();
    const bytes = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    if (bytes.length !== 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
      throw new Error("ডাউনলোড করা ফাইলটি valid ZIP নয়। পরে আবার চেষ্টা করুন।");
    }
    downloadBlob(blob, "manualcraft-chrome-extension.zip");
    setStatus("Chrome extension ZIP download শুরু হয়েছে।");
  } catch (error) {
    setStatus(error.message || "Chrome extension ZIP download করা যায়নি।", true);
  } finally {
    downloadExtensionButton.disabled = false;
  }
}

async function generate() {
  try {
    workspace.hidden = true;
    scan = null;
    manual = null;
    markdown = "";
    screenshots = [];
    manualUndo = null;
    screenshotUndo = null;
    document.getElementById("ai-undo").disabled = true;
    loginSiteUrl = "";
    openLoginSiteButton.hidden = true;
    setBusy(true, "ওয়েবসাইট public পেজ ও structure পড়া হচ্ছে…");
    const response = await fetch("/api/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: urlInput.value })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    scan = result;

    const buildResponse = await fetch("/api/build", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scan, purpose: purposeInput.value })
    });
    const build = await buildResponse.json();
    if (!buildResponse.ok) throw new Error(build.error);
    manual = build.manual;
    markdown = build.markdown;
    screenshots = [];
    render();
    const screenshotResult = await addAutomaticScreenshots();
    rebuildMarkdown();
    const unavailableMessage = scan.unavailable.length
      ? ` ${scan.unavailable.length}টি linked page পড়া যায়নি; details manual-এ আছে।`
      : "";
    const manualMessage = build.generationMode === "public-guide"
      ? `${scan.pages.length}টি page থেকে public guide তৈরি হয়েছে। বিস্তারিত task-specific SOP-এর জন্য AI provider configure করুন.${unavailableMessage}`
      : `${scan.pages.length}টি public page থেকে manual তৈরি হয়েছে।${unavailableMessage}`;
    if (screenshotResult.failures.length) {
      setStatus(
        `${manualMessage} ${screenshots.length}/${screenshotResult.total}টি screenshot যোগ হয়েছে। প্রথম সমস্যা: ${screenshotResult.failures[0]}`,
        true
      );
    } else {
      setStatus(`${manualMessage} ${screenshots.length}টি screenshot যোগ হয়েছে।`);
    }
  } catch (error) {
    const message = error.message || "Manual তৈরি করা যায়নি।";
    if (/login/i.test(message)) {
      let url;
      try {
        url = new URL(urlInput.value);
      } catch (urlError) {
        setStatus(`${message} Login page link খোলা যায়নি: ${urlError.message}`, true);
        return;
      }
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) {
        loginSiteUrl = url.href;
        openLoginSiteButton.hidden = false;
        setStatus(`${message} Chrome session এই web app ব্যবহার করতে পারে না। Login শেষ হলে target page-এর Chrome extension দিয়ে scan করুন।`, true);
        return;
      }
    }
    setStatus(message, true);
  } finally {
    setBusy(false);
  }
}

function render() {
  workspace.hidden = false;
  document.getElementById("document-title").textContent = manual.title;
  sectionList.replaceChildren();
  manual.sections.forEach((section, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `section-link${index === 0 ? " active" : ""}`;
    button.textContent = section.title;
    button.addEventListener("click", () => {
      sectionList.querySelectorAll("button").forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      documentView.querySelector(`[id="${CSS.escape(section.id)}"]`)?.scrollIntoView({ behavior: "smooth" });
    });
    sectionList.append(button);
  });
  renderDocument();
}

function renderDocument() {
  let html = `<h1>${escapeHtml(manual.title)}</h1>
    <p><strong>${escapeHtml(manual.subtitle)}</strong></p>
    ${manual.organization ? `<p><strong>প্রতিষ্ঠান:</strong> ${escapeHtml(manual.organization)}</p>` : ""}
    <p><strong>ওয়েবসাইট:</strong> <a href="${escapeHtml(manual.website)}">${escapeHtml(manual.website)}</a></p>
    ${manual.purpose ? `<p><strong>উদ্দেশ্য:</strong> ${escapeHtml(manual.purpose)}</p>` : ""}`;

  manual.sections.forEach((section) => {
    const shots = screenshots.filter((item) => item.section === section.id);
    html += `<section id="${escapeHtml(section.id)}"><h2>${escapeHtml(section.title)}</h2>
      ${section.url ? `<p><a href="${escapeHtml(section.url)}">${escapeHtml(section.url)}</a></p>` : ""}
      ${section.summary ? `<p>${escapeHtml(section.summary)}</p>` : ""}
      <ol>${section.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol>
      ${section.example ? `<p><strong>উদাহরণ:</strong> ${escapeHtml(section.example)}</p>` : ""}
      ${shots.map((shot) => `<figure class="screenshot"><img src="${escapeHtml(shot.dataUrl)}" alt="${escapeHtml(shot.caption || section.title)}"><figcaption>${escapeHtml(shot.caption || "Captured screenshot")}</figcaption></figure>`).join("")}
      </section>`;
  });
  documentView.innerHTML = html;
}

async function addAutomaticScreenshots() {
  if (!manual?.sections?.length) return { total: 0, failures: [] };
  const targets = manual.sections
    .map((section) => ({ section, url: section.url }))
    .filter((item) => item.url);
  const failures = [];

  for (let index = 0; index < targets.length; index += 1) {
    const target = targets[index];
    try {
      setStatus(`Screenshot যোগ হচ্ছে ${index + 1}/${targets.length}: ${target.section.title}`);
      const response = await fetch("/api/screenshot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target.url })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      if (!result.dataUrl) throw new Error("Screenshot data পাওয়া যায়নি।");
      screenshots = screenshots.filter((item) =>
        item.section !== target.section.id || (item.source && item.source !== "screenshot"));
      screenshots.push({
        id: createImageId(),
        section: target.section.id,
        source: "screenshot",
        caption: `${target.section.title} — Screenshot`,
        dataUrl: result.dataUrl
      });
      renderDocument();
    } catch (error) {
      failures.push(`${target.section.title}: ${error.message || "Screenshot তৈরি হয়নি"}`);
    }
  }
  return { total: targets.length, failures };
}

let manualUndo = null;

function addChatMessage(role, text) {
  const chat = document.getElementById("ai-chat");
  const message = document.createElement("div");
  message.className = `ai-message ${role}`;
  message.textContent = text;
  chat.append(message);
  chat.scrollTop = chat.scrollHeight;
}

function rebuildMarkdown() {
  const lines = [`# ${manual.title}`, manual.subtitle || "", "", `**Organization:** ${manual.organization || "-"}`, `**Website:** ${manual.website}`, ""];
  if (manual.purpose) lines.push("## Purpose", "", manual.purpose, "");
  for (const section of manual.sections) {
    lines.push(`## ${section.title}`, "");
    if (section.url) lines.push(`- **Link:** ${section.url}`);
    if (section.summary) lines.push(`- **Description:** ${section.summary}`);
    section.steps.forEach((step, index) => lines.push(`${index + 1}. ${step}`));
    if (section.example) lines.push("", `**Example:** ${section.example}`, "");
    screenshots.filter((image) => image.section === section.id).forEach((image) => {
      lines.push(`![${String(image.caption || section.title).replace(/[\]\\]/g, "")}](${image.dataUrl})`, "");
    });
  }
  markdown = lines.join("\n");
}

function createImageId() {
  return `image-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(new Error("ছবি পড়া যায়নি।")));
    reader.readAsDataURL(file);
  });
}

async function sendAiInstruction() {
  const input = document.getElementById("ai-input");
  const imageInput = document.getElementById("ai-image");
  const file = imageInput.files[0];
  const instruction = input.value.trim() || (file ? "এই ছবিটি manual-এ যোগ করুন" : "");
  if (!instruction) {
    setStatus("AI-কে add/edit/remove instruction লিখুন।", true);
    return;
  }
  if (file && !["image/jpeg", "image/png"].includes(file.type)) {
    setStatus("শুধু JPEG বা PNG image attach করুন।", true);
    return;
  }
  if (file && file.size > 5_000_000) {
    setStatus("Image ৫ MB সীমার মধ্যে রাখুন।", true);
    return;
  }
  try {
    setBusy(true, "AI manual পরিবর্তন করছে…");
    const imageUpload = file ? await readImageFile(file) : "";
    addChatMessage("user", `${instruction}${file ? ` [ছবি: ${file.name}]` : ""}`);
    const response = await fetch("/api/ai-edit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        manual,
        instruction,
        imageUpload,
        images: screenshots.map(({ id, section, caption, source }) => ({ id, section, caption, source }))
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);

    const updatedScreenshots = screenshots.filter((image) =>
      result.manual.sections.some((section) => section.id === image.section));
    if (result.imageAction?.action === "remove") {
      const imageIndex = updatedScreenshots.findIndex((image) => image.id === result.imageAction.imageId);
      if (imageIndex < 0) throw new Error("যে image-টি বাদ দিতে বলেছেন সেটি পাওয়া যায়নি।");
      updatedScreenshots.splice(imageIndex, 1);
    } else if (result.imageAction?.action === "add") {
      let dataUrl;
      if (result.imageAction.imageSource === "upload") {
        dataUrl = imageUpload;
      } else {
        const endpoint = result.imageAction.imageSource === "screenshot" ? "/api/screenshot" : "/api/image";
        const imageResponse = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: result.imageAction.url })
        });
        const imageResult = await imageResponse.json();
        if (!imageResponse.ok) throw new Error(imageResult.error || "Image যোগ করা যায়নি।");
        dataUrl = imageResult.dataUrl;
      }
      if (!dataUrl) throw new Error("Image data পাওয়া যায়নি।");
      updatedScreenshots.push({
        id: createImageId(),
        section: result.imageAction.sectionId,
        source: result.imageAction.imageSource,
        caption: result.imageAction.caption,
        dataUrl
      });
    }

    manualUndo = manual ? JSON.parse(JSON.stringify(manual)) : null;
    screenshotUndo = JSON.parse(JSON.stringify(screenshots));
    manual = result.manual;
    screenshots = updatedScreenshots;
    input.value = "";
    imageInput.value = "";
    rebuildMarkdown();
    render();
    workspace.hidden = false;
    document.getElementById("ai-undo").disabled = !manualUndo && !screenshotUndo;
    addChatMessage("assistant", result.summary);
    setStatus("Manual AI দিয়ে update হয়েছে।");
  } catch (error) {
    addChatMessage("assistant", error.message || "AI edit করা যায়নি।");
    setStatus(error.message || "AI edit করা যায়নি।", true);
  } finally {
    setBusy(false);
  }
}

document.getElementById("ai-send").addEventListener("click", sendAiInstruction);
document.getElementById("ai-input").addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") sendAiInstruction();
});
document.getElementById("ai-undo").addEventListener("click", () => {
  if (!manualUndo && !screenshotUndo) return;
  if (manualUndo) manual = manualUndo;
  manualUndo = null;
  if (screenshotUndo) screenshots = screenshotUndo;
  screenshotUndo = null;
  rebuildMarkdown();
  render();
  document.getElementById("ai-undo").disabled = true;
  addChatMessage("assistant", "শেষ পরিবর্তন undo করা হয়েছে।");
  setStatus("শেষ AI পরিবর্তন undo হয়েছে।");
});

document.getElementById("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(markdown);
    setStatus("Manual কপি হয়েছে।");
  } catch {
    setStatus("কপি করা যায়নি।", true);
  }
});

document.getElementById("download-md").addEventListener("click", () => {
  downloadBlob(new Blob([markdown], { type: "text/markdown;charset=utf-8" }), "website-manual.md");
});

document.getElementById("download-docx").addEventListener("click", async () => {
  await downloadExport("/api/export/docx", "website-manual.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
});

document.getElementById("download-pdf").addEventListener("click", async () => {
  await downloadExport("/api/export/pdf", "website-manual.pdf", "application/pdf");
});

document.getElementById("auto-screenshot").addEventListener("click", async () => {
  if (!manual || !scan) return;
  try {
    setBusy(true, "Manual section অনুযায়ী public screenshot তৈরি হচ্ছে…");
    const targets = manual.sections
      .map((section) => ({ section, url: section.url }))
      .filter((item) => item.url);
    if (!targets.length) targets.push({ section: manual.sections[0], url: scan.startUrl });

    for (let index = 0; index < targets.length; index += 1) {
      const target = targets[index];
      setStatus(`Screenshot তৈরি হচ্ছে ${index + 1}/${targets.length}: ${target.section.title}`);
      const response = await fetch("/api/screenshot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target.url })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      screenshots = screenshots.filter((item) =>
        item.section !== target.section.id || (item.source && item.source !== "screenshot"));
      screenshots.push({
        id: createImageId(),
        section: target.section.id,
        source: "screenshot",
        caption: `${target.section.title} — Screenshot`,
        dataUrl: result.dataUrl
      });
    }
    rebuildMarkdown();
    renderDocument();
    setStatus(`${targets.length}টি section-এর screenshot যোগ হয়েছে।`);
  } catch (error) {
    setStatus(error.message || "Screenshot তৈরি করা যায়নি।", true);
  } finally {
    setBusy(false);
  }
});

async function downloadExport(endpoint, filename, contentType) {
  try {
    setBusy(true, "Export তৈরি হচ্ছে…");
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ manual, screenshots })
    });
    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error);
    }
    const blob = await response.blob();
    downloadBlob(new Blob([await blob.arrayBuffer()], { type: contentType }), filename);
  } catch (error) {
    setStatus(error.message || "Export তৈরি করা যায়নি।", true);
  } finally {
    setBusy(false);
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[character]);
}

function setBusy(isBusy, message) {
  generateButton.disabled = isBusy;
  document.getElementById("auto-screenshot").disabled = isBusy;
  document.getElementById("ai-send").disabled = isBusy;
  document.getElementById("ai-input").disabled = isBusy;
  document.getElementById("ai-image").disabled = isBusy;
  document.querySelectorAll(".actions button").forEach((button) => button.disabled = isBusy);
  if (message) setStatus(message);
}

function setStatus(message, isError = false) {
  status.classList.toggle("error", isError);
  status.textContent = message;
}
