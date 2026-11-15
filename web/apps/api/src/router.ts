import type { ObjectStorage } from '@zhijing/storage'
import type { Directory } from './auth/directory.js'
import type { AuthService } from './auth/service.js'
import { createBrainRouter } from './brain/router.js'
import type { BrainService } from './brain/service.pg.js'
import { createAiRouter } from './modules/ai/router.js'
import type { AiStatusService } from './modules/ai/service.pg.js'
import { createAssistRouter } from './modules/assist/router.js'
import type { AssistService } from './modules/assist/service.pg.js'
import { createContentRouters } from './modules/content/content.router.js'
import type { ContentImporter } from './modules/content/importer.pg.js'
import type { AssetRepository } from './modules/content/repository.js'
import { createAssetRouter } from './modules/content/router.js'
import type { ContentService } from './modules/content/texts.pg.js'
import { ThumbnailService } from './modules/content/thumbs.js'
import type { VoiceService } from './modules/content/voice.pg.js'
import type { BrandService } from './modules/customize/brand.pg.js'
import { createBrandRouter, createCustomizeRouter } from './modules/customize/router.js'
import type { CustomizeService } from './modules/customize/service.pg.js'
import type { DeviceFleetService } from './modules/device/fleet.pg.js'
import { createDeviceFleetRouters } from './modules/device/fleet.router.js'
import type { DeviceGuards } from './modules/device/limits.js'
import type { DeviceRepository } from './modules/device/repository.js'
import { createDeviceRouter } from './modules/device/router.js'
import { createDevicePreviewRouter } from './modules/device-preview/router.js'
import type { DevicePreviewService } from './modules/device-preview/service.pg.js'
import { createHealthRouter } from './modules/health/router.js'
import type { HealthService } from './modules/health/service.pg.js'
import { createIdentityRouters } from './modules/identity/router.js'
import { createInsightRouter } from './modules/insight/router.js'
import type { InsightService } from './modules/insight/service.pg.js'
import { createKnowledgeRouter } from './modules/knowledge/router.js'
import type { KnowledgeService } from './modules/knowledge/service.pg.js'
import type { MediaLibrary } from './modules/media/library.pg.js'
import type { MediaUploads } from './modules/media/uploads.pg.js'
import type { NotificationRepository } from './modules/notification/repository.js'
import { createNotificationRouter } from './modules/notification/router.js'
import { createPhrasebookRouter } from './modules/phrasebook/router.js'
import type { PhrasebookService } from './modules/phrasebook/service.pg.js'
import { createPlatformRouters } from './modules/platform/router.js'
import type { PlatformService } from './modules/platform/service.pg.js'
import type { ProjectCopyService } from './modules/project/copy.js'
import type { ProjectRepository } from './modules/project/repository.js'
import { createProjectRouter } from './modules/project/router.js'
import type { NoticeService } from './modules/release/notices.pg.js'
import type { PublishService } from './modules/release/publish.pg.js'
import { createReleaseRouters } from './modules/release/router.js'
import type { ReleaseService } from './modules/release/service.pg.js'
import type { SpaceEditor } from './modules/space/editor.pg.js'
import type { SpaceOperations } from './modules/space/operations.pg.js'
import type { PoiEditor } from './modules/space/poi-editor.pg.js'
import type { PoiIconLibrary } from './modules/space/poi-icons.pg.js'
import type { SpaceRepository } from './modules/space/repository.js'
import type { RouteNetworkEditor } from './modules/space/route-network.pg.js'
import type { RouteRecomputeService } from './modules/space/route-recompute.pg.js'
import { createSpaceRouters } from './modules/space/router.js'
import { createSystemRouter, type SystemDeps, type SystemInfo } from './modules/system/router.js'
import { createTakeawayRouter } from './modules/takeaway/router.js'
import type { TakeawayService } from './modules/takeaway/service.pg.js'
import { createSpeechTranslateRouter } from './modules/translate/router.js'
import type { SpeechTranslateService } from './modules/translate/service.pg.js'
import { os } from './orpc/implementer.js'
import type { RealtimeHub } from './realtime/hub.js'
import { createRealtimeRouter, type RealtimeOptions } from './realtime/router.js'

