import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { MediaLibrary } from '../media/library.pg.js'
import type { MediaUploads } from '../media/uploads.pg.js'
import type { ContentImporter } from './importer.pg.js'
import type { ContentActor, ContentService } from './texts.pg.js'
import type { VoiceService } from './voice.pg.js'

export function contentActorOf(context: RequestContext): ContentActor {
  const principal = context.principal as Principal
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    scope: projectScopeOf(principal),
    ip: context.ip,
    userAgent: context.userAgent,
    traceId: context.traceId,
  }
}

function need<T>(service: T | undefined): T {
  if (!service) throw contractError('SERVICE_UNAVAILABLE')
  return service
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    })
  })

/** 多语言内容、导入、术语、读音、语音、媒体库接口。租户以调用者身份为准，不信任入参。 */
export function createContentRouters(deps: {
  content?: ContentService | undefined
  importer?: ContentImporter | undefined
  voice?: VoiceService | undefined
  media?: MediaLibrary | undefined
  mediaUploads?: MediaUploads | undefined
}) {
  const c = () => need(deps.content)
  const imp = () => need(deps.importer)
  const v = () => need(deps.voice)
  const m = () => need(deps.media)
  const mu = () => need(deps.mediaUploads)
  const a = contentActorOf

  return {
    language: {
      list: guarded.language.list.handler(async ({ input, context }) => ({
        items: await c().listLanguages(a(context), input.projectId),
      })),
      update: guarded.language.update.handler(async ({ input, context }) => ({
        items: await c().updateLanguages(a(context), input.projectId, input.items),
      })),
    },
    poiText: {
      matrix: guarded.poiText.matrix.handler(({ input, context }) =>
        c().matrix(a(context), input.projectId),
      ),
      ofPoi: guarded.poiText.ofPoi.handler(({ input, context }) =>
        c().ofPoi(a(context), input.poiId),
      ),
      upsert: guarded.poiText.upsert.handler(({ input, context }) =>
        c().upsertText(a(context), input),
      ),
      setStatus: guarded.poiText.setStatus.handler(async ({ input, context }) => ({
        updated: await c().setStatus(a(context), input.projectId, input.ids, input.status),
      })),
      revisions: guarded.poiText.revisions.handler(async ({ input, context }) => ({
        items: await c().revisions(a(context), input.id),
      })),
      quality: guarded.poiText.quality.handler(({ input, context }) =>
        c().quality(a(context), input.projectId),
      ),
      machineTranslate: guarded.poiText.machineTranslate.handler(({ input, context }) =>
        c().machineTranslate(a(context), input.projectId, input.targetLang, input.poiIds),
      ),
      mtStatus: guarded.poiText.mtStatus.handler(() => c().mtStatus()),
    },
    glossary: {
      list: guarded.glossary.list.handler(async ({ input, context }) => ({
        items: await c().glossary(a(context), input.projectId),
      })),
      save: guarded.glossary.save.handler(({ input, context }) =>
        c().saveGlossary(a(context), input),
      ),
      remove: guarded.glossary.remove.handler(async ({ input, context }) => ({
        removed: await c().removeGlossary(a(context), input.id),
      })),
    },
    lexicon: {
      list: guarded.lexicon.list.handler(async ({ input, context }) => ({
        items: await c().lexicon(a(context), input.projectId),
      })),
      save: guarded.lexicon.save.handler(({ input, context }) =>
        c().saveLexicon(a(context), input),
      ),
      remove: guarded.lexicon.remove.handler(({ input, context }) =>
        c().removeLexicon(a(context), input.id),
      ),
    },
    contentImport: {
      upload: guarded.contentImport.upload.handler(({ input, context }) =>
        imp().upload(a(context), input),
      ),
      get: guarded.contentImport.get.handler(({ input, context }) =>
        imp().get(a(context), input.id),
      ),
      remap: guarded.contentImport.remap.handler(({ input, context }) =>
        imp().remap(a(context), input),
      ),
      rows: guarded.contentImport.rows.handler(async ({ input, context }) => ({
        items: await imp().rows(a(context), input),
      })),
      resolve: guarded.contentImport.resolve.handler(({ input, context }) =>
        imp().resolve(a(context), input),
      ),
      apply: guarded.contentImport.apply.handler(({ input, context }) =>
        imp().apply(a(context), input),
      ),
      undo: guarded.contentImport.undo.handler(({ input, context }) =>
        imp().undo(a(context), input.id),
      ),
      latest: guarded.contentImport.latest.handler(async ({ input, context }) => ({
        batch: await imp().latest(a(context), input.projectId),
      })),
      template: guarded.contentImport.template.handler(({ input, context }) =>
        imp().template(a(context), input.projectId),
      ),
      place: guarded.contentImport.place.handler(({ input, context }) =>
        imp().place(a(context), input),
      ),
    },
    voice: {
      status: guarded.voice.status.handler(({ context }) => v().status(a(context))),
      select: guarded.voice.select.handler(({ input, context }) =>
        v().select(a(context), input.kind),
      ),
      health: guarded.voice.health.handler(({ context }) => v().health(a(context))),
      jobs: guarded.voice.jobs.handler(async ({ input, context }) => ({
        items: await v().jobs(a(context), input.projectId, input.poiId),
      })),
      voices: guarded.voice.voices.handler(async ({ input, context }) => ({
        items: await v().voices(a(context), input.locale),
      })),
      estimate: guarded.voice.estimate.handler(({ input, context }) =>
        v().estimate(a(context), input),
      ),
      generate: guarded.voice.generate.handler(({ input, context }) =>
        v().generate(a(context), input),
      ),
      job: guarded.voice.job.handler(({ input, context }) => v().job(a(context), input.id)),
      cancel: guarded.voice.cancel.handler(({ input, context }) =>
        v().cancel(a(context), input.id),
      ),
      retryFailed: guarded.voice.retryFailed.handler(({ input, context }) =>
        v().retryFailed(a(context), input.id),
      ),
      progress: guarded.voice.progress.handler(async function* ({ input, context, signal }) {
        const actor = a(context)
        let last = ''
        for (let i = 0; i < 7200; i++) {
          if (signal?.aborted) return
          const job = await v().job(actor, input.id)
          const key = `${job.status}:${job.done}:${job.skipped}:${job.failed}`
          if (key !== last) {
            last = key
            yield job
          }
          if (job.status === 'done' || job.status === 'paused_quota' || job.status === 'cancelled')
            return
          await sleep(500, signal)
        }
      }),
      audios: guarded.voice.audios.handler(async ({ input, context }) => ({
        items: await v().audios(a(context), input.poiTextId),
      })),
      setCurrent: guarded.voice.setCurrent.handler(({ input, context }) =>
        v().setCurrent(a(context), input.id),
      ),
      lock: guarded.voice.lock.handler(({ input, context }) =>
        v().lock(a(context), input.id, input.locked),
      ),
    },
    media: {
      upload: guarded.media.upload.handler(({ input, context }) =>
        m().upload(a(context), {
          projectId: input.projectId,
          file: input.file,
          title: input.title,
          tags: input.tags,
        }),
      ),
      lookup: guarded.media.lookup.handler(({ input, context }) => m().lookup(a(context), input)),
      uploadStart: guarded.media.uploadStart.handler(({ input, context }) =>
        mu().start(a(context), input),
      ),
      uploadComplete: guarded.media.uploadComplete.handler(({ input, context }) =>
        mu().complete(a(context), input.uploadId),
      ),
      deriveRetry: guarded.media.deriveRetry.handler(({ input, context }) =>
        m().retryDerive(a(context), input.id),
      ),
      list: guarded.media.list.handler(({ input, context }) => m().list(a(context), input)),
      get: guarded.media.get.handler(({ input, context }) => m().get(a(context), input.id)),
      update: guarded.media.update.handler(({ input, context }) => m().update(a(context), input)),
      replace: guarded.media.replace.handler(({ input, context }) =>
        m().replace(a(context), input),
      ),
      remove: guarded.media.remove.handler(async ({ input, context }) => ({
        removed: await m().remove(a(context), input.id),
      })),
      attach: guarded.media.attach.handler(({ input, context }) => m().attach(a(context), input)),
      detach: guarded.media.detach.handler(({ input, context }) => m().detach(a(context), input)),
      ofPoi: guarded.media.ofPoi.handler(({ input, context }) =>
        m().ofPoi(a(context), input.poiId),
      ),
      updatePoiItem: guarded.media.updatePoiItem.handler(({ input, context }) =>
        m().updatePoiItem(a(context), input),
      ),
      reorderPoi: guarded.media.reorderPoi.handler(({ input, context }) =>
        m().reorderPoi(a(context), input),
      ),
      setPlayback: guarded.media.setPlayback.handler(({ input, context }) =>
        m().setPlayback(a(context), input),
      ),
    },
  }
}
