#!/usr/bin/env node
/* Yaaden — personnalisations iOS (idempotent, rejouable en CI macOS).
   - Info.plist : texte de permission géolocalisation (français),
     chiffrement non exempté = non (évite la question export à chaque envoi).
   - Versions Xcode alignées sur package.json (MARKETING_VERSION /
     CURRENT_PROJECT_VERSION).
   - Icône App Store 1024×1024 régénérée depuis assets/icon.svg (sharp). */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(DIR, 'package.json'), 'utf8'));
const parts = pkg.version.split('.').map(Number);
const buildNumber = parts[0] * 10000 + (parts[1] || 0) * 100 + (parts[2] || 0);

const plistPath = path.join(DIR, 'ios/App/App/Info.plist');
let plist = fs.readFileSync(plistPath, 'utf8');
function setPlistString(key, value) {
  const re = new RegExp('(<key>' + key + '</key>\\s*<string>)[^<]*(</string>)');
  if (re.test(plist)) {
    plist = plist.replace(re, '$1' + value + '$2');
  } else {
    plist = plist.replace('</dict>', '\t<key>' + key + '</key>\n\t<string>' + value + '</string>\n</dict>');
  }
}
setPlistString('NSLocationWhenInUseUsageDescription',
  'Yaaden utilise votre position uniquement pour afficher les voitures près de vous. Votre position reste sur votre téléphone.');
if (!plist.includes('ITSAppUsesNonExemptEncryption')) {
  plist = plist.replace('</dict>', '\t<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>\n</dict>');
}
fs.writeFileSync(plistPath, plist);

const pbxPath = path.join(DIR, 'ios/App/App.xcodeproj/project.pbxproj');
let pbx = fs.readFileSync(pbxPath, 'utf8');
pbx = pbx.replace(/MARKETING_VERSION = [^;]+;/g, 'MARKETING_VERSION = ' + pkg.version + ';');
pbx = pbx.replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, 'CURRENT_PROJECT_VERSION = ' + buildNumber + ';');
fs.writeFileSync(pbxPath, pbx);

(async () => {
  const sharp = require('sharp');
  const iconCandidates = [
    path.join(DIR, '..', 'assets', 'icon.svg'),
    path.join(process.env.HOME || '', 'workspace', 'yaaden', 'assets', 'icon.svg'),
    path.join(DIR, 'www', 'assets', 'icon.svg'),
  ];
  const iconPath = iconCandidates.find((p) => fs.existsSync(p));
  if (!iconPath) throw new Error('icon.svg introuvable');
  const iconSvg = fs.readFileSync(iconPath);
  const out = path.join(DIR, 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png');
  await sharp(iconSvg).resize(1024, 1024).png().toFile(out);
  console.log('Personnalisations iOS appliquées (permission position, versions ' + pkg.version + '/' + buildNumber + ', icône 1024).');
})();