export interface RouterDeps {
  system: SystemInfo
  systemDeps?: SystemDeps | undefined
  projects: ProjectRepository
  /** 项目复制（二期 2E）；不传时复制接口返回 SERVICE_UNAVAILABLE（仅单测） */
  projectCopy?: ProjectCopyService | undefined
  spaces: SpaceRepository
  /** 空间编辑与底图（M2）；不传时写接口返回 SERVICE_UNAVAILABLE（仅单测） */
  spaceEditor?: SpaceEditor | undefined
  poiEditor?: PoiEditor | undefined
  poiIcons?: PoiIconLibrary | undefined
  routeNetwork?: RouteNetworkEditor | undefined
  /** 空间编辑操作记录与撤回（二期 2C）；不传时这些接口返回 SERVICE_UNAVAILABLE */
  spaceOperations?: SpaceOperations | undefined
  /** 路网重算记录（二期 2C）；不传时重算记录接口返回 SERVICE_UNAVAILABLE */
  routeRecompute?: RouteRecomputeService | undefined
  devices: DeviceRepository
  /** 设备闭环（M1）；不传时这些接口返回 SERVICE_UNAVAILABLE（仅单测） */
  deviceFleet?: DeviceFleetService | undefined
  deviceGuards: DeviceGuards
  assets: AssetRepository
  storage: ObjectStorage
  auth?: AuthService | undefined
  directory?: Directory | undefined
  notifications: NotificationRepository
  realtime?: RealtimeHub | undefined
  realtimeOptions?: RealtimeOptions | undefined
  /** 多语言内容、导入、语音、媒体库（M2 I4）；不传时返回 SERVICE_UNAVAILABLE（仅单测） */
  content?: ContentService | undefined
  importer?: ContentImporter | undefined
  voice?: VoiceService | undefined
  media?: MediaLibrary | undefined
  /** 分片上传（B4-1） */
  mediaUploads?: MediaUploads | undefined
  /** 发布与下发（M3）；不传时这些接口返回 SERVICE_UNAVAILABLE（仅单测） */
  releases?: ReleaseService | undefined
  /** 项目公告（迁移 0021）；不传时公告接口返回 SERVICE_UNAVAILABLE */
  notices?: NoticeService | undefined
  /** 待发布清单（B4-3 水位判定）；不传时接口返回 SERVICE_UNAVAILABLE（仅单测） */
  publish?: PublishService | undefined
  /** 知识库与导览问答（M2 I5）；不传时这些接口返回 SERVICE_UNAVAILABLE（仅单测） */
  knowledge?: KnowledgeService | undefined
  /** 扫码带走（M3 I4）；不传时返回 SERVICE_UNAVAILABLE（仅单测） */
  takeaways?: TakeawayService | undefined
  /** 数据统计（迁移 0023）；不传时返回 SERVICE_UNAVAILABLE */
  insight?: InsightService | undefined
  /** 项目健康检查（只读）；不传时返回 SERVICE_UNAVAILABLE */
  health?: HealthService | undefined
  devicePreview?: DevicePreviewService | undefined
  /** 终端定制（M3）；不传时这些接口返回 SERVICE_UNAVAILABLE（仅单测） */
  customize?: CustomizeService | undefined
  /** 项目品牌（0018）；不传时返回 SERVICE_UNAVAILABLE（仅单测） */
  brand?: BrandService | undefined
  /** 常用短语库（实时语音翻译第一期）；不传时返回 SERVICE_UNAVAILABLE（仅单测） */
  phrasebook?: PhrasebookService | undefined
  /** 语音翻译提供方与一轮翻译（实时语音翻译第一期第 2 步）；不传时返回 SERVICE_UNAVAILABLE（仅单测） */
  speechTranslate?: SpeechTranslateService | undefined
  /** 平台总控与平台目录（后台第二版）；不传时这些接口返回 SERVICE_UNAVAILABLE（仅单测） */
  platform?: PlatformService | undefined
  /** 现场求助（feat/assist-call）；不传时返回 SERVICE_UNAVAILABLE（仅单测） */
  assist?: AssistService | undefined
  /** AI 框架状态（只读）；不传时返回 SERVICE_UNAVAILABLE（仅单测） */
  ai?: AiStatusService | undefined
  /** 知径智慧导览大脑（B3-4）；不传时这些接口返回 SERVICE_UNAVAILABLE（仅单测） */
  brain?: BrainService | undefined
}

