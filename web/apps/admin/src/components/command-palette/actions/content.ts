import {
  AudioLines,
  BookOpenText,
  FileSpreadsheet,
  FileText,
  Languages,
  Upload,
} from 'lucide-react'
import { definePageActions, withScope } from '../registry.ts'

/** 内容、知识库、实时翻译与媒体 */
export const contentActions = withScope(
  [
    ...definePageActions('/content', [
      {
        id: 'content.open',
        title: '内容与讲解',
        group: '前往',
        icon: FileText,
        keywords: ['内容', '讲解', '文案', '多语言内容'],
        pinned: true,
        nav: true,
        permissions: ['content.asset.read', 'content.translation.read'],
        run: ({ go, projectId }) => go('/content', {}, projectId),
      },
      {
        id: 'content.import',
        title: '导入介绍表',
        group: '操作',
        icon: FileSpreadsheet,
        keywords: ['导入', '介绍表', 'Excel', '表格', '批量'],
        pinned: true,
        permissions: ['content.translation.import'],
        run: ({ go, projectId }) => go('/content', { tab: 'import' }, projectId),
      },
      {
        id: 'content.voice',
        title: '讲解语音',
        group: '操作',
        icon: AudioLines,
        keywords: ['语音', '配音', '生成音频', '试听'],
        permissions: ['content.voice.read'],
        run: ({ go, projectId }) => go('/content', { tab: 'voice' }, projectId),
      },
      {
        id: 'media.library',
        title: '媒体库',
        group: '前往',
        icon: Upload,
        keywords: ['媒体', '图片', '视频', '音频', '素材'],
        pinned: true,
        permissions: ['media.asset.read'],
        run: ({ go, projectId }) => go('/content', { tab: 'media' }, projectId),
      },
      {
        id: 'media.upload',
        title: '上传媒体',
        group: '新建',
        icon: Upload,
        keywords: ['上传图片', '上传视频', '上传音频', '素材'],
        permissions: ['media.asset.upload'],
        run: ({ go, projectId }) => go('/content', { tab: 'media' }, projectId),
      },
    ]),
    ...definePageActions('/knowledge', [
      {
        id: 'knowledge.open',
        title: '知识库',
        group: '前往',
        icon: BookOpenText,
        keywords: ['问答', 'FAQ', '文档'],
        permissions: ['content.knowledge.read'],
        run: ({ go, projectId }) => go('/knowledge', {}, projectId),
      },
      {
        id: 'knowledge.ask',
        title: '问答试验台',
        group: '操作',
        icon: BookOpenText,
        keywords: ['提问', '问答', '试一下'],
        permissions: ['content.knowledge.read'],
        run: ({ go, projectId }) => go('/knowledge', { tab: 'ask' }, projectId),
      },
    ]),
    ...definePageActions('/translate/phrases', [
      {
        id: 'phrasebook.open',
        title: '实时翻译',
        group: '前往',
        icon: Languages,
        keywords: ['翻译', '常用短语', '外语'],
        permissions: ['ai.livetranslate.use'],
        run: ({ go, projectId }) => go('/translate/phrases', {}, projectId),
      },
    ]),
  ],
  'project',
)
