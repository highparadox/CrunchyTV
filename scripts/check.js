'use strict';

const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { execFileSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');

function readJson(relPath) {
  const fullPath = path.join(rootDir, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Arquivo obrigatório não encontrado: ${relPath}`);
  }
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

function parseTagArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--tag') {
      const value = argv[i + 1];
      if (!value) {
        throw new Error('O argumento --tag exige um valor.');
      }
      return value;
    }
    if (arg.startsWith('--tag=')) {
      const value = arg.slice('--tag='.length);
      if (!value) {
        throw new Error('O argumento --tag exige um valor.');
      }
      return value;
    }
  }
  return process.env.RELEASE_TAG || '';
}

function listJsFiles(relDir) {
  const dirPath = path.join(rootDir, relDir);
  if (!fs.existsSync(dirPath)) {
    throw new Error(`Diretório obrigatório não encontrado: ${relDir}`);
  }
  return fs
    .readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => path.join(relDir, entry.name))
    .sort();
}

function verifyVendorChecksums() {
  const sumsPath = path.join(rootDir, 'scripts', 'vendor.sha256');
  if (!fs.existsSync(sumsPath)) {
    throw new Error('Arquivo de checksums ausente: scripts/vendor.sha256');
  }
  const lines = fs
    .readFileSync(sumsPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith('#'));
  for (const line of lines) {
    const m = /^([0-9a-f]{64})\s+(\S+)/i.exec(line);
    if (!m) throw new Error('Linha inválida em scripts/vendor.sha256: ' + line);
    const actual = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(rootDir, m[2])))
      .digest('hex');
    if (actual.toLowerCase() !== m[1].toLowerCase()) {
      throw new Error('Checksum divergente para ' + m[2] + ' (esperado ' + m[1] + ', obtido ' + actual + ')');
    }
  }
}

function main() {
  const rootPkg = readJson('package.json');
  const appInfo = readJson('app/appinfo.json');
  const servicePkg = readJson('service/package.json');
  const servicesJson = readJson('service/services.json');

  const versions = {
    'package.json': rootPkg.version,
    'app/appinfo.json': appInfo.version,
    'service/package.json': servicePkg.version,
  };

  for (const [file, ver] of Object.entries(versions)) {
    if (typeof ver !== 'string' || ver.trim() === '') {
      throw new Error(`Versão inválida ou ausente em ${file}: ${JSON.stringify(ver)}`);
    }
  }

  const version = versions['app/appinfo.json'];
  if (
    versions['package.json'] !== version ||
    versions['service/package.json'] !== version
  ) {
    throw new Error(
      `Versões divergentes entre manifestos: ${JSON.stringify(versions)}`
    );
  }

  if (appInfo.id !== 'com.crunchytv.app') {
    throw new Error(
      `ID inválido em app/appinfo.json: esperado "com.crunchytv.app", recebido ${JSON.stringify(appInfo.id)}`
    );
  }

  if (servicesJson.id !== 'com.crunchytv.app.service') {
    throw new Error(
      `ID inválido em service/services.json: esperado "com.crunchytv.app.service", recebido ${JSON.stringify(servicesJson.id)}`
    );
  }

  const shakaRelPath = 'app/vendor/shaka-player.compiled.js';
  if (!fs.existsSync(path.join(rootDir, shakaRelPath))) {
    throw new Error(`Dependência embutida ausente: ${shakaRelPath}`);
  }

  verifyVendorChecksums();

  const rawTag = parseTagArg(process.argv.slice(2));
  if (rawTag) {
    const normalizedTag = rawTag.startsWith('v') ? rawTag.slice(1) : rawTag;
    if (normalizedTag !== version) {
      throw new Error(
        `Tag "${rawTag}" (versão "${normalizedTag}") não coincide com a versão dos manifestos ("${version}").`
      );
    }
  }

  const jsFiles = [...listJsFiles('app/js'), ...listJsFiles('service')];
  for (const relPath of jsFiles) {
    const fullPath = path.join(rootDir, relPath);
    execFileSync(process.execPath, ['--check', fullPath], { stdio: 'inherit' });
  }

  const tagInfo = rawTag ? ` (tag ${rawTag} validada)` : '';
  console.log(
    `OK: versão ${version}${tagInfo}, manifestos válidos e ${jsFiles.length} arquivos JS verificados.`
  );
}

try {
  main();
} catch (err) {
  console.error(`ERRO: ${err.message}`);
  process.exit(1);
}
