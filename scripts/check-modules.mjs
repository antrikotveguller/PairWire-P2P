import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const errors = [];

function walkJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results;
}

function assertFileExists(relPath, context) {
  const cleanRel = relPath.replace(/^\.\//, '');
  const absPath = path.join(ROOT_DIR, cleanRel);
  if (!fs.existsSync(absPath)) {
    errors.push(`Missing file "${cleanRel}" referenced in ${context}`);
  }
}

// 1. Validate index.html references and check for inline style=""
const indexPath = path.join(ROOT_DIR, 'index.html');
if (!fs.existsSync(indexPath)) {
  errors.push('Missing index.html');
} else {
  const html = fs.readFileSync(indexPath, 'utf8');
  if (/\sstyle\s*=/i.test(html)) {
    errors.push('CSP violation: inline style="" attribute detected in index.html');
  }
  const assetRefs = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((m) => m[1]);
  for (const ref of assetRefs) {
    if (ref === './') continue;
    assertFileExists(ref, 'index.html');
  }
}

// 2. Validate sw.js APP_SHELL_FILES
const swPath = path.join(ROOT_DIR, 'sw.js');
if (!fs.existsSync(swPath)) {
  errors.push('Missing sw.js');
} else {
  const swText = fs.readFileSync(swPath, 'utf8');
  const shellMatch = swText.match(/APP_SHELL_FILES\s*=\s*\[([\s\S]*?)\]/);
  if (!shellMatch) {
    errors.push('Could not parse APP_SHELL_FILES in sw.js');
  } else {
    const entries = [...shellMatch[1].matchAll(/'([^']*)'/g)].map((m) => m[1]);
    for (const entry of entries) {
      if (!entry) continue;
      assertFileExists(entry, 'sw.js APP_SHELL_FILES');
    }
  }
}

// 3. Validate legal docs
for (const docFile of [
  'docs/KULLANIM-SARTLARI.md',
  'docs/GIZLILIK-POLITIKASI.md',
  'docs/SINIRLAR-VE-RISKLER.md',
]) {
  const absDoc = path.join(ROOT_DIR, docFile);
  if (!fs.existsSync(absDoc) || fs.statSync(absDoc).size < 100) {
    errors.push(`Missing or empty legal doc: ${docFile}`);
  }
}

// 4. Syntax-check all JS files, resolve relative imports, and verify security invariants
const jsFiles = [
  ...walkJsFiles(path.join(ROOT_DIR, 'js')),
  ...walkJsFiles(path.join(ROOT_DIR, 'tests')),
  swPath,
];

const importRegex = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
const dynamicPathRegex = /(?:addModule|import)\(\s*['"](\.[^'"]+)['"]\s*\)/g;

for (const filePath of jsFiles) {
  const rel = path.relative(ROOT_DIR, filePath);
  try {
    execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
  } catch (err) {
    errors.push(`Syntax check failed in ${rel}: ${err.stderr?.toString() || err.message}`);
  }

  const content = fs.readFileSync(filePath, 'utf8');

  if (filePath.startsWith(path.join(ROOT_DIR, 'js'))) {
    const codeOnly = content
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/.*$/gm, '');
    if (/\bMath\.random\s*\(/.test(codeOnly)) {
      errors.push(`Security violation: Math.random() found in ${rel}`);
    }
    if (/\beval\s*\(/.test(codeOnly)) {
      errors.push(`Security violation: eval() found in ${rel}`);
    }
    if (/\bindexedDB\b/.test(codeOnly)) {
      errors.push(`Zero-data violation: indexedDB found in ${rel}`);
    }
  }

  for (const regex of [importRegex, dynamicPathRegex]) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(content)) !== null) {
      const specifier = match[1];
      const resolved = path.resolve(path.dirname(filePath), specifier);
      const fromRoot = path.resolve(ROOT_DIR, specifier.replace(/^\.\//, ''));
      const existsRelative = fs.existsSync(resolved);
      const existsRootWorklet = specifier.includes('pitchShifterWorklet') && fs.existsSync(fromRoot);
      if (!existsRelative && !existsRootWorklet) {
        errors.push(`Unresolved module import "${specifier}" in ${rel}`);
      }
    }
  }
}

if (errors.length > 0) {
  console.error('Module check failed with errors:');
  for (const err of errors) {
    console.error(` - ${err}`);
  }
  process.exit(1);
}

console.log(`check-modules: verified ${jsFiles.length} JS modules, index.html, sw.js, and legal docs.`);
