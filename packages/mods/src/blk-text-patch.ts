/**
 * Dagor-style declarative text BLK patches (`*.blk.patch.blk`, `client/config-blk.patch.blk`)
 * and directive-aware BLK compilation (`include` / `includeOnce` + `@override:` / `@delete:` / etc.).
 *
 * Statements are executed strictly in source order so `include`, deletes, overrides, and appended
 * blocks compose deterministically just like DagorEngine's DataBlock text loader.
 */
import {
  BlkFormatError,
  appendParam,
  cloneBlock,
  emptyBlock,
  parseBlkStatements,
  setParam,
  type BlkBlock,
  type BlkStatement,
} from '@wto/blk';
import { BlkPatchError, type BlkPathStep } from './blk-patch.ts';

export interface BlkIncludeTarget {
  /** Normalized identifier for cycle detection and `includeOnce` deduplication. */
  readonly resolvedPath: string;
  /** Either an already-decoded binary BLK tree or raw BLK text to parse recursively. */
  readonly content:
    | { readonly kind: 'block'; readonly block: BlkBlock }
    | { readonly kind: 'text'; readonly text: string };
}

export type BlkIncludeResolver = (
  includePath: string,
  fromPath: string | undefined,
) => BlkIncludeTarget | undefined;

export interface BlkTextPatchOptions {
  /** Human-readable origin used in error messages. */
  readonly where?: string;
  /** Logical path of the current BLK inside the pack (for relative `include` resolution). */
  readonly sourcePath?: string;
  /** Optional resolver for `include` / `includeOnce` statements. */
  readonly resolveInclude?: BlkIncludeResolver;
  /** Maximum nested include depth (default: 32). */
  readonly maxIncludeDepth?: number;
}

const DEFAULT_MAX_INCLUDE_DEPTH = 32;
const DIRECTIVE_PATTERN = /^@([a-zA-Z0-9_-]+):(.*)$/;
const SUPPORTED_PARAM_DIRECTIVES = '@override:, @override-last:, @delete:, @delete-last:, @delete-all:';
const SUPPORTED_BLOCK_DIRECTIVES =
  '@override:, @override-last:, @replace:, @delete:, @delete-last:, @delete-all:, @clone:, @clone-last:, @inherit:, @after:, @before:';

interface ExecutionContext {
  readonly docRoot: BlkBlock;
  readonly parentBlock: BlkBlock | undefined;
  readonly where: string;
  readonly sourcePath: string | undefined;
  readonly resolveInclude: BlkIncludeResolver | undefined;
  readonly maxIncludeDepth: number;
  readonly includeStack: string[];
  readonly includedOnce: Set<string>;
}

/**
 * Apply a Dagor-style text BLK patch onto an existing `BlkBlock` tree in place.
 */
export function applyBlkTextPatch(
  root: BlkBlock,
  source: string,
  options: BlkTextPatchOptions = {},
): void {
  const where = options.where ?? 'blk text patch';
  const statements = parseStatementsOrThrow(source, where);
  const ctx: ExecutionContext = {
    docRoot: root,
    parentBlock: undefined,
    where,
    sourcePath: options.sourcePath,
    resolveInclude: options.resolveInclude,
    maxIncludeDepth: options.maxIncludeDepth ?? DEFAULT_MAX_INCLUDE_DEPTH,
    includeStack: options.sourcePath ? [normalizeIncludeKey(options.sourcePath)] : [],
    includedOnce: new Set(options.sourcePath ? [normalizeIncludeKey(options.sourcePath)] : []),
  };
  executeStatements(root, statements, ctx);
}

/**
 * Compile a standalone text BLK (which may use `include` and `@override:` / `@delete:` directives)
 * into a self-contained `BlkBlock` ready for binary encoding.
 */
export function compileBlkText(
  source: string,
  options: BlkTextPatchOptions = {},
): BlkBlock {
  const root = emptyBlock('');
  applyBlkTextPatch(root, source, options);
  return root;
}

/**
 * Resolve a pack-internal `include` path against the current BLK's pack-relative path.
 * Supports relative paths (`"germ_pzkpfw_maus.blk"`, `"../common/guns.blk"`) as well as
 * pack-root paths (`"/gamedata/..."`, `"#/gamedata/..."`).
 */