/** 组装全部模块路由。os.router() 会在编译期检查是否完整实现了契约。 */
export function createRouter(deps: RouterDeps) {
  const spatial = createSpaceRouters(
    deps.spaces,
    deps.projects,
    deps.spaceEditor,
    deps.poiEditor,
    deps.routeNetwork,
    deps.poiIcons,
    deps.spaceOperations,
    deps.routeRecompute,
  )
  const identity = createIdentityRouters({ auth: deps.auth, directory: deps.directory })
  const fleet = createDeviceFleetRouters(deps.deviceFleet, deps.deviceGuards, {
    releases: deps.releases,
    storage: deps.storage,
  })
  const content = createContentRouters(deps)
  const publishing = createReleaseRouters(deps.releases, deps.notices, deps.publish)
  const thumbs = new ThumbnailService(deps.storage)
  const platform = createPlatformRouters(deps.platform, { assets: deps.assets, thumbs })
  return os.router({
    system: createSystemRouter(deps.system, deps.systemDeps),
    ai: createAiRouter(deps.ai),
    auth: identity.auth,
    member: identity.member,
    role: identity.role,
    audit: identity.audit,
    notification: createNotificationRouter(deps.notifications),
    realtime: createRealtimeRouter(deps.realtime, deps.realtimeOptions),
    project: {
      ...createProjectRouter(
        deps.projects,
        { spaces: deps.spaces, devices: deps.devices },
        deps.projectCopy,
      ),
      ...platform.projectExtras,
    },
    space: spatial.space,
    basemap: spatial.basemap,
    poi: spatial.poi,
    poiIcon: spatial.poiIcon,
    route: spatial.route,
    routeNetwork: spatial.routeNetwork,
    spaceOperation: spatial.spaceOperation,
    device: {
      ...createDeviceRouter(deps.devices, deps.deviceFleet, deps.projects),
      ...fleet.deviceOps,
    },
    deviceSlot: fleet.deviceSlot,
    devicePreview: createDevicePreviewRouter(deps.devicePreview),
    deviceCommand: fleet.deviceCommand,
    deviceAuth: fleet.deviceAuth,
    asset: createAssetRouter(deps.assets, deps.storage, thumbs),
    ...content,
    knowledge: createKnowledgeRouter(deps.knowledge),
    phrasebook: createPhrasebookRouter(deps.phrasebook),
    speechTranslate: createSpeechTranslateRouter(deps.speechTranslate),
    release: publishing.release,
    rollout: publishing.rollout,
    deviceGroup: publishing.deviceGroup,
    notice: publishing.notice,
    scheduledPublish: publishing.scheduledPublish,
    publish: publishing.publish,
    takeaway: createTakeawayRouter(deps.takeaways, deps.deviceGuards),
    insight: createInsightRouter(deps.insight),
    health: createHealthRouter(deps.health),
    customize: createCustomizeRouter(deps.customize),
    brand: createBrandRouter(deps.brand),
    platform: platform.platform,
    deviceType: platform.deviceType,
    assist: createAssistRouter(deps.assist),
    brain: createBrainRouter(deps.brain).brain,
  })
}

export type AppRouter = ReturnType<typeof createRouter>
