import { describe, expect, it } from 'vitest'
import { buildXlsx, zipStore } from '../src/pages/devices/xlsx.ts'
import { parseCoord, parsePixel } from '../src/pages/space-editor/import-model.ts'
import {
  mapHeaders,
  normalizeHeader,
  parseCsv,
  readCsv,
  readSheetBytes,
  readXlsx,
} from '../src/pages/space-editor/import-sheet.ts'

const enc = new TextEncoder()

describe('表头认列', () => {
  it('名称 / 类型 / 经纬度 / 英文名 / 楼层都能认出来', () => {
    expect(normalizeHeader(' 点位名称（必填） ')).toBe('点位名称')
    expect(
      mapHeaders(['点位名称', '分类', '经度（WGS84）', '纬度', 'English Name', '楼层']),
    ).toEqual({ name: 0, type: 1, lng: 2, lat: 3, enName: 4, floor: 5 })
  })

  it('X / Y 与中英混排的列名', () => {
    expect(mapHeaders(['Name', 'Type', 'X坐标', 'Y 坐标', '备注'])).toEqual({
      name: 0,
      type: 1,
      x: 2,
      y: 3,
    })
  })

  it('只有名称的表也认', () => {
    expect(mapHeaders(['名称'])).toEqual({ name: 0 })
  })
})

describe('csv 读表', () => {
  it('引号里的逗号与换行不切行，BOM 去掉', () => {
    const text =
      '\uFEFF名称,类型,经度,纬度\n"故居, 正门",景点,112.1,27.9\n"带\n换行",景点,112.2,27.8\n'
    const table = readCsv('样表.csv', enc.encode(text)).sheets[0]
    expect(table?.header).toEqual(['名称', '类型', '经度', '纬度'])
    expect(table?.rows).toEqual([
      ['故居, 正门', '景点', '112.1', '27.9'],
      ['带\n换行', '景点', '112.2', '27.8'],
    ])
  })

  it('制表符分隔也能读', () => {
    expect(parseCsv('名称\tX\tY\n广场\t10\t20\n')[1]).toEqual(['广场', '10', '20'])
  })
})

describe('xlsx 读表', () => {
  it('读单个工作表：表头 + 两行', async () => {
    const bytes = buildXlsx({
      name: '点位',
      header: ['名称', '类型', 'X', 'Y'],
      rows: [
        ['故居', '景点', '100', '200'],
        ['广场', '广场', '300', '400'],
      ],
    })
    const workbook = await readXlsx('样表.xlsx', bytes)
    expect(workbook.sheets).toHaveLength(1)
    expect(workbook.sheets[0]?.rows).toEqual([
      ['故居', '景点', '100', '200'],
      ['广场', '广场', '300', '400'],
    ])
  })

  it('sharedStrings 与富文本：Excel/WPS 常见的存法', async () => {
    const enc2 = new TextEncoder()
    const ns = 'http://schemas.openxmlformats.org'
    const bytes = zipStore([
      {
        name: 'xl/workbook.xml',
        data: enc2.encode(
          `<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets><sheet name="清单" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        ),
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: enc2.encode(
          `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
        ),
      },
      {
        name: 'xl/sharedStrings.xml',
        data: enc2.encode(
          `<sst xmlns="${ns}/spreadsheetml/2006/main"><si><t>名称</t></si><si><r><t>毛泽东</t></r><r><t>故居</t></r></si></sst>`,
        ),
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: enc2.encode(
          `<worksheet xmlns="${ns}/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c></row></sheetData></worksheet>`,
        ),
      },
    ])
    const table = (await readXlsx('shared.xlsx', bytes)).sheets[0]
    expect(table?.header).toEqual(['名称'])
    expect(table?.rows).toEqual([['毛泽东故居']])
  })

  it('按扩展名分发；不认的格式报错', async () => {
    const bytes = buildXlsx({ name: 'S', header: ['名称'], rows: [['只有一个名字']] })
    const workbook = await readSheetBytes('a.xlsx', bytes)
    expect(workbook.sheets[0]?.rows).toEqual([['只有一个名字']])
    await expect(readSheetBytes('a.txt', bytes)).rejects.toThrow('只认')
  })
})

describe('坐标解析', () => {
  it('十进制度、度分秒、东西南北后缀', () => {
    expect(parseCoord('112.123456')).toBeCloseTo(112.123456)
    expect(parseCoord('112°12′34.5″')).toBeCloseTo(112.209583, 5)
    expect(parseCoord('112°12\'34.5"')).toBeCloseTo(112.209583, 5)
    expect(parseCoord('112.5 E')).toBeCloseTo(112.5)
    expect(parseCoord('112.5 W')).toBeCloseTo(-112.5)
    expect(parseCoord('－27.9')).toBeCloseTo(-27.9)
    expect(parseCoord('东经 112.2')).toBeCloseTo(112.2)
  })

  it('像素去掉单位', () => {
    expect(parsePixel('1,234')).toBe(1234)
    expect(parsePixel('120px')).toBe(120)
    expect(parsePixel('abc')).toBeNull()
  })
})
