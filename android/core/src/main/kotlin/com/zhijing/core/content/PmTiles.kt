package com.zhijing.core.content

import java.io.ByteArrayInputStream
import java.io.Closeable
import java.io.File
import java.io.RandomAccessFile
import java.util.zip.GZIPInputStream

/**
 * PMTiles v3 只读（https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md）。
 * 终端主渲染器 MapLibre Native 自己读 PMTiles（pmtiles://file://…）；这个读取器给 Compose 后备渲染器、
 * 屏保底图、详情页的底图插画裁切和单元测试用，与后台切片器（pmtiles-writer.ts）写出的文件对拍。
 */
class PmTiles(file: File) : Closeable {
    private val raf = RandomAccessFile(file, "r")
    val header: Header = readHeader()
    private val root: List<Entry> = readDirectory(header.rootOffset, header.rootLength)
    private val leafCache = LinkedHashMap<Long, List<Entry>>(16, 0.75f, true)

    data class Header(
        val rootOffset: Long,
        val rootLength: Long,
        val metadataOffset: Long,
        val metadataLength: Long,
        val leafOffset: Long,
        val dataOffset: Long,
        val internalCompression: Int,
        val tileCompression: Int,
        val tileType: Int,
        val minZoom: Int,
        val maxZoom: Int,
    )

    private data class Entry(val tileId: Long, val offset: Long, val length: Int, val runLength: Int)

    private fun read(offset: Long, length: Int): ByteArray {
        val buf = ByteArray(length)
        synchronized(raf) {
            raf.seek(offset)
            raf.readFully(buf)
        }
        return buf
    }

    private fun readHeader(): Header {
        val b = read(0, 127)
        require(String(b, 0, 7, Charsets.US_ASCII) == "PMTiles" && b[7].toInt() == 3) { "不是 PMTiles v3" }
        fun u64(o: Int): Long {
            var v = 0L
            for (i in 7 downTo 0) v = (v shl 8) or (b[o + i].toLong() and 0xff)
            return v
        }
        return Header(
            rootOffset = u64(8),
            rootLength = u64(16),
            metadataOffset = u64(24),
            metadataLength = u64(32),
            leafOffset = u64(40),
            dataOffset = u64(56),
            internalCompression = b[97].toInt(),
            tileCompression = b[98].toInt(),
            tileType = b[99].toInt(),
            minZoom = b[100].toInt(),
            maxZoom = b[101].toInt(),
        )
    }

    private fun decompress(bytes: ByteArray, compression: Int): ByteArray = when (compression) {
        0, 1 -> bytes
        2 -> GZIPInputStream(ByteArrayInputStream(bytes)).use { it.readBytes() }
        else -> error("不支持的压缩方式 $compression")
    }

    fun metadataJson(): String = String(decompress(read(header.metadataOffset, header.metadataLength.toInt()), header.internalCompression), Charsets.UTF_8)

    private fun readDirectory(offset: Long, length: Long): List<Entry> {
        val bytes = decompress(read(offset, length.toInt()), header.internalCompression)
        var pos = 0
        fun varint(): Long {
            var result = 0L
            var shift = 0
            while (true) {
                val b = bytes[pos++].toInt() and 0xff
                result = result or ((b and 0x7f).toLong() shl shift)
                if (b and 0x80 == 0) return result
                shift += 7
            }
        }
        val n = varint().toInt()
        val ids = LongArray(n)
        var last = 0L
        for (i in 0 until n) {
            last += varint()
            ids[i] = last
        }
        val runs = IntArray(n) { varint().toInt() }
        val lengths = IntArray(n) { varint().toInt() }
        val offsets = LongArray(n)
        for (i in 0 until n) {
            val v = varint()
            offsets[i] = if (v == 0L && i > 0) offsets[i - 1] + lengths[i - 1] else v - 1
        }
        return List(n) { Entry(ids[it], offsets[it], lengths[it], runs[it]) }
    }

    private fun find(entries: List<Entry>, tileId: Long): Entry? {
        var lo = 0
        var hi = entries.size - 1
        var best: Entry? = null
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            val e = entries[mid]
            if (e.tileId <= tileId) {
                best = e
                lo = mid + 1
            } else {
                hi = mid - 1
            }
        }
        val e = best ?: return null
        if (e.runLength == 0) return e // 叶子目录
        return if (tileId < e.tileId + e.runLength) e else null
    }

    /** 取一块瓦片的原始字节（WebP / PNG）；没有这块返回 null */
    fun tile(z: Int, x: Int, y: Int): ByteArray? {
        if (z < header.minZoom || z > header.maxZoom) return null
        val id = tileId(z, x, y)
        var entries = root
        repeat(4) {
            val e = find(entries, id) ?: return null
            if (e.runLength > 0) return decompress(read(header.dataOffset + e.offset, e.length), header.tileCompression)
            val leafKey = header.leafOffset + e.offset
            entries = synchronized(leafCache) {
                leafCache.getOrPut(leafKey) { readDirectory(leafKey, e.length.toLong()) }.also {
                    if (leafCache.size > 64) leafCache.remove(leafCache.keys.first())
                }
            }
        }
        return null
    }

    override fun close() = raf.close()

    companion object {
        /** z/x/y → 希尔伯特曲线上的 TileID（与 pmtiles 官方实现一致） */
        fun tileId(z: Int, x: Int, y: Int): Long {
            require(z in 0..26 && x in 0 until (1 shl z) && y in 0 until (1 shl z)) { "瓦片坐标越界 $z/$x/$y" }
            var acc = 0L
            for (i in 0 until z) acc += 1L shl (2 * i)
            var tx = x.toLong()
            var ty = y.toLong()
            var d = 0L
            val n = 1L shl z
            var s = n / 2
            while (s > 0) {
                val rx = if (tx and s > 0) 1L else 0L
                val ry = if (ty and s > 0) 1L else 0L
                d += s * s * ((3 * rx) xor ry)
                if (ry == 0L) {
                    if (rx == 1L) {
                        tx = n - 1 - tx
                        ty = n - 1 - ty
                    }
                    val t = tx
                    tx = ty
                    ty = t
                }
                s /= 2
            }
            return acc + d
        }
    }
}
