import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { parseDocxForImport, parsePdfForImport } from '../src/modules/content/import-doc.js'
import { analyze, type ParsedSheet } from '../src/modules/content/import-parse.js'

/**
 * 导入认值清洗与文档切分（返工 R12 / R13 / R33）：纯解析层测试，不连数据库。
 * 名称数据都是中性测试文本。
 */
const body = (name: string) =>
  `测试文本：${name}的介绍写在这里，包含位置、历史与游览提示，文字足够长，用来和名称列区分开。`

describe('R12 认值清洗（analyze）', () => {
  it('名称/别名/类型 NFKC+去零宽，正文只做定向映射保住中文标点', () => {
    const sheets: ParsedSheet[] = [
      {
        name: '介绍',
        rows: [
          ['名称', '别名', '类型', '介绍'],
          ['ＡＢＣ廊桥', '湖\u200b心桥', '景\ufeff点', '⽂化⽰范：ＡＢＣ１２３号，位于山间。'],
          ['第１观景台', '', '观景台', body('第１观景台')],
        ],
      },
    ]
    const a = analyze(sheets, ['zh-Hans'], 'zh-Hans')
    const units = a.units
    expect(units).toHaveLength(2)
    const first = units[0]
    expect(first?.names).toEqual(['ABC廊桥'])
    expect(first?.fields.title).toBe('ABC廊桥')
    expect(first?.aliases).toEqual(['湖心桥'])
    expect(first?.typeName).toBe('景点')
    // ⽂/⽰ 是康熙部首 → 文化示；全角字母数字转半角；全角冒号与逗号原样保留
    expect(first?.fields.body).toBe('文化示范：ABC123号，位于山间。')
    expect(units[1]?.fields.title).toBe('第1观景台')
  })
})

async function docxBytes(paras: { text: string; style?: string }[]): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  )
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  )
  const para = (text: string, style?: string) =>
    `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t>${text}</w:t></w:r></w:p>`
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras.map((p) => para(p.text, p.style)).join('')}</w:body></w:document>`,
  )
  return zip.generateAsync({ type: 'uint8array' })
}

describe('R13 Word 总标题跳过（parseDocxForImport）', () => {
  it('Title 样式总标题不当点位：Title + 3 个 Heading1 点位只出 3 个点位', async () => {
    const bytes = await docxBytes([
      { text: '园区导览稿', style: 'Title' },
      { text: '临湖茶室', style: 'Heading1' },
      { text: body('临湖茶室') },
      { text: '山顶钟楼', style: 'Heading1' },
      { text: body('山顶钟楼') },
      { text: '溪边步道', style: 'Heading1' },
      { text: body('溪边步道') },
    ])
    const sheets = await parseDocxForImport(bytes)
    const doc = sheets.find((s) => s.name === '正文')
    expect(doc?.rows).toHaveLength(4) // 表头 + 3 个点位
    expect(doc?.rows.slice(1).map((r) => r[0])).toEqual(['临湖茶室', '山顶钟楼', '溪边步道'])
  })

  it('没标 Title 的无正文总标题（Heading1 打头且无正文）也跳过', async () => {
    const bytes = await docxBytes([
      { text: '园区导览稿', style: 'Heading1' },
      { text: '临湖茶室', style: 'Heading1' },
      { text: body('临湖茶室') },
      { text: '山顶钟楼', style: 'Heading1' },
      { text: body('山顶钟楼') },
    ])
    const sheets = await parseDocxForImport(bytes)
    const doc = sheets.find((s) => s.name === '正文')
    expect(doc?.rows.slice(1).map((r) => r[0])).toEqual(['临湖茶室', '山顶钟楼'])
  })
})

describe('R33 PDF 抽不出文字的提示（parsePdfForImport）', () => {
  it('空白页 PDF 提示「文字无法提取（可能是扫描件或字体未嵌入）」', async () => {
    const pdf = [
      '%PDF-1.4',
      '1 0 obj',
      '<< /Type /Catalog /Pages 2 0 R >>',
      'endobj',
      '2 0 obj',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      'endobj',
      '3 0 obj',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
      'endobj',
      'trailer',
      '<< /Root 1 0 R >>',
      '',
    ].join('\n')
    const bytes = new Uint8Array(Buffer.from(pdf, 'latin1'))
    await expect(parsePdfForImport(bytes)).rejects.toThrow(
      '文字无法提取（可能是扫描件或字体未嵌入）',
    )
  })
})