export function resolvePackRelativePath(
  fromPath: string | undefined,
  includePath: string,
  where = 'include',
): string {
  const normalized = includePath.trim().replaceAll('\\', '/');
  if (!normalized) {
    throw new BlkPatchError(`${where}: include path must not be empty`);
  }

  let rawPath: string;
  if (normalized.toLowerCase().startsWith('#/develop/gamebase/')) {
    rawPath = normalized.slice('#/develop/gamebase/'.length);
  } else if (normalized.startsWith('#/')) {
    rawPath = normalized.slice(2);
  } else if (normalized.startsWith('/')) {
    rawPath = normalized.slice(1);
  } else if (fromPath) {
    const base = fromPath.replaceAll('\\', '/');
    const lastSlash = base.lastIndexOf('/');
    const baseDir = lastSlash >= 0 ? base.slice(0, lastSlash) : '';
    rawPath = baseDir ? `${baseDir}/${normalized}` : normalized;
  } else {
    rawPath = normalized;
  }

  const resolvedSegments: string[] = [];
  for (const segment of rawPath.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (resolvedSegments.length === 0) {
        throw new BlkPatchError(`${where}: include path "${includePath}" escapes archive root`);
      }
      resolvedSegments.pop();
    } else {
      resolvedSegments.push(segment);
    }
  }
  if (resolvedSegments.length === 0) {
    throw new BlkPatchError(`${where}: include path "${includePath}" resolves to empty path`);
  }
  return resolvedSegments.join('/');
}

function parseStatementsOrThrow(source: string, where: string): BlkStatement[] {
  try {
    return parseBlkStatements(source);
  } catch (error) {
    const detail = error instanceof BlkFormatError || error instanceof Error ? error.message : String(error);
    throw new BlkPatchError(`${where}: ${detail}`);
  }
}

function executeStatements(
  target: BlkBlock,
  statements: readonly BlkStatement[],
  ctx: ExecutionContext,
): void {
  for (const stmt of statements) {
    switch (stmt.kind) {
      case 'include':
        executeInclude(target, stmt, ctx);
        break;
      case 'param':
        executeParam(target, stmt, ctx);
        break;
      case 'block':
        executeBlock(target, stmt, ctx);
        break;
    }
  }
}

function executeInclude(
  target: BlkBlock,
  stmt: Extract<BlkStatement, { kind: 'include' }>,
  ctx: ExecutionContext,
): void {
  const loc = `${ctx.where}:${stmt.line}`;
  if (!ctx.resolveInclude) {
    throw new BlkPatchError(`${loc}: include "${stmt.path}" is not supported in this context`);
  }
  const resolved = ctx.resolveInclude(stmt.path, ctx.sourcePath);
  if (!resolved) {
    throw new BlkPatchError(`${loc}: included BLK "${stmt.path}" not found`);
  }

  const key = normalizeIncludeKey(resolved.resolvedPath);
  if (stmt.once && ctx.includedOnce.has(key)) return;
  if (ctx.includeStack.includes(key)) {
    throw new BlkPatchError(
      `${loc}: circular include detected: ${[...ctx.includeStack, key].join(' -> ')}`,
    );
  }
  if (ctx.includeStack.length >= ctx.maxIncludeDepth) {
    throw new BlkPatchError(
      `${loc}: include depth limit (${ctx.maxIncludeDepth}) exceeded at "${resolved.resolvedPath}"`,
    );
  }

  ctx.includedOnce.add(key);
  ctx.includeStack.push(key);
  try {
    if (resolved.content.kind === 'block') {
      const cloned = cloneBlock(resolved.content.block);
      target.params.push(...cloned.params);
      target.blocks.push(...cloned.blocks);
    } else {
      const childWhere = `${ctx.where} -> include "${resolved.resolvedPath}"`;
      const childStatements = parseStatementsOrThrow(resolved.content.text, childWhere);
      executeStatements(target, childStatements, {
        ...ctx,
        where: childWhere,
        sourcePath: resolved.resolvedPath,
      });
    }
  } finally {
    ctx.includeStack.pop();
  }
}

