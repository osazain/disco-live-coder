#!/usr/bin/env node
/**
 * Packages DiscoLiveCoderTV.wgt for Samsung Tizen TVs with your PC's LAN IP.
 * Usage:
 *   npm run tv:pack                 (auto-detects your PC's primary LAN IPv4)
 *   npm run tv:pack -- 192.168.1.50 (explicit LAN IP)
 */
import { execSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";

function detectLanIp() {
  const nets = networkInterfaces();
  for (const iface of Object.values(nets)) {
    for (const addr of iface ?? []) {
      if (addr.family === "IPv4" && !addr.internal) {
        return addr.address;
      }
    }
  }
  return "192.168.1.100";
}

const ip = process.argv[2]?.trim() || detectLanIp();
const origin = `http://${ip}:5173`;
const root = process.cwd();
const configPath = resolve(root, "tizen-tv-app", "config.xml");
const htmlPath = resolve(root, "tizen-tv-app", "index.html");
const publicTvPath = resolve(root, "public", "tv.html");

const config = readFileSync(configPath, "utf8").replace(
  /origin="http:\/\/[^"]+:5173"/u,
  `origin="${origin}"`
);
writeFileSync(configPath, config);

const html = readFileSync(htmlPath, "utf8").replace(
  /http:\/\/[A-Za-z0-9._-]+:5173/gu,
  origin
);
writeFileSync(htmlPath, html);
copyFileSync(htmlPath, publicTvPath);

const wgtPath = resolve(root, "DiscoLiveCoderTV.wgt");
if (existsSync(wgtPath)) rmSync(wgtPath, { force: true });

if (process.platform === "win32") {
  const zipPath = resolve(root, "DiscoLiveCoderTV.zip");
  if (existsSync(zipPath)) rmSync(zipPath, { force: true });
  execSync(
    `powershell -NoProfile -Command "Compress-Archive -Path 'tizen-tv-app\\*' -DestinationPath 'DiscoLiveCoderTV.zip' -Force; Rename-Item -Force 'DiscoLiveCoderTV.zip' 'DiscoLiveCoderTV.wgt'"`,
    { stdio: "inherit" }
  );
} else {
  execSync(`cd tizen-tv-app && zip -r ../DiscoLiveCoderTV.wgt .`, { stdio: "inherit" });
}

console.log(`\n✓ Packaged DiscoLiveCoderTV.wgt pointed at ${origin}`);
console.log(`  Sideload onto your Samsung TV with Apps2Samsung or tizen/sdb CLI.`);
