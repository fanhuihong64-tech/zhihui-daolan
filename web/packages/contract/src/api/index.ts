import { brand, customize } from '../customize/index.js'
import { insight } from '../insight/index.js'
import {
  deviceGroup,
  notice,
  publish,
  release,
  rollout,
  scheduledPublish,
} from '../release/index.js'
import { ai } from './ai.js'
import { asset } from './asset.js'
import { assist } from './assist.js'
import { audit } from './audit.js'
import { auth } from './auth.js'
import { basemap } from './basemap.js'
import { brain } from './brain.js'
import { contentImport, glossary, language, lexicon, poiText, voice } from './content.js'
import { device } from './device.js'
import { deviceAuth, deviceCommand, deviceSlot } from './device-fleet.js'
import { devicePreview } from './device-preview.js'
import { health } from './health.js'
import { knowledge } from './knowledge.js'
import { media } from './media.js'
import { member } from './member.js'
import { notification } from './notification.js'
import { phrasebook } from './phrasebook.js'
import { deviceType, platform } from './platform.js'
import { project } from './project.js'
import { realtime } from './realtime.js'
import { role } from './role.js'
import { poi, poiIcon, route, routeNetwork, space, spaceOperation } from './space.js'
import { speechTranslate } from './speech-translate.js'
import { system } from './system.js'
import { takeaway } from './takeaway.js'

export * from './ai.js'
export * from './asset.js'
export * from './assist.js'
export * from './audit.js'
export * from './auth.js'
export * from './base.js'
export * from './basemap.js'
export * from './brain.js'
export * from './content.js'
export * from './device.js'
export * from './device-fleet.js'
export * from './device-preview.js'
export * from './health.js'
export * from './knowledge.js'
export * from './media.js'
export * from './member.js'
export * from './notification.js'
export * from './phrasebook.js'
export * from './platform.js'
export * from './project.js'
export * from './realtime.js'
export * from './role.js'
export * from './space.js'
export * from './speech-translate.js'
export * from './system.js'
export * from './takeaway.js'

/** 全平台接口契约（按模块分组）。后端 implement 它，SDK 与 OpenAPI 从它生成。 */
export const contract = {
  system,
  ai,
  auth,
  member,
  role,
  audit,
  notification,
  realtime,
  project,
  space,
  basemap,
  poi,
  poiIcon,
  route,
  routeNetwork,
  spaceOperation,
  device,
  deviceSlot,
  devicePreview,
  deviceCommand,
  deviceAuth,
  asset,
  language,
  poiText,
  glossary,
  lexicon,
  contentImport,
  voice,
  media,
  knowledge,
  phrasebook,
  speechTranslate,
  release,
  rollout,
  deviceGroup,
  notice,
  scheduledPublish,
  publish,
  insight,
  health,
  takeaway,
  customize,
  brand,
  platform,
  deviceType,
  assist,
  brain,
}

export type Contract = typeof contract
