/**
 * BLK documents, the data format of the Dagor engine: decode the binary forms found in the
 * game's data packs, keep every value's type, and encode a self-contained binary document
 * the game accepts.
 *
 * Format source: DagorEngine prog/engine/ioSys/dataBlock/ (BSD-3).
 */
export type { BlkBlock, BlkParam, BlkValue, BlkValueType } from './model.ts';
export { emptyBlock } from './model.ts';
export { BlkFormatError } from './errors.ts';
export { BlkLabel, decodeBlk, encodeBlk, type SharedNameContext } from './binary/format.ts';
export { parseSharedNameMap, type SharedNameMap } from './shared-name-map.ts';
export { appendParam, cloneBlock, ensureBlock, findBlock, findParam, setParam, visitParams } from './tree.ts';
export { formatBlkText } from './text/format-text.ts';
export { isBinaryBlk, parseBlkStatements, parseBlkText, type BlkStatement } from './text/parse-text.ts';
export { singleVehiclePackId, stableGuid } from './stable-guid.ts';
