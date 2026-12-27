const PAGE_LIMIT = 12;
const MAX_PAGE_BYTES = 2000000;
const REQUEST_TIMEOUT_MS = 3000;
const generateButton = document.getElementById("generate");
const scanButton = document.getElementById("scan-site");
const resumeScanButton = document.getElementById("resume-scan");
const status = document.getElementById("status");
const resultSection = document.getElementById("result-section");
const result = document.getElementById("result");
const requestInput = document.getElementById("request");
const siteUrlInput = document.getElementById("site-url");
let currentExportHtml = "";
let wamsMode = false;
const wamsScreenshots = {};
let currentScan = null;
const screenshots = [];
const PENDING_LOGIN_KEY = "pendingLoginScan";
let pendingLoginScan = null;
let pendingLoginReady;

function clearPreviousResult() {
  resultSection.hidden = true;
  result.textContent = "";
  currentExportHtml = "";
  currentScan = null;
  wamsMode = false;
  screenshots.splice(0);
  Object.keys(wamsScreenshots).forEach((key) => delete wamsScreenshots[key]);
}

scanButton.addEventListener("click", async () => {
  try {
    await pendingLoginReady;
    clearPreviousResult();
    setBusy(true, "Chrome-এর page পড়া হচ্ছে…");
    const startUrl = parsePublicUrl(siteUrlInput.value);
    await clearPendingIfDifferent(startUrl.href);
    const scan = await scanSite(startUrl);
    await clearPendingLoginScan();
    screenshots.splice(0);
    Object.keys(wamsScreenshots).forEach((key) => delete wamsScreenshots[key]);
    currentScan = scan;
    const isWams = isWamsSite(scan.origin);
    wamsMode = isWams;
    populateScreenshotSections(scan, isWams);
    result.textContent = isWams
      ? createWamsStaffManual(requestInput.value.trim())
      : createSiteSop(scan, requestInput.value.trim());
    currentExportHtml = isWams
      ? createWamsReportHtml(requestInput.value.trim())
      : createReportHtml(scan, requestInput.value.trim());
    resultSection.hidden = false;
    const unavailableMessage = scan.unavailable.length
      ? ` ${scan.unavailable.length}টি page পড়া যায়নি; details manual-এ আছে।`
      : "";
    setStatus(`${scan.pages.length}টি পেজ পড়া হয়েছে।${unavailableMessage}`, scan.unavailable.length > 0);
  } catch (error) {
    await handleScanFailure(error, "all");
  } finally {
    setBusy(false);
  }
});

generateButton.addEventListener("click", async () => {
  try {
    await pendingLoginReady;
    clearPreviousResult();
    setBusy(true, "পেজ পড়া হচ্ছে…");
    const startUrl = parsePublicUrl(siteUrlInput.value);
    await clearPendingIfDifferent(startUrl.href);
    const scan = await scanSite(startUrl, 1);
    await clearPendingLoginScan();
    screenshots.splice(0);
    Object.keys(wamsScreenshots).forEach((key) => delete wamsScreenshots[key]);
    currentScan = scan;
    const isWams = isWamsSite(scan.origin);
    wamsMode = isWams;
    populateScreenshotSections(scan, isWams);
    result.textContent = isWams
      ? createWamsStaffManual(requestInput.value.trim())
      : createManual(scan.pages[0], requestInput.value.trim());
    currentExportHtml = isWams
      ? createWamsReportHtml(requestInput.value.trim())
      : createReportHtml(scan, requestInput.value.trim());
    resultSection.hidden = false;
    setStatus("এই লিংকের ম্যানুয়াল তৈরি হয়েছে।");
  } catch (error) {
    await handleScanFailure(error, "single");
  } finally {
    setBusy(false);
  }
});

resumeScanButton.addEventListener("click", async () => {
  await pendingLoginReady;
  if (!pendingLoginScan) {
    setStatus("চালিয়ে যাওয়ার মতো কোনো pending scan নেই।", true);
    return;
  }
  siteUrlInput.value = pendingLoginScan.url;
  requestInput.value = pendingLoginScan.purpose || "";
  resumeScanButton.hidden = true;
  if (pendingLoginScan.mode === "single") generateButton.click();
  else scanButton.click();
});

document.getElementById("capture-screenshot").addEventListener("click", async () => {
  if (!currentScan) {
    setStatus("প্রথমে website analyze করে manual তৈরি করুন।", true);
    return;
  }

  try {
    setBusy(true, "বর্তমান পেজের screenshot নেওয়া হচ্ছে…");
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || typeof tab.windowId !== "number") throw new Error("সক্রিয় website tab পাওয়া যায়নি।");

    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: "jpeg",
      quality: 88
    });
    const section = document.getElementById("screenshot-section").value;
    const caption = document.getElementById("screenshot-caption").value.trim();
    if (wamsMode) wamsScreenshots[section] = dataUrl;
    else screenshots.push({ section, caption, dataUrl });
    refreshExports();

    setStatus("Screenshot সংশ্লিষ্ট section-এর সাথে যোগ হয়েছে।");
  } catch (error) {
    setStatus(error.message || "Screenshot নেওয়া যায়নি।", true);
  } finally {
    setBusy(false);
  }
});

document.getElementById("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(result.textContent);
    setStatus("ম্যানুয়াল কপি হয়েছে।");
  } catch {
    setStatus("কপি করা যায়নি—ম্যানুয়ালটি নির্বাচন করে কপি করুন।", true);
  }
});

document.getElementById("save").addEventListener("click", () => {
  downloadFile(result.textContent, "website-manual.md", "text/markdown;charset=utf-8");
});

document.getElementById("save-doc").addEventListener("click", () => {
  const html = currentExportHtml || createTextReportHtml(result.textContent);
  downloadFile(`\ufeff${wrapWordDocument(html)}`, "website-manual.doc", "application/msword;charset=utf-8");
});

