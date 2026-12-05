import { z } from 'zod';
import { ClientOriginSchema, CopyIdSchema } from './install.ts';

export const MaintenanceOperationSchema = z.enum(['check', 'repair', 'update', 'compact', 'delete', 'confirm-steam', 'set-source']);
export const MaintenanceRequestSchema = z.object({
  id: CopyIdSchema,
  operation: MaintenanceOperationSchema,
  deleteFiles: z.boolean().default(false),
  restoreStock: z.boolean().default(false),
  deleteData: z.boolean().default(false),
  sourcePath: z.string().min(1).optional(),
  steamLocations: z.object({
    copyPath: z.string().min(1),
    dataPath: z.string().min(1),
  }).optional(),
});
export const MaintenanceInfoSchema = z.object({
  sourceVersion: z.string().nullable(),
  updateAvailable: z.boolean(),
  updatePreservesSpaceSaving: z.boolean(),
  spaceSavingAvailable: z.boolean(),
  steamConfirmationRequired: z.boolean(),
  steamLocations: z.object({
    copyPath: z.string(),
    dataPath: z.string(),
    copyInSteam: z.boolean(),
    dataInSteam: z.boolean(),
  }).nullable(),
  clientOrigin: ClientOriginSchema.nullable(),
  hasHardlinkedResources: z.boolean(),
  canDeleteFiles: z.boolean(),
  canRestoreAndRemove: z.boolean(),
});
export const MaintenanceProgressSchema = z.object({
  id: CopyIdSchema,
  operation: MaintenanceOperationSchema,
  phase: z.enum(['checking', 'copying', 'applying']),
  doneBytes: z.number().nonnegative(),
  totalBytes: z.number().nonnegative(),
});

export type MaintenanceRequest = z.output<typeof MaintenanceRequestSchema>;
export type MaintenanceInfo = z.output<typeof MaintenanceInfoSchema>;
export type MaintenanceProgress = z.output<typeof MaintenanceProgressSchema>;