function executeParam(
  target: BlkBlock,
  stmt: Extract<BlkStatement, { kind: 'param' }>,
  ctx: ExecutionContext,
): void {
  const loc = `${ctx.where}:${stmt.line}`;
  const parsed = parseDirectiveName(stmt.name);
  if (!parsed) {
    appendParam(target, unescapeAtPrefix(stmt.name), stmt.value);
    return;
  }

  const { directive, rest } = parsed;
  if (!rest) {
    throw new BlkPatchError(`${loc}: missing parameter name after "@${directive}:"`);
  }

  switch (directive) {
    case 'override':
      setParam(target, rest, stmt.value);
      return;
    case 'override-last': {
      let lastIdx = -1;
      for (let i = target.params.length - 1; i >= 0; i -= 1) {
        if (target.params[i]!.name === rest) {
          lastIdx = i;
          break;
        }
      }
      if (lastIdx >= 0) {
        target.params[lastIdx] = { name: rest, value: stmt.value };
      } else {
        appendParam(target, rest, stmt.value);
      }
      return;
    }
    case 'delete': {
      const idx = target.params.findIndex((param) => param.name === rest);
      if (idx >= 0) target.params.splice(idx, 1);
      return;
    }
    case 'delete-last': {
      for (let i = target.params.length - 1; i >= 0; i -= 1) {
        if (target.params[i]!.name === rest) {
          target.params.splice(i, 1);
          break;
        }
      }
      return;
    }
    case 'delete-all':
      target.params = target.params.filter((param) => param.name !== rest);
      return;
    default:
      throw new BlkPatchError(
        `${loc}: unknown or invalid parameter directive "@${directive}:" (supported: ${SUPPORTED_PARAM_DIRECTIVES})`,
      );
  }
}

