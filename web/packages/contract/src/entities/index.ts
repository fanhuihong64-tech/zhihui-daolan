export * from './assist.js'
export * from './common.js'
export * from './content.js'
export * from './device.js'
export * from './identity.js'
export * from './knowledge.js'
export * from './notification.js'
export * from './phrasebook.js'
export * from './poi.js'
export * from './project.js'
export * from './route.js'
export * from './space.js'
export * from './speech-translate.js'

import { assistRequestSchema, assistSettingsSchema, assistStatsSchema } from './assist.js'
import {
  audioAssetSchema,
  importBatchSchema,
  mediaSchema,
  poiTextSchema,
  projectLanguageSchema,
  ttsJobSchema,
} from './content.js'
import {
  deviceCommandSchema,
  deviceCredentialSchema,
  deviceHeartbeatSchema,
  deviceSchema,
  deviceSessionSchema,
  deviceSlotSchema,
  issuedActivationCodeSchema,
} from './device.js'
import { auditEventSchema, memberSchema, roleSchema, sessionSchema } from './identity.js'
import { guideAnswerSchema, knowledgeEntrySchema } from './knowledge.js'
import { notificationSchema } from './notification.js'
import { phrasebookSchema, phraseCategorySchema, phraseSchema } from './phrasebook.js'
import { poiSchema, poiTypeSchema } from './poi.js'
import { projectDetailSchema, projectSchema } from './project.js'
import { routeNetworkSchema, routeSchema } from './route.js'
import { basemapVersionSchema, spaceSchema } from './space.js'
import { speechTranslateStatusSchema, speechTranslateTurnSchema } from './speech-translate.js'

/** 对外导出 JSON Schema 的实体清单（codegen 读取）。 */
export const entitySchemas = {
  AssistRequest: assistRequestSchema,
  AssistSettings: assistSettingsSchema,
  AssistStats: assistStatsSchema,
  AudioAsset: audioAssetSchema,
  AuditEvent: auditEventSchema,
  BasemapVersion: basemapVersionSchema,
  Device: deviceSchema,
  DeviceCommand: deviceCommandSchema,
  DeviceCredential: deviceCredentialSchema,
  DeviceHeartbeat: deviceHeartbeatSchema,
  DeviceSession: deviceSessionSchema,
  DeviceSlot: deviceSlotSchema,
  GuideAnswer: guideAnswerSchema,
  ImportBatch: importBatchSchema,
  IssuedActivationCode: issuedActivationCodeSchema,
  KnowledgeEntry: knowledgeEntrySchema,
  Media: mediaSchema,
  Member: memberSchema,
  Notification: notificationSchema,
  Phrase: phraseSchema,
  PhraseCategory: phraseCategorySchema,
  Phrasebook: phrasebookSchema,
  Poi: poiSchema,
  PoiText: poiTextSchema,
  PoiType: poiTypeSchema,
  Project: projectSchema,
  ProjectDetail: projectDetailSchema,
  ProjectLanguage: projectLanguageSchema,
  Role: roleSchema,
  Route: routeSchema,
  RouteNetwork: routeNetworkSchema,
  Session: sessionSchema,
  Space: spaceSchema,
  SpeechTranslateStatus: speechTranslateStatusSchema,
  SpeechTranslateTurn: speechTranslateTurnSchema,
  TtsJob: ttsJobSchema,
} as const
