// 查询构造器从这里取：保证全仓只有一份 drizzle-orm 实例（类型才能互认）
export {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
export * from './bootstrap.ts'
export * from './boss.ts'
export * from './client.ts'
export * from './env.ts'
export * from './idempotency.ts'
export * from './identity.ts'
export * from './migrator.ts'
export * from './operations.ts'
export * from './outbox.ts'
export * from './roles.ts'
export * from './rollback-check.ts'
export type {
  ActivationCodeRow,
  AssetRow,
  AudioAssetRow,
  AuditEventRow,
  BasemapVersionRow,
  DeviceCommandRow,
  DeviceCredentialRow,
  DeviceHeartbeatRow,
  DeviceRegistrationRow,
  DeviceRow,
  DeviceSlotRow,
  IdempotencyKeyRow,
  ImportBatchRow,
  ImportRowRow,
  LngLatValue,
  MediaAssetRow,
  MediaUploadSessionRow,
  MediaVariantValue,
  MembershipRow,
  NewProjectRow,
  NotificationRow,
  OutboxRow,
  PoiRow,
  PoiTextRow,
  PoiTextSnapshot,
  PoiTypeRow,
  ProjectLanguageRow,
  ProjectRow,
  RoleRow,
  RouteEdgeRow,
  RouteNetworkRow,
  RouteNodeRow,
  RouteRow,
  SessionRow,
  SpaceGeorefValue,
  SpaceOperationSnapshot,
  SpaceRow,
  SpeechProviderConfigRow,
  SystemHealthCheckRow,
  TenantRow,
  TtsJobRow,
  UserRow,
} from './schema.ts'
export * as schema from './schema.ts'
export {
  activationCodes,
  assets,
  audioAssets,
  auditEvents,
  basemapVersions,
  deviceCommands,
  deviceCredentials,
  deviceCredentialTombstones,
  deviceHeartbeats,
  deviceRegistrations,
  deviceSlots,
  devices,
  geoPoint,
  glossaryTerms,
  idempotencyKeys,
  importBatches,
  importRows,
  importTemplates,
  lexiconEntries,
  mediaAssets,
  mediaUploadSessions,
  memberships,
  notifications,
  outbox,
  parseEwkbPoint,
  passwordResetTokens,
  poiAliases,
  poiMedia,
  pois,
  poiTextRevisions,
  poiTexts,
  poiTypes,
  poiTypeLinks,
  projectLanguages,
  projects,
  roles,
  routeEdges,
  routeNetworks,
  routeNodes,
  routeRecomputeResults,
  routeRecomputeRuns,
  routes,
  sessions,
  spaceEditOperations,
  spaces,
  speechProviderConfigs,
  systemHealthChecks,
  tenantSecrets,
  tenants,
  ttsJobItems,
  ttsJobs,
  ttsUsage,
  users,
} from './schema.ts'
export type { AssistEscalationRow, AssistRequestRow, AssistSettingsRow } from './schema-assist.ts'
export { assistEscalations, assistRequests, assistSettings } from './schema-assist.ts'
export type {
  ProjectBrandRow,
  TerminalCustomizationRow,
  TerminalCustomizationVersionRow,
} from './schema-customize.ts'
export {
  projectBrands,
  terminalCustomizations,
  terminalCustomizationVersions,
} from './schema-customize.ts'
export type {
  InsightDailyHourRow,
  InsightDailyPoiRow,
  InsightDailyProjectRow,
  InsightDailySlotRow,
  InsightEventRow,
} from './schema-insight.ts'
export {
  insightDailyHour,
  insightDailyPoi,
  insightDailyProject,
  insightDailySlot,
  insightEvents,
  insightRecomputeDays,
} from './schema-insight.ts'
export type {
  KnowledgeChunkRow,
  KnowledgeEntryRow,
  KnowledgeKind,
  KnowledgeSnapshot,
} from './schema-knowledge.ts'
export {
  knowledgeChunks,
  knowledgeEntries,
  knowledgeRevisions,
  vectorAny,
} from './schema-knowledge.ts'
export type {
  PhraseAudioStatus,
  PhraseCategoryRow,
  PhraseRow,
  PhraseTextRow,
} from './schema-phrasebook.ts'
export { phraseCategories, phrases, phraseTexts } from './schema-phrasebook.ts'
export type { DeviceTypeRow, PlatformTemplateRow } from './schema-platform.ts'
export { deviceTypes, platformSettings, platformTemplates } from './schema-platform.ts'
export type { ProjectPoiIconRow } from './schema-poi-content.ts'
export { projectPoiIcons } from './schema-poi-content.ts'
export type { PoiPlaybackRow } from './schema-poi-media.ts'
export { poiPlayback } from './schema-poi-media.ts'
export type {
  DeviceGroupRow,
  NoticeRow,
  PublishRow,
  ReleaseArtifactRow,
  ReleaseRow,
  RolloutRow,
  RolloutTargetRow,
  ScheduledPublishRow,
  TakeawayRow,
} from './schema-release.ts'
export {
  deviceGroups,
  notices,
  publishes,
  releaseArtifacts,
  releases,
  rollouts,
  rolloutTargets,
  scheduledPublishes,
  takeaways,
} from './schema-release.ts'
export * from './seed.ts'
export * from './setup.ts'
export * from './snapshot.ts'
export * from './tenant.ts'
