/**
 * Rebuild `game.vromfs.bin` with WTOffline's modular ground AI daScript files injected under
 * `game/wtoai/` and one anchored `load_optional_folder("%appGame/wtoai")` line in `game/main.das`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFile, putFile, readArchive, writeArchive, type Archive } from '@wto/vromfs';
import { compileGroundAiConfigDas, type GroundAiConfig } from './ground-ai-config.ts';

export const GAME_PACK_FILE = 'game.vromfs.bin';
export const GAME_MAIN_SCRIPT_PATH = 'game/main.das';
export const GAME_AI_ARCHIVE_FOLDER = 'game/wtoai';
export const GAME_AI_CONFIG_FILE = 'wto_ai_config_common.das';

const GAME_MAIN_ANCHOR = 'ok = load_optional_folder("%appGame/ai") && ok';
// A failure in the optional AI folder must not fail the stock loader.
const GAME_MAIN_INJECT = 'load_optional_folder("%appGame/wtoai")';
const GAME_AI_ENTRY = `${GAME_AI_ARCHIVE_FOLDER}/wto_ai_runtime.das`;
const MODULE_NAME = /^[a-z0-9_]+\.das$/;
const LOCAL_MODULE_REQUIRE = /^[ \t]*require[ \t]+%appGame\.wtoai\.([a-z0-9_]+)\b/gm;

export interface GroundAiBuildInputs {
  readonly scriptsFolder: string;
  readonly config: GroundAiConfig;
}

export interface GamePackResult {
  readonly pack: Uint8Array;
  readonly archiveFolder: string;
  readonly modules: readonly string[];
}

export function hasGroundAiLoader(gamePack: Uint8Array): boolean {
  const archive = readArchive(gamePack);
  return archive.files.has(GAME_AI_ENTRY) ||
    new TextDecoder('utf-8').decode(getFile(archive, GAME_MAIN_SCRIPT_PATH)).includes(GAME_MAIN_INJECT);
}

export function rebuildGamePack(stockGamePack: Uint8Array, inputs: GroundAiBuildInputs): GamePackResult {
  const archive = readArchive(stockGamePack);
  const mainText = new TextDecoder('utf-8').decode(getFile(archive, GAME_MAIN_SCRIPT_PATH));
  putFile(archive, GAME_MAIN_SCRIPT_PATH, new TextEncoder().encode(injectLoaderLine(mainText)));

  const encoder = new TextEncoder();
  const modules: string[] = [];
  const configPath = `${GAME_AI_ARCHIVE_FOLDER}/${GAME_AI_CONFIG_FILE}`;
  if (archive.files.has(configPath)) throw new Error(`game.vromfs.bin already contains ${configPath}`);
  putFile(archive, configPath, encoder.encode(compileGroundAiConfigDas(inputs.config)));
  modules.push(configPath);

  const scriptFiles = readdirSync(inputs.scriptsFolder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.das'))
    .map((entry) => entry.name)
    .sort();

  for (const name of scriptFiles) {
    if (!MODULE_NAME.test(name)) throw new Error(`invalid ground AI daScript module name: ${name}`);
    if (name === GAME_AI_CONFIG_FILE) throw new Error(`${GAME_AI_CONFIG_FILE} is generated at build time`);
    const archivePath = `${GAME_AI_ARCHIVE_FOLDER}/${name}`;
    if (archive.files.has(archivePath)) throw new Error(`game.vromfs.bin already contains ${archivePath}`);
    putFile(archive, archivePath, readFileSync(join(inputs.scriptsFolder, name)));
    modules.push(archivePath);
  }

  validateGroundAiArchive(archive, modules);
  return { pack: writeArchive(archive), archiveFolder: GAME_AI_ARCHIVE_FOLDER, modules };
}

export function validateGroundAiGamePack(pack: Uint8Array, modules: readonly string[]): void {
  validateGroundAiArchive(readArchive(pack), modules);
}

function validateGroundAiArchive(archive: Archive, modules: readonly string[]): void {
  const decoder = new TextDecoder('utf-8');
  const mainLines = decoder.decode(getFile(archive, GAME_MAIN_SCRIPT_PATH)).split(/\r?\n/);
  const aiLoaders = mainLines.filter((line) => line.trim() === GAME_MAIN_INJECT);
  const anchor = mainLines.findIndex((line) => line.trim() === GAME_MAIN_ANCHOR);
  const indentation = mainLines[anchor]?.match(/^[ \t]*/)?.[0];
  if (aiLoaders.length !== 1 || indentation === undefined ||
      mainLines[anchor + 1]?.trimEnd() !== indentation + GAME_MAIN_INJECT) {
    throw new Error(`ground AI loader is missing or displaced in ${GAME_MAIN_SCRIPT_PATH}`);
  }

  const required = new Set([GAME_AI_ENTRY, ...modules]);
  for (const scriptPath of required) {
    const bytes = archive.files.get(scriptPath);
    const source = bytes === undefined ? '' : decoder.decode(bytes);
    if (!source.trim()) throw new Error(`missing or empty ground AI script in ${GAME_PACK_FILE}: ${scriptPath}`);
    for (const match of source.matchAll(LOCAL_MODULE_REQUIRE)) {
      required.add(`${GAME_AI_ARCHIVE_FOLDER}/${match[1]}.das`);
    }
  }
}

function injectLoaderLine(source: string): string {
  if (source.includes(GAME_MAIN_INJECT)) {
    throw new Error(`${GAME_MAIN_SCRIPT_PATH} already contains ${GAME_MAIN_INJECT}`);
  }
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const normalized = source.replaceAll('\r\n', '\n');
  const pattern = new RegExp(`^([ \\t]*)${escapeRegExp(GAME_MAIN_ANCHOR)}[ \\t]*$`, 'gm');
  const matches = [...normalized.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new Error(`expected 1 loader anchor in ${GAME_MAIN_SCRIPT_PATH}, found ${matches.length}`);
  }
  const match = matches[0]!;
  const indent = match[1] ?? '';
  const end = match.index! + match[0].length;
  const patched = `${normalized.slice(0, end)}\n${indent}${GAME_MAIN_INJECT}${normalized.slice(end)}`;
  return eol === '\r\n' ? patched.replaceAll('\n', '\r\n') : patched;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
