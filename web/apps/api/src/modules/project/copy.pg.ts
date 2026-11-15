import type { Project } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import {
  and,
  appendToOutbox,
  audioAssets,
  basemapVersions,
  type Database,
  eq,
  inArray,
  isNull,
  mediaAssets,
  poiAliases,
  poiMedia,
  poiPlayback,
  pois,
  poiTexts,
  poiTypes,
  projectLanguages,
  projectPoiIcons,
  projects,
  routeEdges,
  routeNetworks,
  routeNodes,
  routes,
  spaces,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import { buildEvent } from '../../events.js'
import type {
  CopiedCounts,
  CopyProjectInput,
  ProjectCopyActor,
  ProjectCopyService,
} from './copy.js'
import { projectScopeCondition } from './repository.pg.js'

/** PG 唯一约束冲突（并发起号时重试一次） */
const UNIQUE_VIOLATION = '23505'

function pgCode(error: unknown): string | undefined {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return undefined
}

/** 新项目短码：源短码-2、源短码-3……同租户内不重复（软删除的不占用）。 */
async function nextProjectCode(
  tx: Transaction,
  tenantId: string,
  sourceCode: string,
): Promise<string> {
  const rows = await tx
    .select({ code: projects.code })
    .from(projects)
    .where(and(eq(projects.tenantId, tenantId), isNull(projects.deletedAt)))
  const used = new Set(rows.map((row) => row.code))
  for (let n = 2; n < 1000; n += 1) {
    const code = `${sourceCode}-${n}`
    if (!used.has(code)) return code
  }
  return `${sourceCode}-${uuidv7().slice(-6)}`
}

/** blocks 里的媒体引用指向媒体库，重映射到新项目的媒体 ID；源媒体没复制过来时去掉这一块。 */
function remapBlocks(
  blocks: { kind: string; mediaId?: string; mediaIds?: string[] }[] | null,
  mediaMap: ReadonlyMap<string, string>,
): { kind: string; mediaId?: string; mediaIds?: string[] }[] | null {
  if (!blocks) return null
  const next: { kind: string; mediaId?: string; mediaIds?: string[] }[] = []
  for (const block of blocks) {
    const mediaId = block.mediaId ? mediaMap.get(block.mediaId) : undefined
    if (block.mediaId && !mediaId) continue
    const mediaIds = block.mediaIds
      ?.map((id) => mediaMap.get(id))
      .filter((id): id is string => !!id)
    if (block.mediaIds?.length && (!mediaIds || mediaIds.length === 0)) continue
    next.push({
      kind: block.kind,
      ...(mediaId ? { mediaId } : {}),
      ...(mediaIds?.length ? { mediaIds } : {}),
    })
  }
  return next
}

function toProject(row: typeof projects.$inferSelect): Project {
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    code: row.code,
    timeZone: row.timeZone,
    status: row.status as Project['status'],
    kind: row.kind as Project['kind'],
    address: row.address,
    center: row.center,
    languages: row.languages as Project['languages'],
    shortName: row.shortName,
    hiddenDeviceTypes: row.hiddenDeviceTypes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  }
}

/**
 * PostgreSQL 实现：一个租户事务里建新项目并复制内容。
 * 先起号并加事务级 advisory lock，同一租户的并发复制不会抢到同一个短码。
 */
