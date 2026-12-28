// Checks the files of a release before they replace latest/ on the download site.
//
//   node .github/scripts/check-update-files.mjs <folder> <version>
//
// The two macOS builds each write their own feed file: the arm64 one is merged into latest-mac.yml here.
// Then every file named in latest.yml, latest-mac.yml and latest-linux.yml must exist in the folder with the
// size and SHA-512 the feed declares, and the downloads linked by the website must be there.
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

const [folder, version] = process.argv.slice(2);
if (!folder || !version) {
  console.error("Usage: check-update-files.mjs <folder> <version>");
  process.exit(2);
}

const problems = [];

const read = (name) => readFileSync(join(folder, name), "utf8").replace(/\r\n/g, "\n");
const value = (text, key) => text.match(new RegExp(`^${key}: *(.+)$`, "m"))?.[1].trim().replace(/^(['"])(.*)\1$/, "$2");
const filesBlock = (text) => text.match(/^files:\n((?:[ -].*\n)+)/m)?.[1] ?? "";
const entries = (text) =>
  filesBlock(text)
    .split(/^ *- /m)
    .slice(1)
    .map((entry) => ({
      url: value(entry, "url"),
      sha512: value(entry, " *sha512"),
      size: Number(value(entry, " *size")),
    }));

const sha512 = async (path) => {
  const hash = createHash("sha512");
  await pipeline(createReadStream(path), hash);
  return hash.digest("base64");
};

const armFeed = "latest-mac-arm64.yml";
if (existsSync(join(folder, armFeed)) && existsSync(join(folder, "latest-mac.yml"))) {
  const arm = read(armFeed);
  const mac = read("latest-mac.yml");
  if (value(arm, "version") !== value(mac, "version")) {
    problems.push(`${armFeed} and latest-mac.yml have different versions`);
  } else if (!filesBlock(arm) || !filesBlock(mac)) {
    problems.push(`${armFeed} or latest-mac.yml lists no files`);
  } else {
    writeFileSync(join(folder, "latest-mac.yml"), mac.replace(filesBlock(mac), (block) => block + filesBlock(arm)));
    rmSync(join(folder, armFeed));
    console.log(`Merged ${armFeed} into latest-mac.yml`);
  }
}

const feeds = {
  "latest.yml": [`Leapp-Setup-${version}.exe`],
  "latest-mac.yml": [
    `Leapp-${version}-mac.zip`,
    `Leapp-${version}.dmg`,
    `Leapp-${version}-arm64-mac.zip`,
    `Leapp-${version}-arm64.dmg`,
  ],
  "latest-linux.yml": [`Leapp-${version}.AppImage`, `Leapp_${version}_amd64.deb`],
};

for (const [feed, expected] of Object.entries(feeds)) {
  if (!existsSync(join(folder, feed))) {
    problems.push(`${feed} is missing`);
    continue;
  }
  const text = read(feed);
  if (value(text, "version") !== version) {
    problems.push(`${feed} is for version ${value(text, "version")}, not ${version}`);
  }
  const files = entries(text);
  for (const name of expected) {
    if (files.filter((file) => file.url === name).length !== 1) {
      problems.push(`${feed} must list ${name} once`);
    }
  }
  const main = files.find((file) => file.url === value(text, "path"));
  if (!main || main.sha512 !== value(text, "sha512")) {
    problems.push(`${feed}: path and sha512 don't match any listed file`);
  }
  for (const file of files) {
    const path = join(folder, file.url ?? "");
    if (!file.url || !existsSync(path)) {
      problems.push(`${feed} names ${file.url}, which doesn't exist`);
    } else if (statSync(path).size !== file.size) {
      problems.push(`${feed}: ${file.url} is ${statSync(path).size} bytes, the feed says ${file.size}`);
    } else if ((await sha512(path)) !== file.sha512) {
      problems.push(`${feed}: the SHA-512 of ${file.url} is different`);
    } else {
      console.log(`OK ${feed}: ${file.url}`);
    }
  }
}

const downloads = [
  "Leapp-windows.zip",
  "Leapp-mac.zip",
  "Leapp-arm-mac.zip",
  "Leapp-deb.zip",
  "Leapp-appImage.zip",
  `Leapp-${version}-win.zip`,
  `Leapp-${version}-mac-arm64.zip`,
];
for (const name of downloads) {
  if (!existsSync(join(folder, name)) || statSync(join(folder, name)).size === 0) {
    problems.push(`the website download ${name} is missing or empty`);
  }
}

if (problems.length > 0) {
  problems.forEach((problem) => console.error(`::error::${problem}`));
  process.exit(1);
}
console.log(`All the update files of ${version} are consistent`);
