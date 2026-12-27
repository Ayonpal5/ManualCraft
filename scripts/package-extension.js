const fs = require("node:fs");
const path = require("node:path");
const { zipSync } = require("fflate");

const projectRoot = path.resolve(__dirname, "..");
const extensionFiles = [
  "manifest.json",
  "popup.html",
  "popup.css",
  "popup.js",
  "preview.html",
  "preview.css",
  "preview.js"
];

function createExtensionArchive(root = projectRoot) {
  const files = Object.fromEntries(extensionFiles.map((name) => [
    name,
    fs.readFileSync(path.join(root, name))
  ]));
  return Buffer.from(zipSync(files));
}

function packageExtension() {
  const output = path.join(projectRoot, "public", "downloads", "manualcraft-chrome-extension.zip");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, createExtensionArchive());
  console.log(`Chrome extension package created: ${path.relative(projectRoot, output)}`);
}

if (require.main === module) packageExtension();

module.exports = { createExtensionArchive, packageExtension };
