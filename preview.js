const report = document.getElementById("report");
const printButton = document.getElementById("print");
const key = new URLSearchParams(location.search).get("key");

printButton.addEventListener("click", async () => {
  printButton.disabled = true;
  printButton.textContent = "ছবি প্রস্তুত হচ্ছে…";
  await Promise.all(Array.from(report.querySelectorAll("img")).map((image) =>
    image.decode().catch(() => undefined)
  ));
  window.print();
  printButton.disabled = false;
  printButton.textContent = "PDF হিসেবে সংরক্ষণ";
});

if (!key || !key.startsWith("pdf-preview:")) {
  report.textContent = "রিপোর্টটি খুঁজে পাওয়া যায়নি। Extension থেকে আবার PDF preview খুলুন।";
} else {
  chrome.storage.local.get(key).then((stored) => {
    if (typeof stored[key] !== "string") {
      report.textContent = "রিপোর্টটি খুঁজে পাওয়া যায়নি। Extension থেকে আবার PDF preview খুলুন।";
      return;
    }
    report.innerHTML = stored[key];
    return chrome.storage.local.remove(key);
  }).catch((error) => {
    report.textContent = `রিপোর্ট লোড হয়নি: ${error.message}`;
  });
}