export class PgProjectCopyService implements ProjectCopyService {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  async copy(actor: ProjectCopyActor, input: CopyProjectInput) {
    const tenantId = actor.tenantId
    try {
      return await withTenant(this.#db, tenantId, (tx) => this.#copyInTx(tx, actor, input))
    } catch (error) {
      // 极少数并发窗口没被锁住时（另一实例已抢先建了同短码），整笔重来一次
      if (pgCode(error) !== UNIQUE_VIOLATION) throw error
      return withTenant(this.#db, tenantId, (tx) => this.#copyInTx(tx, actor, input))
    }
  }

  async #copyInTx(tx: Transaction, actor: ProjectCopyActor, input: CopyProjectInput) {
    const [source] = await tx
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.tenantId, actor.tenantId),
          eq(projects.id, input.sourceProjectId),
          isNull(projects.deletedAt),
          projectScopeCondition(actor.scope),
        ),
      )
    if (!source) throw contractError('PROJECT_NOT_FOUND', { projectId: input.sourceProjectId })

    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`project-copy:${actor.tenantId}`}))`,
    )
    const code = await nextProjectCode(tx, actor.tenantId, source.code)
    const projectId = uuidv7()

    const [created] = await tx
      .insert(projects)
      .values({
        id: projectId,
        tenantId: actor.tenantId,
        name: input.name,
        code,
        timeZone: source.timeZone,
        status: 'draft',
        kind: source.kind,
        address: source.address,
        center: source.center,
        languages: source.languages,
        region: source.region,
        createdBy: actor.userId,
        shortName: null,
        hiddenDeviceTypes: source.hiddenDeviceTypes,
      })
      .returning()
    if (!created) throw new Error('项目复制失败：新项目没有写入')

    const counts: CopiedCounts = {
      spaces: 0,
      pois: 0,
      routes: 0,
      routeNetworks: 0,
      poiTypes: 0,
      media: 0,
      texts: 0,
    }

    // ── 空间（父空间先写，parent_id 重映射） ──────────────────────────
    const sourceSpaces = await tx
      .select()
      .from(spaces)
      .where(
        and(
          eq(spaces.tenantId, actor.tenantId),
          eq(spaces.projectId, source.id),
          isNull(spaces.deletedAt),
        ),
      )
    const spaceMap = new Map<string, string>()
    for (const space of sourceSpaces) spaceMap.set(space.id, uuidv7())
    const byParent = new Map<string | null, (typeof sourceSpaces)[number][]>()
    for (const space of sourceSpaces) {
      const parent = space.parentId && spaceMap.has(space.parentId) ? space.parentId : null
      const list = byParent.get(parent) ?? []
      list.push(space)
      byParent.set(parent, list)
    }
    const ordered: (typeof sourceSpaces)[number][] = []
    const seen = new Set<string>()
    const visit = (parent: string | null) => {
      for (const space of byParent.get(parent) ?? []) {
        if (seen.has(space.id)) continue
        seen.add(space.id)
        ordered.push(space)
        visit(space.id)
      }
    }
    visit(null)
    for (const space of sourceSpaces) if (!seen.has(space.id)) ordered.push(space)

    if (ordered.length > 0) {
      await tx.insert(spaces).values(
        ordered.map((space) => ({
          id: spaceMap.get(space.id),
          tenantId: actor.tenantId,
          projectId,
          parentId: space.parentId ? (spaceMap.get(space.parentId) ?? null) : null,
          importKey: space.importKey,
          kind: space.kind,
          name: space.name,
          floor: space.floor,
          sort: space.sort,
          basemapAssetId: space.basemapAssetId,
          basemapWidth: space.basemapWidth,
          basemapHeight: space.basemapHeight,
          compassAssetId: space.compassAssetId,
          georefTopLeft: space.georefTopLeft,
          georefBottomRight: space.georefBottomRight,
          northBearing: space.northBearing,
          entranceGeo: space.entranceGeo,
          entranceX: space.entranceX,
          entranceY: space.entranceY,
          georef: space.georef,
        })),
      )
      counts.spaces = ordered.length
    }

    // ── 底图版本（只搬已切好的；瓦片文件是租户资源，直接引用） ──────────
    const sourceVersions = await tx
      .select()
      .from(basemapVersions)
      .where(
        and(
          eq(basemapVersions.tenantId, actor.tenantId),
          eq(basemapVersions.projectId, source.id),
          isNull(basemapVersions.deletedAt),
          eq(basemapVersions.status, 'ready'),
        ),
      )
    const versionMap = new Map<string, string>()
    const versions = sourceVersions
      .map((version) => ({ version, spaceId: spaceMap.get(version.spaceId) }))
      .filter((row): row is { version: (typeof sourceVersions)[number]; spaceId: string } =>
        Boolean(row.spaceId),
      )
    if (versions.length > 0) {
      const rows = versions.map(({ version, spaceId }) => {
        const id = uuidv7()
        versionMap.set(version.id, id)
        return {
          id,
          tenantId: actor.tenantId,
          projectId,
          spaceId,
          seq: version.seq,
          sourceAssetId: version.sourceAssetId,
          archiveAssetId: version.archiveAssetId,
          width: version.width,
          height: version.height,
          maxLevel: version.maxLevel,
          zoomOffset: version.zoomOffset,
          tileSize: version.tileSize,
          tileCount: version.tileCount,
          status: 'ready',
          stage: version.stage,
          progress: 1,
          error: null,
          activateOnReady: version.activateOnReady,
          createdBy: actor.userId,
          startedAt: version.startedAt,
          finishedAt: version.finishedAt,
        }
      })
      await tx.insert(basemapVersions).values(rows)
      // 空间指向复制后的当前底图版本
      const byVersion = new Map<string, string[]>()
      for (const space of sourceSpaces) {
        const next = space.basemapVersionId ? versionMap.get(space.basemapVersionId) : undefined
        if (!next) continue
        const list = byVersion.get(next) ?? []
        list.push(spaceMap.get(space.id) as string)
        byVersion.set(next, list)
      }
      for (const [versionId, spaceIds] of byVersion) {
        await tx
          .update(spaces)
          .set({ basemapVersionId: versionId })
          .where(inArray(spaces.id, spaceIds))
      }
    }

    // ── 分类（点位类型） ────────────────────────────────────────────
    const sourceTypes = await tx
      .select()
      .from(poiTypes)
      .where(
        and(
          eq(poiTypes.tenantId, actor.tenantId),
          eq(poiTypes.projectId, source.id),
          isNull(poiTypes.deletedAt),
        ),
      )
    const typeMap = new Map<string, string>()
    for (const type of sourceTypes) typeMap.set(type.id, uuidv7())
    if (sourceTypes.length > 0) {
      await tx.insert(poiTypes).values(
        sourceTypes.map((type) => ({
          id: typeMap.get(type.id),
          tenantId: actor.tenantId,
          projectId,
          importKey: type.importKey,
          name: type.name,
          iconAssetId: type.iconAssetId,
          sort: type.sort,
          iconKey: type.iconKey,
        })),
      )
      counts.poiTypes = sourceTypes.length
    }

    // ── 项目语种设置（讲解内容的语种、默认语与朗读声音） ────────────────
    const sourceLanguages = await tx
      .select()
      .from(projectLanguages)
      .where(
        and(
          eq(projectLanguages.tenantId, actor.tenantId),
          eq(projectLanguages.projectId, source.id),
          isNull(projectLanguages.deletedAt),
        ),
      )
    if (sourceLanguages.length > 0) {
      await tx.insert(projectLanguages).values(
        sourceLanguages.map((language) => ({
          id: uuidv7(),
          tenantId: actor.tenantId,
          projectId,
          lang: language.lang,
          enabled: language.enabled,
          isDefault: language.isDefault,
          sort: language.sort,
          fallbackLang: language.fallbackLang,
          displayName: language.displayName,
          voiceProvider: language.voiceProvider,
          voice: language.voice,
          voiceLocale: language.voiceLocale,
          rate: language.rate,
          pitch: language.pitch,
          style: language.style,
          formats: language.formats,
          loudnessTarget: language.loudnessTarget,
        })),
      )
    }

    // ── 媒体库（本体是租户资源，只复制元数据与引用） ──────────────────
    const sourceMedia = await tx
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.tenantId, actor.tenantId),
          eq(mediaAssets.projectId, source.id),
          isNull(mediaAssets.deletedAt),
        ),
      )
    const mediaMap = new Map<string, string>()
    for (const media of sourceMedia) mediaMap.set(media.id, uuidv7())
    if (sourceMedia.length > 0) {
      await tx.insert(mediaAssets).values(
        sourceMedia.map((media) => ({
          id: mediaMap.get(media.id),
          tenantId: actor.tenantId,
          projectId,
          kind: media.kind,
          assetId: media.assetId,
          sha256: media.sha256,
          title: media.title,
          tags: media.tags,
          width: media.width,
          height: media.height,
          durationMs: media.durationMs,
          videoCodec: media.videoCodec,
          audioCodec: media.audioCodec,
          posterAssetId: media.posterAssetId,
          variants: media.variants,
          needsHevc: media.needsHevc,
          refCount: 0,
          createdBy: actor.userId,
          transcodeStatus: media.transcodeStatus,
          transcodeProgress: media.transcodeProgress,
          transcodeError: media.transcodeError,
          playbackAssetId: media.playbackAssetId,
          deriveStatus: media.deriveStatus,
          deriveError: media.deriveError,
        })),
      )
      counts.media = sourceMedia.length
    }

    // ── 点位（空间、分类、blocks 媒体引用全部重映射） ──────────────────
    const sourcePois = (
      await tx
        .select()
        .from(pois)
        .where(
          and(
            eq(pois.tenantId, actor.tenantId),
            eq(pois.projectId, source.id),
            isNull(pois.deletedAt),
          ),
        )
    ).filter((poi) => spaceMap.has(poi.spaceId))
    const poiMap = new Map<string, string>()
    for (const poi of sourcePois) poiMap.set(poi.id, uuidv7())
    if (sourcePois.length > 0) {
      await tx.insert(pois).values(
        sourcePois.map((poi) => ({
          id: poiMap.get(poi.id),
          tenantId: actor.tenantId,
          projectId,
          importKey: poi.importKey,
          spaceId: spaceMap.get(poi.spaceId) as string,
          typeId: poi.typeId ? (typeMap.get(poi.typeId) ?? null) : null,
          name: poi.name,
          intro: poi.intro,
          x: poi.x,
          y: poi.y,
          floor: poi.floor,
          location: poi.location,
          geoSource: poi.geoSource,
          iconAssetId: poi.iconAssetId,
          code: poi.code,
          aliases: poi.aliases,
          iconKey: poi.iconKey,
          displayLevel: poi.displayLevel,
          status: poi.status,
          labelVisible: poi.labelVisible,
          placed: poi.placed,
          tags: poi.tags,
          typeUnconfirmed: poi.typeUnconfirmed,
          closedReason: poi.closedReason,
          openHours: poi.openHours,
          blocks: remapBlocks(poi.blocks, mediaMap),
        })),
      )
      counts.pois = sourcePois.length
    }

    // ── 路线折线（道路 / 游线） ─────────────────────────────────────
    const sourceRoutes = (
      await tx
        .select()
        .from(routes)
        .where(
          and(
            eq(routes.tenantId, actor.tenantId),
            eq(routes.projectId, source.id),
            isNull(routes.deletedAt),
          ),
        )
    ).filter((route) => spaceMap.has(route.spaceId))
    if (sourceRoutes.length > 0) {
      await tx.insert(routes).values(
        sourceRoutes.map((route) => ({
          id: uuidv7(),
          tenantId: actor.tenantId,
          projectId,
          importKey: route.importKey,
          spaceId: spaceMap.get(route.spaceId) as string,
          kind: route.kind,
          name: route.name,
          points: route.points,
          lengthPx: route.lengthPx,
        })),
      )
      counts.routes = sourceRoutes.length
    }

    // ── 路网（节点 / 边；设备位节点保留为普通路径点，slot_id 清空） ──────
    const sourceNetworks = (
      await tx
        .select()
        .from(routeNetworks)
        .where(
          and(
            eq(routeNetworks.tenantId, actor.tenantId),
            eq(routeNetworks.projectId, source.id),
            isNull(routeNetworks.deletedAt),
          ),
        )
    ).filter((network) => spaceMap.has(network.spaceId))
    if (sourceNetworks.length > 0) {
      const networkMap = new Map<string, string>()
      for (const network of sourceNetworks) networkMap.set(network.id, uuidv7())
      const sourceNodes = await tx
        .select()
        .from(routeNodes)
        .where(
          inArray(
            routeNodes.networkId,
            sourceNetworks.map((network) => network.id),
          ),
        )
      const nodeMap = new Map<string, string>()
      for (const node of sourceNodes) nodeMap.set(node.id, uuidv7())

      await tx.insert(routeNetworks).values(
        sourceNetworks.map((network) => ({
          id: networkMap.get(network.id),
          tenantId: actor.tenantId,
          projectId,
          importKey: network.importKey,
          spaceId: spaceMap.get(network.spaceId) as string,
          metersPerPixel: network.metersPerPixel,
          walkSpeed: network.walkSpeed,
          accessibleSpeed: network.accessibleSpeed,
          stairsPenalty: network.stairsPenalty,
          nodeCount: network.nodeCount,
          edgeCount: network.edgeCount,
          savedBy: actor.userId,
        })),
      )
      if (sourceNodes.length > 0) {
        await tx.insert(routeNodes).values(
          sourceNodes.map((node) => ({
            id: nodeMap.get(node.id) as string,
            tenantId: actor.tenantId,
            networkId: networkMap.get(node.networkId) as string,
            x: node.x,
            y: node.y,
            lng: node.lng,
            lat: node.lat,
            poiId: node.poiId ? (poiMap.get(node.poiId) ?? null) : null,
            // 设备不复制：原本挂在设备位上的节点变成普通路径点
            slotId: null,
          })),
        )
      }
      const sourceEdges = await tx
        .select()
        .from(routeEdges)
        .where(
          inArray(
            routeEdges.networkId,
            sourceNetworks.map((network) => network.id),
          ),
        )
      if (sourceEdges.length > 0) {
        await tx.insert(routeEdges).values(
          sourceEdges.map((edge) => ({
            id: uuidv7(),
            tenantId: actor.tenantId,
            networkId: networkMap.get(edge.networkId) as string,
            fromNode: nodeMap.get(edge.fromNode) as string,
            toNode: nodeMap.get(edge.toNode) as string,
            kind: edge.kind,
            accessible: edge.accessible,
            oneway: edge.oneway,
            lengthPx: edge.lengthPx,
            lengthM: edge.lengthM,
            openFrom: edge.openFrom,
            openTo: edge.openTo,
          })),
        )
      }
      counts.routeNetworks = sourceNetworks.length
    }

    // ── 讲解内容（多语言文本）、别名、播放设置、点位媒体 ────────────────
    const sourceTexts = (
      await tx
        .select()
        .from(poiTexts)
        .where(
          and(
            eq(poiTexts.tenantId, actor.tenantId),
            eq(poiTexts.projectId, source.id),
            isNull(poiTexts.deletedAt),
          ),
        )
    ).filter((text) => poiMap.has(text.poiId))
    const textMap = new Map<string, string>()
    for (const text of sourceTexts) textMap.set(text.id, uuidv7())
    if (sourceTexts.length > 0) {
      await tx.insert(poiTexts).values(
        sourceTexts.map((text) => ({
          id: textMap.get(text.id) as string,
          tenantId: actor.tenantId,
          projectId,
          poiId: poiMap.get(text.poiId) as string,
          lang: text.lang,
          title: text.title,
          summary: text.summary,
          body: text.body,
          script: text.script,
          status: text.status,
          source: text.source,
          sourceRef: text.sourceRef,
          detectedLang: text.detectedLang,
          detectConfidence: text.detectConfidence,
          contentHash: text.contentHash,
          scriptHash: text.scriptHash,
          revision: text.revision,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })),
      )
      counts.texts = sourceTexts.length
    }

    // 已生成的讲解语音跟着文本走：文件本体是租户资源，只复制引用
    const sourceAudio = (
      await tx
        .select()
        .from(audioAssets)
        .where(
          and(
            eq(audioAssets.tenantId, actor.tenantId),
            eq(audioAssets.projectId, source.id),
            isNull(audioAssets.deletedAt),
          ),
        )
    ).filter((audio) => textMap.has(audio.poiTextId))
    if (sourceAudio.length > 0) {
      await tx.insert(audioAssets).values(
        sourceAudio.map((audio) => ({
          id: uuidv7(),
          tenantId: actor.tenantId,
          projectId,
          poiTextId: textMap.get(audio.poiTextId) as string,
          lang: audio.lang,
          origin: audio.origin,
          provider: audio.provider,
          voice: audio.voice,
          voiceLocale: audio.voiceLocale,
          rate: audio.rate,
          pitch: audio.pitch,
          style: audio.style,
          lexiconHash: audio.lexiconHash,
          ssmlHash: audio.ssmlHash,
          synthHash: audio.synthHash,
          format: audio.format,
          assetId: audio.assetId,
          durationMs: audio.durationMs,
          loudnessLufs: audio.loudnessLufs,
          truePeakDb: audio.truePeakDb,
          peaks: audio.peaks,
          status: audio.status,
          isCurrent: audio.isCurrent,
          locked: audio.locked,
          jobId: null,
          errorKey: audio.errorKey,
        })),
      )
    }

    const sourceAliases = (
      await tx
        .select()
        .from(poiAliases)
        .where(
          and(
            eq(poiAliases.tenantId, actor.tenantId),
            eq(poiAliases.projectId, source.id),
            isNull(poiAliases.deletedAt),
          ),
        )
    ).filter((alias) => poiMap.has(alias.poiId))
    if (sourceAliases.length > 0) {
      await tx.insert(poiAliases).values(
        sourceAliases.map((alias) => ({
          id: uuidv7(),
          tenantId: actor.tenantId,
          projectId,
          poiId: poiMap.get(alias.poiId) as string,
          lang: alias.lang,
          alias: alias.alias,
          aliasNorm: alias.aliasNorm,
        })),
      )
    }

    const sourcePlayback = await tx
      .select()
      .from(poiPlayback)
      .where(and(eq(poiPlayback.tenantId, actor.tenantId), eq(poiPlayback.projectId, source.id)))
    const playback = sourcePlayback.filter((row) => poiMap.has(row.poiId))
    if (playback.length > 0) {
      await tx.insert(poiPlayback).values(
        playback.map((row) => ({
          id: uuidv7(),
          tenantId: actor.tenantId,
          projectId,
          poiId: poiMap.get(row.poiId) as string,
          advance: row.advance,
          imageMs: row.imageMs,
          narration: row.narration,
          updatedBy: actor.userId,
        })),
      )
    }

    const sourcePoiMedia = await tx
      .select()
      .from(poiMedia)
      .where(and(eq(poiMedia.tenantId, actor.tenantId), eq(poiMedia.projectId, source.id)))
    const poiMediaRows = sourcePoiMedia.filter(
      (row) => poiMap.has(row.poiId) && mediaMap.has(row.mediaId),
    )
    if (poiMediaRows.length > 0) {
      await tx.insert(poiMedia).values(
        poiMediaRows.map((row) => ({
          id: uuidv7(),
          tenantId: actor.tenantId,
          projectId,
          poiId: poiMap.get(row.poiId) as string,
          mediaId: mediaMap.get(row.mediaId) as string,
          role: row.role,
          sort: row.sort,
          caption: row.caption,
          dwellMs: row.dwellMs,
          videoEnd: row.videoEnd,
          muted: row.muted,
        })),
      )
      // 引用计数按新项目里的引用重算
      const refs = new Map<string, number>()
      for (const row of poiMediaRows) {
        const mediaId = mediaMap.get(row.mediaId) as string
        refs.set(mediaId, (refs.get(mediaId) ?? 0) + 1)
      }
      for (const [mediaId, count] of refs) {
        await tx.update(mediaAssets).set({ refCount: count }).where(eq(mediaAssets.id, mediaId))
      }
    }

    // ── 项目自定义点位图标 ─────────────────────────────────────────
    const sourceIcons = await tx
      .select()
      .from(projectPoiIcons)
      .where(
        and(
          eq(projectPoiIcons.tenantId, actor.tenantId),
          eq(projectPoiIcons.projectId, source.id),
          isNull(projectPoiIcons.deletedAt),
        ),
      )
    if (sourceIcons.length > 0) {
      await tx.insert(projectPoiIcons).values(
        sourceIcons.map((icon) => ({
          id: uuidv7(),
          tenantId: actor.tenantId,
          projectId,
          iconKey: icon.iconKey,
          assetId: icon.assetId,
          format: icon.format,
          fileName: icon.fileName,
          updatedBy: actor.userId,
        })),
      )
    }

    // 审计与事件与业务写入同事务：复制成功则两者一定在
    await appendAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'project.copied',
      targetType: 'project',
      targetId: projectId,
      targetLabel: created.name,
      before: { sourceProjectId: source.id, sourceName: source.name, sourceCode: source.code },
      after: { code, ...counts },
      ...(actor.ip ? { ip: actor.ip } : {}),
      userAgent: actor.userAgent,
      ...(actor.traceId ? { traceId: actor.traceId } : {}),
    })
    await appendToOutbox(tx, [
      buildEvent('project.project.created', {
        tenantId: actor.tenantId,
        traceId: actor.traceId,
        payload: { projectId, name: created.name },
      }),
    ])

    return { project: toProject(created), counts }
  }
}