function executeBlock(
  target: BlkBlock,
  stmt: Extract<BlkStatement, { kind: 'block' }>,
  ctx: ExecutionContext,
): void {
  const loc = `${ctx.where}:${stmt.line}`;
  const childCtx: ExecutionContext = { ...ctx, parentBlock: target };
  const parsed = parseDirectiveName(stmt.name);
  if (!parsed) {
    const child = emptyBlock(unescapeAtPrefix(stmt.name));
    executeStatements(child, stmt.body, childCtx);
    target.blocks.push(child);
    return;
  }

  const { directive, rest } = parsed;
  if (!rest) {
    throw new BlkPatchError(`${loc}: missing target name after "@${directive}:"`);
  }

  switch (directive) {
    case 'override': {
      const step = parseStep(rest, loc);
      const idx = findChildBlockIndex(target, step);
      if (idx >= 0) {
        executeStatements(target.blocks[idx]!, stmt.body, childCtx);
        return;
      }
      if (step.index !== undefined) {
        throw new BlkPatchError(`${loc}: block "${rest}" not found`);
      }
      const created = emptyBlock(step.name);
      target.blocks.push(created);
      executeStatements(created, stmt.body, childCtx);
      return;
    }
    case 'override-last': {
      if (hasIndexSuffix(rest)) {
        throw new BlkPatchError(`${loc}: "@override-last:" does not accept an index suffix ("${rest}")`);
      }
      const lastIdx = findLastChildBlockIndex(target, rest);
      if (lastIdx >= 0) {
        executeStatements(target.blocks[lastIdx]!, stmt.body, childCtx);
        return;
      }
      const created = emptyBlock(rest);
      target.blocks.push(created);
      executeStatements(created, stmt.body, childCtx);
      return;
    }
    case 'replace': {
      const step = parseStep(rest, loc);
      const idx = findChildBlockIndex(target, step);
      if (idx < 0 && step.index !== undefined) {
        throw new BlkPatchError(`${loc}: block "${rest}" not found`);
      }
      const replacement = emptyBlock(step.name);
      executeStatements(replacement, stmt.body, childCtx);
      if (idx >= 0) {
        target.blocks[idx] = replacement;
      } else {
        target.blocks.push(replacement);
      }
      return;
    }
    case 'delete': {
      if (stmt.body.length > 0) {
        throw new BlkPatchError(`${loc}: "@delete:${rest}" block body must be empty (use "@replace:${rest}" to replace)`);
      }
      const step = parseStep(rest, loc);
      const idx = findChildBlockIndex(target, step);
      if (idx >= 0) target.blocks.splice(idx, 1);
      return;
    }
    case 'delete-last': {
      if (stmt.body.length > 0) {
        throw new BlkPatchError(`${loc}: "@delete-last:${rest}" block body must be empty`);
      }
      if (hasIndexSuffix(rest)) {
        throw new BlkPatchError(`${loc}: "@delete-last:" does not accept an index suffix ("${rest}")`);
      }
      const lastIdx = findLastChildBlockIndex(target, rest);
      if (lastIdx >= 0) target.blocks.splice(lastIdx, 1);
      return;
    }
    case 'delete-all': {
      if (stmt.body.length > 0) {
        throw new BlkPatchError(`${loc}: "@delete-all:${rest}" block body must be empty`);
      }
      if (hasIndexSuffix(rest)) {
        throw new BlkPatchError(`${loc}: "@delete-all:" does not accept an index suffix ("${rest}")`);
      }
      target.blocks = target.blocks.filter((child) => child.name !== rest);
      return;
    }
    case 'clone-last': {
      if (hasIndexSuffix(rest)) {
        throw new BlkPatchError(`${loc}: "@clone-last:" does not accept an index suffix ("${rest}")`);
      }
      const lastIdx = findLastChildBlockIndex(target, rest);
      if (lastIdx < 0) {
        throw new BlkPatchError(`${loc}: "@clone-last:${rest}" source block not found`);
      }
      const cloned = cloneBlock(target.blocks[lastIdx]!, rest);
      executeStatements(cloned, stmt.body, childCtx);
      target.blocks.push(cloned);
      return;
    }
    case 'clone': {
      if (rest.includes('->')) {
        const cloned = buildClonedBlock(target, rest, stmt.body, loc, childCtx);
        const existingIdx = target.blocks.findIndex((child) => child.name === cloned.name);
        if (existingIdx >= 0) {
          target.blocks[existingIdx] = cloned;
        } else {
          target.blocks.push(cloned);
        }
        return;
      }
      // Dagor-native `@clone:<sourcePath> { ... }`: deep-clone source keeping its name and append.
      const source = resolveSourceBlock(target, rest, loc, ctx, '@clone:');
      const cloned = cloneBlock(source, source.name);
      executeStatements(cloned, stmt.body, childCtx);
      target.blocks.push(cloned);
      return;
    }
    case 'inherit': {
      const source = resolveInheritSource(target, rest, loc, ctx);
      const cloned = cloneBlock(source);
      target.params.push(...cloned.params);
      target.blocks.push(...cloned.blocks);
      if (stmt.body.length > 0) {
        executeStatements(target, stmt.body, ctx);
      }
      return;
    }
    case 'after':
    case 'before': {
      const colonIdx = rest.indexOf(':');
      if (colonIdx <= 0 || colonIdx === rest.length - 1) {
        throw new BlkPatchError(
          `${loc}: "@${directive}:" must be formatted as "@${directive}:<anchor>:<newBlockName>"`,
        );
      }
      const anchorRaw = rest.slice(0, colonIdx);
      const specRaw = rest.slice(colonIdx + 1);
      const anchorStep = parseStep(anchorRaw, loc);

      let created: BlkBlock;
      if (specRaw.startsWith('@clone:')) {
        created = buildClonedBlock(target, specRaw.slice('@clone:'.length), stmt.body, loc, childCtx);
      } else {
        const nestedDirective = parseDirectiveName(specRaw);
        if (nestedDirective) {
          throw new BlkPatchError(
            `${loc}: "@${directive}:" only supports a block name or "@clone:<source>-><newName>" after anchor`,
          );
        }
        created = emptyBlock(unescapeAtPrefix(specRaw));
        executeStatements(created, stmt.body, childCtx);
      }

      const anchorIdx = findChildBlockIndex(target, anchorStep);
      if (anchorIdx < 0) {
        target.blocks.push(created);
      } else {
        const insertAt = directive === 'after' ? anchorIdx + 1 : anchorIdx;
        target.blocks.splice(insertAt, 0, created);
      }
      return;
    }
    default:
      throw new BlkPatchError(
        `${loc}: unknown or invalid block directive "@${directive}:" (supported: ${SUPPORTED_BLOCK_DIRECTIVES})`,
      );
  }
}

function buildClonedBlock(
  target: BlkBlock,
  spec: string,
  body: readonly BlkStatement[],
  loc: string,
  childCtx: ExecutionContext,
): BlkBlock {
  const arrowIdx = spec.indexOf('->');
  if (arrowIdx <= 0 || arrowIdx + 2 >= spec.length) {
    throw new BlkPatchError(
      `${loc}: "@clone:" must be formatted as "@clone:<sourcePath>-><newBlockName>"`,
    );
  }
  const sourceSpec = spec.slice(0, arrowIdx);
  const newName = spec.slice(arrowIdx + 2);
  if (newName.includes('/') || hasIndexSuffix(newName)) {
    throw new BlkPatchError(`${loc}: "@clone:" target name "${newName}" must be a plain block name`);
  }

  const source = resolveSourceBlock(target, sourceSpec, loc, childCtx, '@clone:');
  const cloned = cloneBlock(source, unescapeAtPrefix(newName));
  executeStatements(cloned, body, childCtx);
  return cloned;
}