document.getElementById("save-pdf").addEventListener("click", async () => {
  let previewTab;
  try {
    const key = `pdf-preview:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const html = currentExportHtml || createTextReportHtml(result.textContent);
    previewTab = openUserTab("about:blank");
    await chrome.storage.local.set({ [key]: html });
    previewTab.location.replace(`${chrome.runtime.getURL("preview.html")}?key=${encodeURIComponent(key)}`);
  } catch (error) {
    if (previewTab) previewTab.close();
    setStatus(error.message || "PDF print view খোলা যায়নি।", true);
  }
});

async function scanSite(startUrl, pageLimit) {
  const limit = pageLimit || PAGE_LIMIT;
  const origin = startUrl.origin;
  const firstPage = await fetchPublicPage(startUrl, origin);
  const pages = [firstPage];
  const visited = new Set([firstPage.url]);
  const queue = firstPage.links.map((link) => link.url);
  const unavailable = [];

  while (queue.length && pages.length < limit) {
    const nextUrl = queue.shift();
    if (!nextUrl || visited.has(nextUrl)) continue;
    visited.add(nextUrl);

    try {
      const page = await fetchPublicPage(new URL(nextUrl), origin);
      pages.push(page);
      page.links.forEach((link) => {
        if (!visited.has(link.url) && !queue.includes(link.url) && queue.length < limit * 4) {
          queue.push(link.url);
        }
      });
    } catch (error) {
      if (error.code === "LOGIN_REQUIRED") throw error;
      unavailable.push({ url: nextUrl, reason: error.message || "পাবলিকভাবে পড়া যায়নি" });
    }
  }

  return {
    origin,
    startUrl: `${startUrl.origin}${startUrl.pathname}${startUrl.search}`,
    pages,
    pageLimit: limit,
    unavailable
  };
}

async function captureLivePage(url, tabId) {
  if (!chrome.tabs || !chrome.scripting) return null;

  try {
    const tab = tabId
      ? await chrome.tabs.get(tabId)
      : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab?.id || !tab.url) return null;

    const tabUrl = new URL(tab.url);
    if (tabUrl.origin !== url.origin) return null;
    const currentPath = `${tabUrl.pathname}${tabUrl.search}`;
    const requestedPath = `${url.pathname}${url.search}`;
    const isLoginRoute = isAuthenticationPath(tabUrl.pathname);
    if (currentPath !== requestedPath && !isLoginRoute) return null;

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async () => {
        let previousText = "";
        let stableReadings = 0;
        for (let attempt = 0; attempt < 12; attempt += 1) {
          const root = document.querySelector("main,article,[role='main']") || document.body;
          const text = String(root?.innerText || root?.textContent || "").replace(/\s+/g, " ").trim();
          const enoughText = text.length >= 80 || document.querySelector('input[type="password"]');
          stableReadings = text === previousText && enoughText ? stableReadings + 1 : 0;
          if (attempt >= 2 && stableReadings >= 2) break;
          previousText = text;
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        const cleanText = (value) => (value || "").replace(/\s+/g, " ").trim().slice(0, 240);
        const visible = (element) =>
          !element.hidden &&
          element.getAttribute("aria-hidden") !== "true" &&
          !/display\s*:\s*none|visibility\s*:\s*hidden/i.test(element.getAttribute("style") || "");
        const labelFor = (element) => cleanText(
          element.getAttribute("aria-label") ||
          (element.labels ? Array.from(element.labels).map((item) => item.innerText || item.textContent).join(" ") : "") ||
          element.getAttribute("placeholder") ||
          element.getAttribute("title") ||
          element.innerText ||
          element.textContent ||
          element.name ||
          "নামহীন"
        );
        const elements = (selector) => Array.from(document.querySelectorAll(selector)).filter(visible);
        const headings = elements("h1, h2, h3, h4, h5, h6")
          .map((element) => ({
            level: Number(element.tagName.slice(1)),
            text: cleanText(element.innerText || element.textContent)
          }))
          .filter((heading) => heading.text)
          .slice(0, 40);
        const buttons = elements("button, input[type='button'], input[type='submit'], [role='button']")
          .map((element) => ({
            label: labelFor(element),
            type: element.getAttribute("type") || ""
          }))
          .filter((button) => button.label !== "নামহীন")
          .slice(0, 50);
        const forms = elements("form").map((form) => ({
          fields: Array.from(form.querySelectorAll("input, select, textarea"))
            .filter(visible)
            .filter((field) => !["password", "hidden", "file"].includes((field.type || "").toLowerCase()))
            .map((field) => ({
              label: labelFor(field),
              type: field.tagName.toLowerCase() === "textarea" ? "লম্বা লেখা" :
                field.tagName.toLowerCase() === "select" ? "তালিকা" :
                  ({ email: "ইমেইল", search: "সার্চ", number: "সংখ্যা", date: "তারিখ", checkbox: "চেকবক্স", radio: "বিকল্প" }[field.type] || "লেখা"),
              required: field.required
            }))
            .slice(0, 30)
        })).slice(0, 10);
        const links = elements("a[href]")
          .map((anchor) => {
            try {
              const linkUrl = new URL(anchor.href, location.href);
              if (linkUrl.origin !== location.origin || !["http:", "https:"].includes(linkUrl.protocol)) return null;
              return {
                label: cleanText(anchor.innerText || anchor.textContent || anchor.getAttribute("aria-label") || anchor.title),
                url: `${linkUrl.origin}${linkUrl.pathname}${linkUrl.search}`
              };
            } catch {
              return null;
            }
          })
          .filter((link) => link && link.label)
          .filter((link, index, list) => list.findIndex((candidate) => candidate.url === link.url) === index)
          .slice(0, 60);
        const images = elements("img[src]")
          .map((image) => {
            try {
              const imageUrl = new URL(image.currentSrc || image.src, location.href);
              if (!["http:", "https:"].includes(imageUrl.protocol)) return null;
              return { alt: cleanText(image.alt || image.title || "সাইটের ছবি"), url: imageUrl.href };
            } catch {
              return null;
            }
          })
          .filter(Boolean)
          .filter((image, index, list) => list.findIndex((item) => item.url === image.url) === index)
          .slice(0, 5);
        const description = document.querySelector('meta[name="description"]')?.content;
        const contentRoot = document.querySelector("main,article,[role='main']") || document.body;
        return {
          title: cleanText(document.title),
          url: `${location.origin}${location.pathname}${location.search}`,
          summary: cleanText(description) || headings.slice(0, 4).map((heading) => heading.text).join(" · "),
          content: String(contentRoot?.innerText || contentRoot?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 4000),
          requiresLogin: Boolean(document.querySelector('input[type="password"]')),
          headings,
          buttons,
          forms,
          links,
          images
        };
      }
    });

    const page = results[0]?.result;
    if (!page) return null;
    const pageUrl = new URL(page.url);
    const isRequestedPage = `${pageUrl.pathname}${pageUrl.search}` === `${url.pathname}${url.search}`;
    const isLoginRedirect = !isRequestedPage && isAuthenticationPath(pageUrl.pathname);
    if (!isRequestedPage && !page.requiresLogin && !isLoginRedirect) return null;
    return isLoginRedirect
      ? { ...page, requiresLogin: true }
      : page;
  } catch {
    return null;
  }
}

async function capturePageInBrowserTab(url, expectedOrigin) {
  if (!chrome.tabs?.create || !chrome.scripting) return null;
  let tab;
  try {
    tab = await chrome.tabs.create({ url: url.href, active: false });
    if (!tab.id) throw new Error("পেজ খোলার জন্য browser tab তৈরি হয়নি।");
    await waitForTabToLoad(tab.id);
    const loadedTab = await chrome.tabs.get(tab.id);
    if (!loadedTab.url || new URL(loadedTab.url).origin !== expectedOrigin) {
      throw loginRequiredError(url);
    }
    const page = await captureLivePage(url, tab.id);
    if (!page) throw new Error("Browser থেকে page content পড়া যায়নি।");
    if (new URL(page.url).origin !== expectedOrigin) {
      throw loginRequiredError(url);
    }
    if (page.requiresLogin) {
      throw loginRequiredError(page.url);
    }
    if (!hasSufficientPageEvidence(page)) {
      throw new Error("এই page-এ manual তৈরির মতো পড়ার উপযোগী লেখা বা UI পাওয়া যায়নি। Chrome-এ page খুলে, login দরকার হলে login করে আবার scan করুন।");
    }
    return page;
  } finally {
    if (tab?.id) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch (error) {
        if (!/No tab with id/.test(error.message || "")) throw error;
      }
    }
  }
}

function waitForTabToLoad(tabId) {
  return new Promise((resolve, reject) => {
    let timer;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") finish();
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    timer = setTimeout(() => finish(new Error("Browser tab load-এর সময়সীমা পেরিয়েছে।")), 20000);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") finish();
    }).catch(finish);
  });
}

async function fetchPublicPage(url, expectedOrigin) {
  const livePage = await captureLivePage(url);
  if (livePage?.requiresLogin) {
    throw loginRequiredError(livePage.url);
  }
  if (hasSufficientPageEvidence(livePage)) return livePage;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url.href, {
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
      headers: { Accept: "text/html" }
    });
    const contentType = response.headers.get("content-type") || "";
    const length = Number(response.headers.get("content-length") || 0);

    if (!response.ok) {
      if ([401, 403, 429].includes(response.status)) {
        const rendered = await capturePageInBrowserTab(url, expectedOrigin);
        if (rendered) return rendered;
      }
      throw new Error(`HTTP ${response.status}`);
    }
    if (!contentType.includes("text/html")) throw new Error("HTML পেজ নয়");
    if (length > MAX_PAGE_BYTES) throw new Error("পেজটি ২ MB সীমার চেয়ে বড়");

    const finalUrl = new URL(response.url || url.href);
    if (finalUrl.origin !== expectedOrigin) {
      const rendered = await capturePageInBrowserTab(url, expectedOrigin);
      if (rendered) return rendered;
      throw new Error("অন্য ডোমেইনে redirect হয়েছে");
    }

    const html = await response.text();
    if (html.length > MAX_PAGE_BYTES) throw new Error("পেজটি ২ MB সীমার চেয়ে বড়");
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script,style,noscript,svg").forEach((element) => element.remove());
    const page = extractPage(doc, finalUrl, expectedOrigin);
    if (page.requiresLogin) {
      throw loginRequiredError(page.url);
    }
    if (!hasSufficientPageEvidence(page)) {
      const rendered = await capturePageInBrowserTab(url, expectedOrigin);
      if (hasSufficientPageEvidence(rendered)) return rendered;
      throw new Error("এই page-এ manual তৈরির মতো পড়ার উপযোগী লেখা বা UI পাওয়া যায়নি। Chrome-এ page খুলে, login দরকার হলে login করে আবার scan করুন।");
    }
    return page;
  } catch (error) {
    if (error && error.name === "AbortError") throw new Error("পেজ পড়তে সময়সীমা পেরিয়ে গেছে");
    if (/পড়ার মতো শিরোনাম পাওয়া যায়নি/.test(error.message)) {
      const rendered = await capturePageInBrowserTab(url, expectedOrigin);
      if (rendered) return rendered;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function hasSufficientPageEvidence(page) {
  if (!page || page.requiresLogin) return false;
  const contentLength = String(page.content || "").trim().length;
  const structureCount = (page.headings?.length || 0) +
    (page.buttons?.length || 0) +
    (page.links?.length || 0) +
    (page.forms?.length || 0);
  return contentLength >= 80 || (contentLength >= 30 && structureCount >= 3);
}

function isAuthenticationPath(pathname) {
  return /(?:^|\/)(?:login|log-in|sign-?in|auth)(?:\/|$)/i.test(pathname);
}

function extractPage(doc, pageUrl, expectedOrigin) {
  const cleanText = (value) => (value || "").replace(/\s+/g, " ").trim().slice(0, 240);
  const visible = (element) =>
    !element.hidden &&
    element.getAttribute("aria-hidden") !== "true" &&
    !/display\s*:\s*none|visibility\s*:\s*hidden/i.test(element.getAttribute("style") || "");
  const labelFor = (element) => {
    const label = element.labels && Array.from(element.labels)
      .map((item) => item.innerText || item.textContent).join(" ");
    return cleanText(
      element.getAttribute("aria-label") ||
      label ||
      element.getAttribute("placeholder") ||
      element.getAttribute("title") ||
      element.innerText ||
      element.textContent ||
      element.name ||
      "নামহীন"
    );
  };
  const elements = (selector) => Array.from(doc.querySelectorAll(selector)).filter(visible);

  const headings = elements("h1, h2, h3, h4, h5, h6")
    .map((element) => ({
      level: Number(element.tagName.slice(1)),
      text: cleanText(element.innerText || element.textContent)
    }))
    .filter((heading) => heading.text)
    .slice(0, 40);

  const buttons = elements("button, input[type='button'], input[type='submit'], [role='button']")
    .map((element) => ({
      label: labelFor(element),
      type: element.getAttribute("type") || ""
    }))
    .filter((button) => button.label !== "নামহীন")
    .slice(0, 50);

  const forms = elements("form").map((form) => ({
    fields: Array.from(form.querySelectorAll("input, select, textarea"))
      .filter(visible)
      .filter((field) => !["password", "hidden", "file"].includes((field.type || "").toLowerCase()))
      .map((field) => ({
        label: labelFor(field),
        type: field.tagName.toLowerCase() === "textarea" ? "লম্বা লেখা" :
          field.tagName.toLowerCase() === "select" ? "তালিকা" :
            ({ email: "ইমেইল", search: "সার্চ", number: "সংখ্যা", date: "তারিখ", checkbox: "চেকবক্স", radio: "বিকল্প" }[field.type] || "লেখা"),
        required: field.required
      }))
      .slice(0, 30)
  })).slice(0, 10);

  const links = elements("a[href]")
    .map((anchor) => {
      try {
        const url = new URL(anchor.getAttribute("href"), pageUrl);
        if (url.origin !== expectedOrigin || !["http:", "https:"].includes(url.protocol)) return null;
        return {
          label: cleanText(anchor.innerText || anchor.textContent || anchor.getAttribute("aria-label") || anchor.title),
          url: `${url.origin}${url.pathname}${url.search}`
        };
      } catch {
        return null;
      }
    })
    .filter((link) => link && link.label)
    .filter((link, index, list) => list.findIndex((candidate) => candidate.url === link.url) === index)
    .slice(0, 60);

  const images = elements("img[src]")
    .map((image) => {
      try {
        const url = new URL(image.getAttribute("src"), pageUrl);
        if (!["http:", "https:"].includes(url.protocol)) return null;
        return { alt: cleanText(image.alt || image.title || "সাইটের ছবি"), url: url.href };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .filter((image, index, list) => list.findIndex((item) => item.url === image.url) === index)
    .slice(0, 5);

  const description = doc.querySelector('meta[name="description"]')?.content;
  const contentRoot = doc.querySelector("main,article,[role='main']") || doc.body;
  return {
    title: cleanText(doc.title),
    url: `${pageUrl.origin}${pageUrl.pathname}${pageUrl.search}`,
    summary: cleanText(description) || headings.slice(0, 4).map((heading) => heading.text).join(" · "),
    content: String(contentRoot?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 4000),
    requiresLogin: Boolean(doc.querySelector('input[type="password"]')) || isAuthenticationPath(pageUrl.pathname),
    headings,
    buttons,
    forms,
    links,
    images
  };
}

function parsePublicUrl(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("সম্পূর্ণ লিংক লিখুন, যেমন https://example.com");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("শুধু পাবলিক HTTP/HTTPS লিংক ব্যবহার করুন।");
  }
  return url;
}

function isWamsSite(origin) {
  return /^https?:\/\/wams-gmgi\.vercel\.app(?:\/|$)/i.test(origin);
}

function populateScreenshotSections(scan, isWams) {
  const select = document.getElementById("screenshot-section");
  select.replaceChildren();

  if (isWams) {
    const names = [
      "Daily Attendance Management",
      "Personal Profile",
      "Monthly Attendance",
      "Late Attendance",
      "Office Time Change",
      "Leave Request",
      "Leave Balance",
      "Overtime & Due",
      "Salary Details",
      "Attendance Correction",
      "HR Notifications"
    ];
    names.forEach((name, index) => {
      const option = document.createElement("option");
      option.value = String(index + 1);
      option.textContent = `${index + 1}. ${name}`;
      select.append(option);
    });
    return;
  }

  const general = document.createElement("option");
  general.value = "general";
  general.textContent = "সাধারণ / সামগ্রিক পেজ";
  select.append(general);
  scan.pages.forEach((page, pageIndex) => {
    const option = document.createElement("option");
    option.value = `page-${pageIndex + 1}`;
    option.textContent = `পেজ ${pageIndex + 1}: ${page.title || page.url}`;
    select.append(option);
  });
}

function refreshExports() {
  const request = requestInput.value.trim();
  if (wamsMode) {
    refreshWamsExports();
    return;
  }
  if (!currentScan) return;
  result.textContent = createSiteSop(currentScan, request);
  currentExportHtml = createReportHtml(currentScan, request);
  resultSection.hidden = false;
}

function refreshWamsExports() {
  const request = requestInput.value.trim();
  result.textContent = createWamsStaffManual(request);
  currentExportHtml = createWamsReportHtml(request);
  resultSection.hidden = false;
}

function createWamsStaffManual(request) {
  const lines = [
    "# WAMS | Staff User Manual",
    "Staff User Manual – WAMS",
    "প্রতিষ্ঠান: GMGI Solutions Ltd.",
    "ওয়েবসাইট: https://wams-gmgi.vercel.app/",
    ""
  ];
  if (request) lines.push("## উদ্দেশ্য", "", request, "");

  const topics = [
    ["Daily Attendance Management (Check-In, Check-Out & Break Time – Manual and Live Entry)", [
      "ব্রাউজারে WAMS ওয়েবসাইট খুলুন।",
      "তালিকাভুক্ত Email/User ID এবং Password লিখে Sign In চাপুন।",
      "প্রবেশের পর বাম সাইডবার থেকে My Attendance খুলুন।",
      "Live entry-এর জন্য কাজ শুরুতে অনুমোদিত Work From (Office/Remote ইত্যাদি) নির্বাচন করে Clock In চাপুন।",
      "Break শুরুতে Break বাটন এবং Break শেষ হলে Resume/Break বন্ধ বাটন ব্যবহার করুন।",
      "বর্তমান Break চলমান অবস্থায় Clock Out করবেন না। Break শেষ করে অপেক্ষামূলক কাজ শেষে Clock Out করুন।",
      "Live entry-র বাইরে কোনো Attendance session missing বা ভুল থাকলে My Attendance → Manual Entry নির্বাচন করুন।",
      "তারিখ, Clock In, Clock Out, Break Time, Work From, GMGI/GM Task ও সংশ্লিষ্ট reason পূরণ করুন।",
      "সময় ও তারিখ দুবার যাচাই করে Manual Entry Submit করুন। একই দিনে overlapping বা duplicate entry করবেন না।",
      "কাজ শেষে সাইডবারের নিচের Sign Out বাটনে চাপুন এবং লগইন পেজে ফিরে গেছে কি না নিশ্চিত করুন। Password কাউকে শেয়ার করবেন না।"
    ], "২০ ডিসেম্বর 09:00-এ Clock In, Break-এর সময় Break/Resume, এবং কাজ শেষে Clock Out করুন। রেকর্ড বাদ গেলে প্রকৃত সময় দিয়ে Manual Entry দিন।"],
    ["Personal Profile Management & Information Update", [
      "সাইডবার থেকে Profile খুলুন।",
      "Personal Info ট্যাবে যান।",
      "অনুমোদিত fields-এ Personal Email, Official Gmail, Official OneDrive, Phone Number, ব্যক্তিগত পরিচিতি, ঠিকানা, জরুরি যোগাযোগ এবং অনুমোদিত ব্যাংক তথ্য যাচাই ও update করুন।",
      "Edit Profile থেকে নাম বা ফোন সংক্রান্ত অনুমোদিত অংশ পরিবর্তন করুন।",
      "পরিবর্তনের পর Save All / Save চাপুন এবং পেজ refresh করে ফলাফল যাচাই করুন।",
      "Password পরিবর্তন করতে profile-এর Password section ব্যবহার করুন।",
      "Team Member Details তথ্য read-only হিসেবে দেখুন। Permission না থাকলে নিজে অনুমান করে পরিবর্তন না করে Admin/HR-কে অনুরোধ করুন।"
    ], "ফোন নম্বর বদলালে Profile → Personal Info-তে editযোগ্য Phone Number field update করে Save চাপুন, refresh করে তথ্যটি যাচাই করুন।"],
    ["Monthly Attendance Records & Summary", [
      "সাইডবার থেকে My Attendance খুলুন।",
      "প্রয়োজনীয় দিন বা মাস নির্বাচন করুন।",
      "Date, Status, Office Start, Clock In, Clock Out, Break Time, Due Time এবং Overtime কলাম পরীক্ষা করুন।",
      "প্রথম Clock In ও শেষ Clock Out-এর সঙ্গে Break Time এবং net worked time মিলিয়ে দেখুন।",
      "Reports-এ Month/Date range দিয়ে Late, Less Than 7h, Due/Short, Actual OT ও Approved OT পরীক্ষা করুন।",
      "Missing বা ভুল রেকর্ডে তারিখ, সময় ও screenshotসহ HR/Supervisor-কে জানান।"
    ], "ডিসেম্বর মাস বেছে ১০ তারিখের Clock In/Out ও Break Time দেখুন, তারপর Due/OT এবং Reports-এর মাসিক summary-এর সঙ্গে মিলিয়ে নিন।"],
    ["Late Attendance & Penalty Monitoring", [
      "My Attendance বা Reports-এ সংশ্লিষ্ট দিনের Late status দেখুন।",
      "Recorded Clock In এবং বর্তমান approved Office Start সময় মিলিয়ে দেখুন।",
      "Default grace period এবং late penalty system setting অনুযায়ী হতে পারে। চূড়ান্ত হিসাব live schedule ও approved start time অনুযায়ী হবে।",
      "Late হলে Due/extra required work সংক্রান্ত সময় লক্ষ্য করুন।",
      "রেকর্ড ভুল হলে অবৈধ correction না করে Requests → Late Time বা Office Time Change/Manual Entry process ব্যবহার করুন।",
      "Reason ও প্রয়োজনীয় attachment দিয়ে request Submit করুন।",
      "Late Time Log-এ Pending/Approved/Rejected ও approver note পর্যবেক্ষণ করুন।"
    ], "Approved Office Start 09:00 হলে এবং Clock In 09:20 দেখালে সংশ্লিষ্ট দিনের Late record ও অতিরিক্ত work requirement পরীক্ষা করুন। তথ্য ভুল হলে কারণসহ request জমা দিয়ে status দেখুন।"],
    ["Office Time Change Request & Approval Status", [
      "সাইডবারে Requests → Late Time খুলুন।",
      "Change Approved Office Time section ব্যবহার করুন।",
      "Effective Date দিন। একাধিক ধারাবাহিক দিনের জন্য date range দিন।",
      "পরিবর্তিত Office Start ও Office End time লিখুন।",
      "পরিবর্তনের clear reason এবং প্রয়োজনে attachment দিন।",
      "Submit Request চাপুন।",
      "Late Time Log থেকে status যাচাই করুন। Approved হলে Attendance রেকর্ডে প্রযোজ্য পরিবর্তন পরীক্ষা করুন।"
    ], "২৩ ডিসেম্বরের জন্য 10:00–19:00 সময় চাইলে Effective From/To, নতুন সময় ও কারণ লিখে Submit করুন; অনুমোদনের পর Attendance-এ পরিবর্তন যাচাই করুন।"],
    ["Leave Request Submission & Approval Status", [
      "Leave বা Requests → Leave খুলুন।",
      "Leave Type ও available balance পরীক্ষা করুন।",
      "Start Date দিন। এক দিনের Leave হলে End Date খালি রাখা যায়; একাধিক দিনের Leave হলে End Date দিন।",
      "Day Type হিসেবে Full Day / First Half / Second Half নির্বাচন করুন।",
      "Reason লিখুন এবং supporting attachment দিন।",
      "Chargeable Days পরীক্ষা করুন। Weekends ও holidays সাধারণত বাদ যেতে পারে এবং sandwich leave হলে adjacent weekend/holiday charge হতে পারে।",
      "Submit Leave Request চাপুন।",
      "My Requests-এ Pending/Approved/Rejected status দেখুন। Emergency হলে দ্রুত Supervisor/HR-কে জানান।"
    ], "২৪ ডিসেম্বর এক দিনের Casual Leave চাইলে Leave Type Casual, Start Date ২৪ ডিসেম্বর, Day Type Full Day ও কারণ দিন; Chargeable Days দেখে Submit করে My Requests-এ status দেখুন।"],
    ["Paid Leave Balance (Casual, Sick & Annual Leave)", [
      "Leave পেজের উপরের balance cards দেখুন।",
      "Casual, Sick ও Annual Leave-এর remaining balance, allocated quota, carried-forward এবং used দিন যাচাই করুন।",
      "Leave apply করার আগে balance পুনরায় পরীক্ষা করুন।",
      "Approved chargeable days অনুযায়ী used ও remaining balance update হতে পারে।",
      "চূড়ান্ত quota, unpaid leave এবং sandwich leave rule live system ও HR Policy অনুযায়ী হবে।"
    ], "কার্ডে allocated 12 দিন, carried-forward 2 দিন ও used 3 দিন থাকলে remaining 11 দিন দেখায় কি না যাচাই করুন।"],
    ["Monthly Overtime & Outstanding Due Hours", [
      "My Attendance, Reports বা Payment → Salary খুলুন।",
      "মাস বা date range নির্বাচন করুন।",
      "Actual OT, Approved OT, Due/Short ও outstanding due-hour যাচাই করুন।",
      "Overtime Request-এর জন্য Requests → Overtime-এ date, Start/End Time, reason ও attachment দেখুন।",
      "Pending request-কে অনুমোদিত overtime ধরবেন না। চূড়ান্ত হিসাব live schedule ও approval rule অনুযায়ী হবে।",
      "অসঙ্গতি হলে Attendance, approved Leave এবং request status মিলিয়ে HR/Accounts-কে জানান।"
    ], "মাসে Actual OT 5 ঘণ্টা কিন্তু Approved OT 3 ঘণ্টা দেখালে Overtime Log-এ বাকি request-এর status যাচাই করুন; Due/Short-ও attendance-এর সঙ্গে মিলিয়ে নিন।"],
    ["Monthly Salary Details & Adjustment Summary", [
      "Payment → Salary খুলুন।",
      "Employee হিসেবে Salary summary সাধারণত read-only.",
      "Month From ও Month To দিয়ে reporting range দিন। Clear দিয়ে filter সরান।",
      "Gross/Basic Salary, House Rent, Conveyance, Medical, OT, Due, Expense ও Loan Adjustment যাচাই করুন।",
      "My Payments-এ Net Salary, Net OT, Expense Paid, Loan Paid, Net Payment এবং Payment Status দেখুন।",
      "Attendance, approved overtime এবং leave record-এর সঙ্গে Monthly Salary Summary মিলিয়ে দেখুন।",
      "অসঙ্গতি থাকলে নিজে হিসাব পরিবর্তন না করে মাস, হিসাবের ধরণ, screenshot এবং প্রয়োজনীয় তথ্যসহ HR/Accounts/Payroll-কে জানান।"
    ], "ডিসেম্বরের Salary Summary-তে OT, Due, Expense ও Loan adjustment দেখে My Payments-এর Net Payment-এর সঙ্গে মিলিয়ে নিন। অমিল হলে মাস ও screenshotসহ HR/Accounts-কে জানান।"],
    ["Attendance Correction Request & Follow-Up", [
      "My Attendance খুলে যে তারিখের রেকর্ডে ভুল বা ঘাটতি আছে সেটি নির্বাচন করুন।",
      "সংশ্লিষ্ট row-তে Edit অপশন থাকলে সেটি ব্যবহার করুন; নইলে Manual Entry বা উপলভ্য correction request খুলুন।",
      "সঠিক তারিখ, Clock In, Clock Out, Break Time, Work From, task details এবং পরিবর্তনের কারণ লিখুন।",
      "প্রয়োজন হলে supporting attachment যোগ করুন। মুছে ফেলার অপশন থাকলে শুধু অনুমোদিত কারণে ব্যবহার করুন এবং চাওয়া reason দিন।",
      "Submit করার আগে মূল ও সংশোধিত সময় যাচাই করুন; একই সময়ের জন্য duplicate বা overlapping request করবেন না।",
      "Submit করে confirmation বা request reference সংরক্ষণ করুন এবং request status/notification পর্যবেক্ষণ করুন।",
      "পরবর্তী দুই কর্মদিবসের মধ্যে status update না পেলে HR/Supervisor-কে follow-up জানান। Request-এর তারিখ, সংক্ষিপ্ত বিবরণ, screenshot এবং নিজের নাম/ID উল্লেখ করুন।"
    ], "১০ ডিসেম্বরের Clock Out ভুল থাকলে সংশ্লিষ্ট attendance row বা Manual Entry খুলে প্রকৃত Clock Out, Break Time ও কারণ দিন। Submit-এর পর confirmation সংরক্ষণ করুন। দুই কর্মদিবসে update না এলে screenshotসহ HR-কে follow-up করুন।"],
    ["HR Notifications & Request Status Monitoring", [
      "WAMS header-এর উপরের ডানদিকে Notification Bell দেখুন।",
      "নতুন notification খুলে শিরোনাম, বার্তা, সংশ্লিষ্ট তারিখ এবং request link পড়ুন।",
      "Notification-এ ক্লিক করে সংশ্লিষ্ট Attendance, Requests, Leave বা Payment পেজে যান।",
      "Overtime request-এর জন্য Overtime Log, Late Time/Office Time Change-এর জন্য Late Time Log, এবং Leave-এর জন্য My Requests-এ status দেখুন।",
      "Status Pending, Approved, Rejected বা Modified হলে approver note-সহ তথ্য পড়ুন। Pending থাকলে অনুমোদনের আগে সেটিকে চূড়ান্ত ধরে নেবেন না।",
      "Notification দেখা না গেলে বা request status না মিললে request-এর তারিখ ও referenceসহ Manager/HR-কে জানান।",
      "জরুরি বা নির্ধারিত সময়ে update না পেলে আগের যোগাযোগের উল্লেখ, screenshot এবং নিজের নাম/ID দিয়ে HR-কে follow-up করুন।"
    ], "Leave request জমা দেওয়ার পর Notification Bell-এ update দেখুন, তারপর My Requests-এ গিয়ে Pending/Approved status ও approver note যাচাই করুন। Status না বদলালে request-এর তারিখসহ HR-কে জানান।"]
  ];

  topics.forEach((topic, index) => {
    lines.push(`${index + 1}. ${topic[0]}`, "");
    topic[1].forEach((step, stepIndex) => lines.push(`${stepIndex + 1}. ${step}`));
    lines.push("", `উদাহরণ: ${topic[2]}`, "");
    if (wamsScreenshots[String(index + 1)]) {
      lines.push(`- **স্ক্রিনশট:** সংশ্লিষ্ট topic-এর জন্য screenshot যোগ করা হয়েছে।`, "");
    }
  });
  lines.push("GMGI Solutions Ltd. | WAMS");
  return lines.join("\n");
}

function createWamsReportHtml(request) {
  const text = createWamsStaffManual(request);
  const sections = text.split(/\n(?=\d+\.\s)/).slice(1).map((section) => {
    const [heading, ...body] = section.split("\n");
    const steps = body.filter((line) => /^\d+\.\s/.test(line));
    const example = body.find((line) => line.startsWith("উদাহরণ:"));
    const topicNumber = heading.match(/^(\d+)\./)?.[1];
    const screenshot = topicNumber ? wamsScreenshots[topicNumber] : null;
    return `<section><h2>${escapeHtml(heading.replace(/^\d+\.\s*/, ""))}</h2>
      ${steps.length ? `<ol>${steps.map((step) => `<li>${escapeHtml(step.replace(/^\d+\.\s*/, ""))}</li>`).join("")}</ol>` : ""}
      ${example ? `<p><strong>উদাহরণ:</strong> ${escapeHtml(example.replace(/^উদাহরণ:\s*/, ""))}</p>` : ""}
      ${screenshot ? `<figure class="manual-screenshot"><img src="${escapeHtml(screenshot)}" alt="${escapeHtml(heading.replace(/^\d+\.\s*/, ""))} screenshot"><figcaption>${escapeHtml(heading.replace(/^\d+\.\s*/, ""))} — স্ক্রিনশট</figcaption></figure>` : ""}
      </section>`;
  }).join("");

  return `<h1>WAMS | Staff User Manual</h1>
    <p><strong>প্রতিষ্ঠান:</strong> GMGI Solutions Ltd.</p>
    <p><strong>ওয়েবসাইট:</strong> <a href="https://wams-gmgi.vercel.app/">https://wams-gmgi.vercel.app/</a></p>
    ${request ? `<p><strong>উদ্দেশ্য:</strong> ${escapeHtml(request)}</p>` : ""}
    ${sections}
    <p>GMGI Solutions Ltd. | WAMS</p>`;
}

function createSiteSop(scan, request) {
  const lines = [
    `# ${new URL(scan.origin).hostname} — ওয়েবসাইট ব্যবহার নির্দেশিকা`,
    "",
    `- **বিশ্লেষিত পেজ:** ${scan.pages.length} (সর্বোচ্চ ${scan.pageLimit})`,
    `- **তৈরির সময়:** ${new Date().toLocaleString("bn-BD")}`,
    `- **শুরু লিংক:** ${scan.startUrl}`,
    ""
  ];
  if (request) lines.push("## উদ্দেশ্য", "", request, "");

  lines.push("## সাইটের পেজ", "");
  scan.pages.forEach((page, index) => {
    lines.push(`### ${index + 1}. ${page.title || page.url}`, "", `- **লিংক:** ${page.url}`);
    if (page.summary) lines.push(`- **বিবরণ:** ${page.summary}`);
    if (page.content) lines.push(`- **পেজের বিষয়বস্তু:** ${page.content.slice(0, 1500)}`);
    if (page.headings.length) lines.push(`- **বিভাগ:** ${page.headings.map((item) => item.text).join(", ")}`);
    if (page.buttons.length) lines.push(`- **দেখা বোতাম:** ${page.buttons.map((item) => item.label).join(", ")}`);
    const fields = page.forms.flatMap((form) => form.fields);
    if (fields.length) {
      lines.push(`- **ফর্মের ঘর:** ${fields.map((field) => `${field.label}${field.required ? " (আবশ্যক)" : ""}`).join(", ")}`);
    }
    if (page.links.length) {
      lines.push("- **পরবর্তী পেজের লিংক:**");
      page.links.slice(0, 10).forEach((link) => lines.push(`  - [${link.label}](${link.url})`));
    }
    if (page.images.length) {
      lines.push("- **ছবি:**");
      page.images.forEach((image) => lines.push(`  - [${image.alt}](${image.url})`));
    }
    lines.push("");
  });
  if (scan.unavailable.length) {
    lines.push("## পড়া যায়নি", "");
    scan.unavailable.forEach((item) => lines.push(`- ${item.url} — ${item.reason}`));
    lines.push("");
  }
  lines.push(
    "## সীমাবদ্ধতা",
    "",
    "এই নির্দেশিকা পেজে দেখা লেখা, link ও control থেকে তৈরি। কোনো button চাপা বা form জমা দেওয়া হয়নি। Login দরকার হলে Chrome-এ নিজে login করে আবার scan করুন। Extension password/cookie সংগ্রহ করে না বা app/AI-তে পাঠায় না; Chrome site-এ তার নিজস্ব session ব্যবহার করতে পারে।"
  );
  return lines.join("\n");
}

function createManual(page, request) {
  const lines = [
    `# ${page.title || "ওয়েবপেজ"} — ব্যবহার নির্দেশিকা`,
    "",
    `- **পেজ:** ${page.url}`,
    `- **তৈরির সময়:** ${new Date().toLocaleString("bn-BD")}`,
    ""
  ];
  if (request) lines.push("## উদ্দেশ্য", "", request, "");
  lines.push("## পেজের বিবরণ", "", page.summary || page.content || "এই পেজ থেকে বর্ণনামূলক লেখা পাওয়া যায়নি।", "");
  if (page.content) lines.push("## পেজের মূল বিষয়বস্তু", "", page.content, "");
  lines.push("## বিভাগ", "");
  if (page.headings.length) page.headings.forEach((heading) => lines.push(`- ${heading.text}`));
  else lines.push("- কোনো শিরোনাম পাওয়া যায়নি।");
  lines.push("", "## বোতাম", "");
  if (page.buttons.length) page.buttons.forEach((button) => lines.push(`- ${button.label}`));
  else lines.push("- কোনো বোতাম পাওয়া যায়নি।");
  lines.push("", "## ফর্মের ঘর", "");
  const fields = page.forms.flatMap((form) => form.fields);
  if (fields.length) fields.forEach((field) => lines.push(`- ${field.label}${field.required ? " (আবশ্যক)" : ""}`));
  else lines.push("- কোনো ফর্ম পাওয়া যায়নি।");
  if (page.links.length) {
    lines.push("", "## সংশ্লিষ্ট লিংক", "");
    page.links.slice(0, 20).forEach((link) => lines.push(`- [${link.label}](${link.url})`));
  }
  lines.push("", "## সীমাবদ্ধতা", "", "এই নির্দেশিকা দেখা পেজের তথ্যের উপর ভিত্তি করে। কোনো button চাপা বা form জমা হয়নি। Login দরকার হলে Chrome-এ নিজে login করে আবার scan করুন।");
  return lines.join("\n");
}

function createReportHtml(scan, request) {
  const sections = scan.pages.map((page, index) => {
    const headings = page.headings.map((heading) => `<li>${escapeHtml(heading.text)}</li>`).join("");
    const buttons = page.buttons.map((button) => `<li>${escapeHtml(button.label)}</li>`).join("");
    const forms = page.forms.flatMap((form) => form.fields).map((field) =>
      `<li>${escapeHtml(field.label)} (${escapeHtml(field.type)}${field.required ? ", আবশ্যক" : ""})</li>`
    ).join("");
    const images = page.images.map((image) =>
      `<figure><img src="${escapeHtml(image.url)}" alt="${escapeHtml(image.alt)}"><figcaption>${escapeHtml(image.alt)}</figcaption></figure>`
    ).join("");
    const captured = screenshots.filter((item) => item.section === `page-${index + 1}`);
    const capturedHtml = captured.map((item) =>
      `<figure class="manual-screenshot"><img src="${escapeHtml(item.dataUrl)}" alt="${escapeHtml(item.caption || "Website screenshot")}"><figcaption>${escapeHtml(item.caption || "Website screenshot")}</figcaption></figure>`
    ).join("");
    return `<section><h2>পেজ ${index + 1}: ${escapeHtml(page.title || page.url)}</h2>
      <p><a href="${escapeHtml(page.url)}">${escapeHtml(page.url)}</a></p>
      ${page.summary ? `<p>${escapeHtml(page.summary)}</p>` : ""}
      ${page.content ? `<p>${escapeHtml(page.content.slice(0, 1500))}</p>` : ""}
      ${headings ? `<h3>বিভাগ</h3><ul>${headings}</ul>` : ""}
      ${buttons ? `<h3>দেখা বোতাম</h3><ul>${buttons}</ul>` : ""}
      ${forms ? `<h3>ফর্মের ঘর</h3><ul>${forms}</ul>` : ""}
      ${images ? `<h3>সাইটের ছবি</h3><div class="images">${images}</div>` : ""}
      ${capturedHtml}
      </section>`;
  }).join("");
  const generalScreenshots = screenshots.filter((item) => item.section === "general").map((item) =>
    `<figure class="manual-screenshot"><img src="${escapeHtml(item.dataUrl)}" alt="${escapeHtml(item.caption || "Website screenshot")}"><figcaption>${escapeHtml(item.caption || "Website screenshot")}</figcaption></figure>`
  ).join("");
  const unavailable = scan.unavailable.length
    ? `<section><h2>যে পেজগুলো পড়া যায়নি</h2><ul>${scan.unavailable.map((item) =>
      `<li>${escapeHtml(item.url)} — ${escapeHtml(item.reason)}</li>`
    ).join("")}</ul></section>`
    : "";
  return `<h1>${escapeHtml(new URL(scan.origin).hostname)} — ওয়েবসাইট SOP</h1>
    <p>পড়া হয়েছে ${scan.pages.length}টি public page। ${request ? `উদ্দেশ্য: ${escapeHtml(request)}` : ""}</p>
    ${generalScreenshots}${sections}${unavailable}
    <section><h2>সীমাবদ্ধতা</h2><p>পেজে দেখা লেখা ও control থেকে এই নির্দেশিকা তৈরি হয়েছে। কোনো button চাপা বা form জমা দেওয়া হয়নি। Extension password/cookie সংগ্রহ করে না বা app/AI-তে পাঠায় না।</p></section>`;
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

function createTextReportHtml(text) {
  return `<h1>ওয়েবসাইট ম্যানুয়াল</h1><pre>${escapeHtml(text)}</pre>`;
}

function wrapWordDocument(content) {
  return `<!doctype html><html lang="bn"><head><meta charset="utf-8"><style>
    body{font-family:'Nirmala UI','Segoe UI',SolaimanLipi,Arial,sans-serif;line-height:1.55;color:#172033;mso-fareast-font-family:'Nirmala UI';mso-bidi-font-family:'Nirmala UI';word-break:break-word;overflow-wrap:anywhere}
    img{max-width:100%;height:auto}section{margin:24px 0;page-break-inside:avoid}
    h1,h2,h3{color:#174b99}figure{margin:12px 0}figcaption{font-size:small;color:#58657a}
    .manual-screenshot{page-break-inside:avoid}.manual-screenshot img{width:100%;max-height:520px;object-fit:contain;border:1px solid #dce2eb}
    </style></head><body>${content}</body></html>`;
}

function downloadFile(contents, filename, type) {
  const blob = new Blob([contents], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openUserTab(url) {
  const openedTab = window.open(url, "_blank");
  if (!openedTab) throw new Error("নতুন PDF preview খোলা যায়নি; browser popup permission পরীক্ষা করুন।");
  return openedTab;
}

function loginRequiredError(url) {
  const error = new Error("এই page login চাইছে। Chrome tab-এ sign in করে manual scan আবার চালান।");
  error.code = "LOGIN_REQUIRED";
  error.url = String(url || "");
  return error;
}

async function handleScanFailure(error, mode) {
  if (error.code !== "LOGIN_REQUIRED") {
    resumeScanButton.hidden = !pendingLoginScan;
    setStatus(error.message || "পেজ পড়া যায়নি।", true);
    return;
  }

  try {
    const startUrl = parsePublicUrl(siteUrlInput.value);
    await beginLoginFlow(error, mode, startUrl);
  } catch (openError) {
    resumeScanButton.hidden = !pendingLoginScan;
    setStatus(`Login tab খোলা যায়নি: ${openError.message || "অজানা browser error"}`, true);
  }
}

async function beginLoginFlow(error, mode, startUrl) {
  if (!chrome.storage.session) {
    throw new Error("Login-এর পর scan চালাতে Chrome extension storage.session দরকার। Chrome update করে আবার চেষ্টা করুন।");
  }

  let loginUrl = startUrl;
  try {
    const candidate = new URL(error.url);
    if (candidate.origin === startUrl.origin) loginUrl = candidate;
  } catch {
    loginUrl = startUrl;
  }

  const pending = pendingLoginScan?.url === startUrl.href
    ? { ...pendingLoginScan, mode, purpose: requestInput.value.trim() }
    : { url: startUrl.href, mode, purpose: requestInput.value.trim() };
  await chrome.storage.session.set({ [PENDING_LOGIN_KEY]: pending });
  pendingLoginScan = pending;
  resumeScanButton.hidden = false;

  let loginTab;
  if (pending.loginTabId) {
    try {
      loginTab = await chrome.tabs.get(pending.loginTabId);
    } catch (tabError) {
      if (!/No tab with id/i.test(tabError.message || "")) throw tabError;
    }
  }
  if (loginTab?.id) {
    loginTab = await chrome.tabs.update(loginTab.id, { url: loginUrl.href, active: true });
  } else {
    loginTab = await chrome.tabs.create({ url: loginUrl.href, active: true });
  }
  if (!loginTab?.id) throw new Error("Login site খোলার জন্য নতুন Chrome tab তৈরি হয়নি।");

  pending.loginTabId = loginTab.id;
  await chrome.storage.session.set({ [PENDING_LOGIN_KEY]: pending });
  setStatus("নতুন tab-এ site-এর login/MFA/CAPTCHA শেষ করুন। তারপর ManualCraft extension খুলে “Login-এর পর scan চালান” চাপুন।");
}

async function restorePendingLoginScan() {
  if (!chrome.storage.session) return;
  try {
    const stored = await chrome.storage.session.get(PENDING_LOGIN_KEY);
    const pending = stored[PENDING_LOGIN_KEY];
    if (!pending) {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (activeTab?.url?.startsWith("http")) {
        const activeUrl = new URL(activeTab.url);
        if (!activeUrl.username && !activeUrl.password && !isAuthenticationPath(activeUrl.pathname)) {
          siteUrlInput.value = activeUrl.href;
        }
      }
      return;
    }
    if (typeof pending.url !== "string" || !["all", "single"].includes(pending.mode)) {
      throw new Error("আগের scan-এর login তথ্য সঠিক নয়। নতুন URL দিয়ে scan শুরু করুন।");
    }
    pendingLoginScan = pending;
    siteUrlInput.value = pending.url;
    requestInput.value = pending.purpose || "";
    resumeScanButton.hidden = false;
    setStatus("Login tab-এ sign in সম্পন্ন করুন। তারপর এই extension খুলে “Login-এর পর scan চালান” চাপুন।");
  } catch (error) {
    setStatus(`আগের login scan খোলা যায়নি: ${error.message || "storage error"}`, true);
  }
}

async function clearPendingLoginScan() {
  if (chrome.storage.session) await chrome.storage.session.remove(PENDING_LOGIN_KEY);
  pendingLoginScan = null;
  resumeScanButton.hidden = true;
}

async function clearPendingIfDifferent(url) {
  if (pendingLoginScan && pendingLoginScan.url !== url) await clearPendingLoginScan();
}

function setBusy(isBusy, message) {
  scanButton.disabled = isBusy;
  generateButton.disabled = isBusy;
  resumeScanButton.disabled = isBusy;
  document.getElementById("capture-screenshot").disabled = isBusy;
  if (message) setStatus(message);
}

function setStatus(message, isError) {
  status.classList.toggle("error", Boolean(isError));
  status.textContent = message;
}

pendingLoginReady = restorePendingLoginScan();