function resolveSourceBlock(
  base: BlkBlock,
  sourceSpec: string,
  loc: string,
  ctx: ExecutionContext,
  directiveLabel: string,
): BlkBlock {
  const fromRoot = sourceSpec.startsWith('/');
  const pathText = fromRoot ? sourceSpec.slice(1) : sourceSpec;
  const segments = pathText.split('/').filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    throw new BlkPatchError(`${loc}: "${directiveLabel}" source path must not be empty`);
  }
  const found = tryResolveBlockPath(fromRoot ? ctx.docRoot : base, segments, loc);
  if (!found) {
    throw new BlkPatchError(`${loc}: "${directiveLabel}" source block "${sourceSpec}" not found`);
  }
  return found;
}

function resolveInheritSource(
  target: BlkBlock,
  sourceSpec: string,
  loc: string,
  ctx: ExecutionContext,
): BlkBlock {
  const fromRoot = sourceSpec.startsWith('/');
  const pathText = fromRoot ? sourceSpec.slice(1) : sourceSpec;
  const segments = pathText.split('/').filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    throw new BlkPatchError(`${loc}: "@inherit:" source path must not be empty`);
  }
  if (fromRoot) {
    const found = tryResolveBlockPath(ctx.docRoot, segments, loc);
    if (found) return found;
  } else {
    // Prefer sibling in parent block (typical template inheritance), then document root, then child.
    if (ctx.parentBlock) {
      const fromParent = tryResolveBlockPath(ctx.parentBlock, segments, loc);
      if (fromParent && fromParent !== target) return fromParent;
    }
    const fromDocRoot = tryResolveBlockPath(ctx.docRoot, segments, loc);
    if (fromDocRoot && fromDocRoot !== target) return fromDocRoot;
    const fromSelf = tryResolveBlockPath(target, segments, loc);
    if (fromSelf) return fromSelf;
  }
  throw new BlkPatchError(`${loc}: "@inherit:" source block "${sourceSpec}" not found`);
}

function tryResolveBlockPath(start: BlkBlock, segments: readonly string[], loc: string): BlkBlock | undefined {
  let current = start;
  for (const segment of segments) {
    const step = parseStep(segment, loc);
    const idx = findChildBlockIndex(current, step);
    if (idx < 0) return undefined;
    current = current.blocks[idx]!;
  }
  return current;
}

function findLastChildBlockIndex(parent: BlkBlock, name: string): number {
  for (let i = parent.blocks.length - 1; i >= 0; i -= 1) {
    if (parent.blocks[i]!.name === name) return i;
  }
  return -1;
}

function parseDirectiveName(rawName: string): { readonly directive: string; readonly rest: string } | undefined {
  if (rawName.startsWith('@@')) return undefined;
  const match = DIRECTIVE_PATTERN.exec(rawName);
  if (!match) return undefined;
  return { directive: match[1]!, rest: match[2]! };
}

function unescapeAtPrefix(rawName: string): string {
  return rawName.startsWith('@@') ? rawName.slice(1) : rawName;
}

function hasIndexSuffix(raw: string): boolean {
  return /^.+\[\d+\]$/.test(raw);
}

function parseStep(raw: string, loc: string): BlkPathStep {
  const match = /^(.+)\[(\d+)\]$/.exec(raw);
  if (!match) {
    if (!raw) throw new BlkPatchError(`${loc}: empty block name`);
    return { name: unescapeAtPrefix(raw) };
  }
  return { name: unescapeAtPrefix(match[1]!), index: Number(match[2]!) };
}

function findChildBlockIndex(parent: BlkBlock, step: BlkPathStep): number {
  const wanted = step.index ?? 0;
  let seen = 0;
  for (let i = 0; i < parent.blocks.length; i += 1) {
    if (parent.blocks[i]!.name !== step.name) continue;
    if (seen === wanted) return i;
    seen += 1;
  }
  return -1;
}

function normalizeIncludeKey(path: string): string {
  return path.replaceAll('\\', '/').toLowerCase();
}
